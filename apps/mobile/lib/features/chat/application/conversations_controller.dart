import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/network/api_guard.dart';
import '../../auth/application/auth_controller.dart';
import '../../discovery/application/discovery_providers.dart';
import '../../discovery/data/discovery_models.dart';
import '../data/chat_models.dart';
import '../data/chat_repository.dart';
import 'chat_connection.dart';

const _signedOut = ApiException(
  type: ApiErrorType.unauthorized,
  message: 'Please sign in.',
);

/// My conversations (most recent first), with paging like the other lists
/// (PagedListController), kept up to date by socket events:
///
///  - `message:new` -> that conversation gets the new last message and the
///    unread count the server computed for me, and moves to the top. Events
///    that are not newer than what we have (duplicates, late arrivals) are
///    ignored. A conversation we don't have yet is fetched and added.
///  - `conversation:read` -> read watermarks only move forward; my unread
///    count follows my watermark.
///  - After every (re)connect the list is reloaded, since events may have been
///    missed while offline.
class ConversationsController extends PagedListController<Conversation> {
  String? _me;
  bool _reloadPending = false;

  ChatRepository get _repository => ref.read(chatRepositoryProvider);

  @override
  PagedState<Conversation> build() {
    _me = ref.watch(currentUserIdProvider);
    if (_me == null) return const PagedState(error: _signedOut);

    final connection = ref.read(chatConnectionProvider.notifier);
    final events = connection.events.listen(_onEvent);
    final connected = connection.connected.listen(
      (_) => unawaited(_syncAfterReconnect()),
    );
    ref.onDispose(() {
      unawaited(events.cancel());
      unawaited(connected.cancel());
    });

    Future.microtask(reload);
    return const PagedState(loading: true);
  }

  @override
  Future<PageResult<Conversation>> fetchPage(int page) async {
    final result = await _repository.listConversations(page: page);
    if (page == 1) return result;
    // Conversations move to the top as messages arrive, so a later page can
    // repeat one we already have: keep each conversation once.
    final known = {for (final c in state.items) c.id};
    return PageResult(
      items: result.items.where((c) => !known.contains(c.id)).toList(),
      page: result.page,
      totalPages: result.totalPages,
      total: result.total,
    );
  }

  Future<void>? _reloading;

  /// Loads the first page again. Only one load runs at a time: a reload
  /// requested meanwhile (pull-to-refresh, an event, a reconnect) waits for
  /// the running one and then runs ONCE more, so nothing that happened during
  /// the running load is lost and requests never pile up.
  @override
  Future<void> reload() {
    final running = _reloading;
    if (running != null) {
      _reloadPending = true;
      return running;
    }
    final run = () async {
      do {
        _reloadPending = false;
        await super.reload();
      } while (_reloadPending && ref.mounted);
    }();
    return _reloading = run.whenComplete(() => _reloading = null);
  }

  void _reloadSoon() => unawaited(reload());

  bool _syncing = false;

  /// After a (re)connect: fetches the newest page in the background and
  /// merges it in front of what is already loaded (no spinner, loaded pages
  /// kept). Falls back to [reload] while nothing is loaded yet.
  Future<void> _syncAfterReconnect() async {
    if (state.loading || state.error != null || state.items.isEmpty) {
      return reload();
    }
    if (_syncing) return;
    _syncing = true;
    try {
      final fresh = await _repository.listConversations();
      if (!ref.mounted || state.loading) return;
      final freshIds = {for (final c in fresh.items) c.id};
      _replaceItems(
        [
          ...fresh.items,
          for (final c in state.items)
            if (!freshIds.contains(c.id)) c,
        ],
        newTotal: fresh.total,
        newTotalPages: fresh.totalPages,
      );
    } on ApiException {
      // Keep what we have; the next reconnect or pull-to-refresh tries again.
    } finally {
      _syncing = false;
    }
  }

  void _onEvent(ChatServerEvent event) {
    if (!ref.mounted) return;
    switch (event) {
      case MessageNewEvent():
        _onMessage(event);
      case ReadUpdatedEvent():
        _onRead(event);
      case ChatErrorEvent():
        break;
    }
  }

  void _onMessage(MessageNewEvent event) {
    if (state.loading) {
      _reloadSoon(); // the running load may predate this message: load again
      return;
    }
    final index = state.items.indexWhere((c) => c.id == event.conversationId);
    if (index == -1) {
      unawaited(_addConversation(event.conversationId));
      return;
    }
    final current = state.items[index];
    if (event.lastSeq <= current.lastSeq) return; // duplicate or older event
    final updated = _copy(
      current,
      lastSeq: event.lastSeq,
      lastMessage: event.message,
      lastMessageAt: event.lastMessageAt,
      unreadCount: event.unreadCount,
      // The server moves the sender's watermark to their own message.
      myLastReadSeq: event.message.senderId == _me
          ? _max(current.myLastReadSeq, event.message.seq)
          : current.myLastReadSeq,
    );
    _replaceItems([
      updated,
      for (final c in state.items)
        if (c.id != current.id) c,
    ]);
  }

  void _onRead(ReadUpdatedEvent event) {
    final index = state.items.indexWhere((c) => c.id == event.conversationId);
    if (index == -1) return;
    final current = state.items[index];
    final Conversation updated;
    if (event.userId == _me) {
      if (event.lastReadSeq <= current.myLastReadSeq) return; // not newer
      final mine = _max(current.myLastReadSeq, event.lastReadSeq);
      updated = _copy(
        current,
        myLastReadSeq: mine,
        unreadCount: _max(0, current.lastSeq - mine),
      );
    } else {
      if (event.lastReadSeq <= current.otherLastReadSeq) return; // not newer
      updated = _copy(current, otherLastReadSeq: event.lastReadSeq);
    }
    final items = [...state.items];
    items[index] = updated;
    _replaceItems(items);
  }

  Future<void> _addConversation(String id) async {
    try {
      final conversation = await _repository.getConversation(id);
      if (!ref.mounted || state.loading) return;
      _replaceItems([
        conversation,
        for (final c in state.items)
          if (c.id != conversation.id) c,
      ], newTotal: state.total + 1);
    } on ApiException {
      // The next reload shows it.
    }
  }

  void _replaceItems(
    List<Conversation> items, {
    int? newTotal,
    int? newTotalPages,
  }) {
    state = PagedState(
      items: items,
      page: state.page,
      totalPages: newTotalPages ?? state.totalPages,
      total: newTotal ?? state.total,
      loading: state.loading,
      loadingMore: state.loadingMore,
      error: state.error,
      lastPage: state.lastPage,
    );
  }
}

int _max(int a, int b) => a > b ? a : b;

Conversation _copy(
  Conversation c, {
  int? lastSeq,
  ChatMessage? lastMessage,
  DateTime? lastMessageAt,
  int? unreadCount,
  int? myLastReadSeq,
  int? otherLastReadSeq,
  bool? canSend,
}) => Conversation(
  id: c.id,
  participant: c.participant,
  lastSeq: lastSeq ?? c.lastSeq,
  lastMessage: lastMessage ?? c.lastMessage,
  lastMessageAt: lastMessageAt ?? c.lastMessageAt,
  unreadCount: unreadCount ?? c.unreadCount,
  myLastReadSeq: myLastReadSeq ?? c.myLastReadSeq,
  otherLastReadSeq: otherLastReadSeq ?? c.otherLastReadSeq,
  canSend: canSend ?? c.canSend,
  createdAt: c.createdAt,
);

final conversationsProvider =
    NotifierProvider.autoDispose<
      ConversationsController,
      PagedState<Conversation>
    >(ConversationsController.new);

/// Unread totals for badges (`GET /conversations/unread-count`). Re-read
/// when a message arrives from someone else, when this user reads (on any
/// device), and after every reconnect. Bursts of events cause one request.
class UnreadSummaryController extends AsyncNotifier<UnreadSummary> {
  Timer? _debounce;

  static const debounce = Duration(milliseconds: 300);

  @override
  Future<UnreadSummary> build() {
    final me = ref.watch(currentUserIdProvider);
    if (me == null) throw _signedOut;

    final connection = ref.read(chatConnectionProvider.notifier);
    final events = connection.events.listen((event) {
      final relevant = switch (event) {
        MessageNewEvent(:final message) => message.senderId != me,
        ReadUpdatedEvent(:final userId) => userId == me,
        ChatErrorEvent() => false,
      };
      if (relevant) _refreshSoon();
    });
    final connected = connection.connected.listen((_) => _refreshSoon());
    ref.onDispose(() {
      _debounce?.cancel();
      unawaited(events.cancel());
      unawaited(connected.cancel());
    });
    return ref.read(chatRepositoryProvider).unreadCount();
  }

  void _refreshSoon() {
    _debounce?.cancel();
    _debounce = Timer(debounce, () async {
      if (!ref.mounted) return;
      try {
        final summary = await ref.read(chatRepositoryProvider).unreadCount();
        if (ref.mounted) state = AsyncData(summary);
      } on ApiException {
        // Keep showing the last known totals.
      }
    });
  }
}

final unreadSummaryProvider =
    AsyncNotifierProvider.autoDispose<UnreadSummaryController, UnreadSummary>(
      UnreadSummaryController.new,
      retry: noAutomaticRetry,
    );
