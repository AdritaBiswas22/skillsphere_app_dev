import 'dart:async';
import 'dart:collection';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart' show AppLifecycleState;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/utils/clock.dart';
import '../../auth/application/auth_controller.dart';
import '../data/chat_models.dart';
import '../data/chat_repository.dart';
import '../data/chat_socket.dart';
import 'chat_connection.dart';
import 'client_message_id.dart';

const _signedOut = ApiException(
  type: ApiErrorType.unauthorized,
  message: 'Please sign in.',
);

enum PendingStatus { sending, failed }

/// A message typed on this device that the server has not confirmed yet.
@immutable
class PendingMessage {
  const PendingMessage({
    required this.clientMessageId,
    required this.body,
    required this.createdAt,
    this.status = PendingStatus.sending,
    this.error,
    this.retryable = false,
  });

  /// Created once; every retry sends the SAME id (the server de-duplicates).
  final String clientMessageId;
  final String body;

  /// Local time it was typed (only for display until the server confirms).
  final DateTime createdAt;
  final PendingStatus status;
  final ApiException? error;

  /// Whether "retry" makes sense (network, timeout, rate limit, server
  /// error) - not for read-only conversations or invalid messages.
  final bool retryable;

  PendingMessage copyWith({
    PendingStatus? status,
    ApiException? error,
    bool clearError = false,
    bool? retryable,
  }) => PendingMessage(
    clientMessageId: clientMessageId,
    body: body,
    createdAt: createdAt,
    status: status ?? this.status,
    error: clearError ? null : (error ?? this.error),
    retryable: retryable ?? this.retryable,
  );
}

/// Everything one chat screen shows.
@immutable
class ChatThreadState {
  const ChatThreadState({
    this.conversation,
    this.messages = const [],
    this.pending = const [],
    this.loading = false,
    this.error,
    this.loadingOlder = false,
    this.hasOlder = false,
    this.olderError,
    this.myLastReadSeq = 0,
    this.otherLastReadSeq = 0,
    this.canSend = false,
  });

  /// Participant card and metadata (null until loaded).
  final Conversation? conversation;

  /// Confirmed messages: unique, ordered by `seq` (the server's order).
  final List<ChatMessage> messages;

  /// Messages typed here and not confirmed yet, in the order they were typed
  /// (shown after [messages]).
  final List<PendingMessage> pending;

  /// First load.
  final bool loading;
  final ApiException? error;

  /// "Load older messages" (beforeSeq).
  final bool loadingOlder;
  final bool hasOlder;
  final ApiException? olderError;

  /// Read watermarks: they only ever move forward.
  final int myLastReadSeq;
  final int otherLastReadSeq;

  /// Decided by the backend (false = read-only: history stays visible).
  final bool canSend;

  int get newestSeq => messages.isEmpty ? 0 : messages.last.seq;
  int get oldestSeq => messages.isEmpty ? 0 : messages.first.seq;
  bool get isEmpty =>
      !loading && error == null && messages.isEmpty && pending.isEmpty;

  /// SENT / SEEN for my messages (from the other student's watermark), null
  /// for theirs.
  MessageStatus? statusOf(ChatMessage message, String? me) {
    if (me == null || message.senderId != me) return null;
    return message.seq <= otherLastReadSeq
        ? MessageStatus.seen
        : MessageStatus.sent;
  }

  ChatThreadState copyWith({
    Conversation? conversation,
    List<ChatMessage>? messages,
    List<PendingMessage>? pending,
    bool? loading,
    ApiException? error,
    bool clearError = false,
    bool? loadingOlder,
    bool? hasOlder,
    ApiException? olderError,
    bool clearOlderError = false,
    int? myLastReadSeq,
    int? otherLastReadSeq,
    bool? canSend,
  }) => ChatThreadState(
    conversation: conversation ?? this.conversation,
    messages: messages ?? this.messages,
    pending: pending ?? this.pending,
    loading: loading ?? this.loading,
    error: clearError ? null : (error ?? this.error),
    loadingOlder: loadingOlder ?? this.loadingOlder,
    hasOlder: hasOlder ?? this.hasOlder,
    olderError: clearOlderError ? null : (olderError ?? this.olderError),
    // Watermarks never move backwards, whatever the caller passes.
    myLastReadSeq: _max(this.myLastReadSeq, myLastReadSeq ?? 0),
    otherLastReadSeq: _max(this.otherLastReadSeq, otherLastReadSeq ?? 0),
    canSend: canSend ?? this.canSend,
  );
}

int _max(int a, int b) => a > b ? a : b;

/// One conversation: history, live messages, sending and read receipts.
///
/// Ordering and duplicates: confirmed messages live in a map keyed by `seq`
/// (the server's gap-free order), so a message that arrives twice (socket
/// event + acknowledgement + catch-up page) is stored once. A pending bubble
/// disappears when the server's copy with its clientMessageId arrives.
///
/// Gaps: `_syncedSeq` is the newest seq up to which nothing is missing. A
/// message beyond `_syncedSeq + 1` means something was skipped (out-of-order
/// or missed while offline): it is kept, and the gap is filled with
/// `GET .../messages?afterSeq=_syncedSeq` (repeated while `hasMore`).
class ChatThreadController extends Notifier<ChatThreadState> {
  ChatThreadController(this.conversationId);

  final String conversationId;

  static const readDebounce = Duration(milliseconds: 300);

  final _bySeq = SplayTreeMap<int, ChatMessage>();
  final _subscriptions = <StreamSubscription<Object?>>[];
  String? _me;
  int _syncedSeq = 0;
  bool _active = true;
  Timer? _readTimer;
  bool _readInFlight = false;
  bool _readAgain = false;
  Future<void>? _catchingUp;
  bool _catchUpAgain = false;

  ChatRepository get _repository => ref.read(chatRepositoryProvider);
  ChatConnection get _connection => ref.read(chatConnectionProvider.notifier);

  @override
  ChatThreadState build() {
    _me = ref.watch(currentUserIdProvider);
    _bySeq.clear();
    _syncedSeq = 0;
    ref.onDispose(_dispose);
    if (_me == null) return const ChatThreadState(error: _signedOut);

    final connection = ref.read(chatConnectionProvider.notifier);
    _subscriptions
      ..add(connection.events.listen(_onEvent))
      ..add(connection.connected.listen((_) => _onReconnected()))
      ..add(ref.read(appLifecycleStatesProvider).listen(_onLifecycle));
    Future.microtask(_load);
    return const ChatThreadState(loading: true);
  }

  // ─────────────────────────────── public API ───────────────────────────────

  /// Tries the first load again (after an error).
  Future<void> retryLoad() {
    state = state.copyWith(loading: true, clearError: true);
    return _load();
  }

  /// Loads the previous page (older messages, max 30). One request at a time.
  Future<void> loadOlder() async {
    final current = state;
    if (current.loading ||
        current.loadingOlder ||
        !current.hasOlder ||
        current.messages.isEmpty) {
      return;
    }
    state = current.copyWith(loadingOlder: true, clearOlderError: true);
    try {
      final page = await _repository.messages(
        conversationId,
        beforeSeq: current.oldestSeq,
      );
      if (!ref.mounted) return;
      _merge(page.items);
      state = state.copyWith(
        messages: _bySeq.values.toList(),
        loadingOlder: false,
        hasOlder: page.hasMore,
        otherLastReadSeq: page.otherLastReadSeq,
        myLastReadSeq: page.myLastReadSeq,
      );
    } on ApiException catch (error) {
      if (ref.mounted) {
        state = state.copyWith(loadingOlder: false, olderError: error);
      }
    }
  }

  // Send message button: show "Sending…" at once
  /// Sends a new message: shown at once as pending, then confirmed by the
  /// server (socket when connected, otherwise HTTP).
  Future<void> send(String body) async {
    // Clean the text
    final text = body.trim();
    // Empty, or chat not allowed: stop
    if (text.isEmpty || !state.canSend || state.loading) return;
    // Make a message with its own id
    final pending = PendingMessage(
      clientMessageId: ref.read(clientMessageIdProvider)(),
      body: text,
      createdAt: ref.read(clockProvider)(),
    );
    // Put it on the screen at once as “Sending…”
    state = state.copyWith(pending: [...state.pending, pending]);
    // Now send it
    await _deliver(pending);
  }

  // Retry button: what it does
  /// Sends a failed message again with the SAME clientMessageId.
  Future<void> retry(String clientMessageId) async {
    final index = state.pending.indexWhere(
      (p) => p.clientMessageId == clientMessageId,
    );
    if (index == -1) return;
    // Find the failed message
    final pending = state.pending[index];
    if (pending.status != PendingStatus.failed || !pending.retryable) return;
    // Show “Sending…” again
    _updatePending(
      clientMessageId,
      (p) => p.copyWith(status: PendingStatus.sending, clearError: true),
    );
    // Send it again with the same id, so it is saved only once
    await _deliver(pending);
  }

  /// Removes a failed message that will not be retried.
  void discard(String clientMessageId) {
    state = state.copyWith(
      pending: [
        for (final p in state.pending)
          if (p.clientMessageId != clientMessageId ||
              p.status != PendingStatus.failed)
            p,
      ],
    );
  }

  /// Whether the screen is visible (read receipts are only sent then).
  void setActive(bool active) {
    _active = active;
    if (active) _scheduleRead();
  }

  // ─────────────────────────────── loading ───────────────────────────────

  Future<void> _load() async {
    try {
      final results = await Future.wait<Object>([
        _repository.getConversation(conversationId),
        _repository.messages(conversationId),
      ]);
      if (!ref.mounted) return;
      final conversation = results[0] as Conversation;
      final page = results[1] as MessagePage;
      _merge(page.items);
      // The latest page has no holes up to its newest message.
      _syncedSeq = page.items.isEmpty ? page.lastSeq : page.items.last.seq;
      _advanceSynced();
      state = state.copyWith(
        conversation: conversation,
        messages: _bySeq.values.toList(),
        loading: false,
        clearError: true,
        hasOlder: page.hasMore,
        myLastReadSeq: _max(conversation.myLastReadSeq, page.myLastReadSeq),
        otherLastReadSeq: _max(
          conversation.otherLastReadSeq,
          page.otherLastReadSeq,
        ),
        canSend: page.canSend,
      );
      // Messages received during the load may be beyond the page.
      if (_hasGap) unawaited(_catchUp());
      _scheduleRead();
    } on ApiException catch (error) {
      if (ref.mounted) state = ChatThreadState(error: error);
    }
  }

  bool get _hasGap => _bySeq.isNotEmpty && _bySeq.lastKey()! > _syncedSeq;

  void _advanceSynced() {
    while (_bySeq.containsKey(_syncedSeq + 1)) {
      _syncedSeq++;
    }
  }

  /// Stores confirmed messages by seq and drops the pending bubbles they confirm.
  void _merge(Iterable<ChatMessage> messages) {
    final confirmed = <String>{};
    for (final message in messages) {
      if (message.conversationId != conversationId) continue;
      _bySeq[message.seq] = message;
      final id = message.clientMessageId;
      if (id != null) confirmed.add(id);
    }
    if (confirmed.isNotEmpty) {
      state = state.copyWith(
        pending: [
          for (final p in state.pending)
            if (!confirmed.contains(p.clientMessageId)) p,
        ],
      );
    }
  }

  /// Fetches everything after `_syncedSeq` (pages of 30 while hasMore).
  /// Single-flight: a catch-up requested meanwhile runs once more afterwards.
  Future<void> _catchUp() {
    final running = _catchingUp;
    if (running != null) {
      _catchUpAgain = true;
      return running;
    }
    final run = () async {
      do {
        _catchUpAgain = false;
        var more = true;
        while (more && ref.mounted) {
          final page = await _repository.messages(
            conversationId,
            afterSeq: _syncedSeq,
          );
          if (!ref.mounted) return;
          _merge(page.items);
          if (page.items.isNotEmpty) {
            // A page after _syncedSeq starts right after it: no holes inside.
            _syncedSeq = _max(_syncedSeq, page.items.last.seq);
          }
          _advanceSynced();
          state = state.copyWith(
            messages: _bySeq.values.toList(),
            myLastReadSeq: page.myLastReadSeq,
            otherLastReadSeq: page.otherLastReadSeq,
            canSend: page.canSend,
          );
          more = page.hasMore && page.items.isNotEmpty;
        }
      } while (_catchUpAgain && ref.mounted);
      _scheduleRead();
    }();
    return _catchingUp = run
        .catchError((Object _) {
          // Offline or server error: the next event or reconnect tries again.
        }, test: (error) => error is ApiException)
        .whenComplete(() => _catchingUp = null);
  }

  // ─────────────────────────────── live events ───────────────────────────────

  void _onEvent(ChatServerEvent event) {
    if (!ref.mounted) return;
    switch (event) {
      case MessageNewEvent(:final message)
          when event.conversationId == conversationId:
        _receive(message);
        if (message.senderId != _me) _scheduleRead();
      case ReadUpdatedEvent(:final userId, :final lastReadSeq)
          when event.conversationId == conversationId:
        state = userId == _me
            ? state.copyWith(myLastReadSeq: lastReadSeq)
            : state.copyWith(otherLastReadSeq: lastReadSeq);
      default:
        break;
    }
  }

  /// A confirmed message from any source (socket event or acknowledgement).
  void _receive(ChatMessage message) {
    _merge([message]);
    if (state.loading || state.error != null) return; // the load shows it
    _advanceSynced();
    state = state.copyWith(
      messages: _bySeq.values.toList(),
      // The server moves the sender's watermark to their own message.
      myLastReadSeq: message.senderId == _me ? message.seq : null,
    );
    if (_hasGap) unawaited(_catchUp());
  }

  void _onReconnected() {
    if (!ref.mounted || state.loading) return;
    if (state.error != null) {
      unawaited(retryLoad());
      return;
    }
    unawaited(_catchUp());
    unawaited(_refreshConversation());
  }

  /// Re-reads the metadata (e.g. canSend may have changed while offline).
  Future<void> _refreshConversation() async {
    try {
      final conversation = await _repository.getConversation(conversationId);
      if (!ref.mounted) return;
      state = state.copyWith(
        conversation: conversation,
        canSend: conversation.canSend,
        myLastReadSeq: conversation.myLastReadSeq,
        otherLastReadSeq: conversation.otherLastReadSeq,
      );
    } on ApiException {
      // Keep the current metadata.
    }
  }

  void _onLifecycle(AppLifecycleState lifecycle) {
    switch (lifecycle) {
      case AppLifecycleState.resumed:
        setActive(true);
      case AppLifecycleState.hidden ||
          AppLifecycleState.paused ||
          AppLifecycleState.detached:
        _active = false;
      case AppLifecycleState.inactive:
        break;
    }
  }

  // ─────────────────────────────── sending ───────────────────────────────

  Future<void> _deliver(PendingMessage pending) async {
    SendMessageResult result;
    try {
      result = await _sendSocketFirst(pending);
    } on ApiException catch (error) {
      // Send message button: the message was not sent
      // Sending did not work
      if (!ref.mounted) return;
      _updatePending(
        pending.clientMessageId,
        (p) => p.copyWith(
          // Mark the message as “not sent”. It stays on the screen
          status: PendingStatus.failed,
          error: error,
          // Is a retry useful for this error?
          retryable: _isRetryable(error),
        ),
      );
      if (error.code == 'CONVERSATION_READ_ONLY') {
        state = state.copyWith(canSend: false);
      }
      return;
    }
    // Send message button: the message is saved
    if (!ref.mounted) return;
    // The answer of the server: the saved message
    final message = result.message;
    // Replace “Sending…” with the real message
    _receive(message);
    // Tell the conversation list (the server does not echo our own send to
    // this socket). My unread count is 0: my watermark moved to my message.
    _connection.publishLocal(
      MessageNewEvent(
        message: message,
        conversationId: conversationId,
        lastSeq: message.seq,
        lastMessageAt: message.createdAt,
        unreadCount: 0,
      ),
    );
  }

  // Send message button: send with Socket.IO, or with HTTP
  Future<SendMessageResult> _sendSocketFirst(PendingMessage pending) async {
    // Is the live connection open?
    if (_connection.isConnected) {
      try {
        // Yes: send it through Socket.IO, the fast way
        return await _connection.sendMessage(
          conversationId: conversationId,
          body: pending.body,
          clientMessageId: pending.clientMessageId,
        );
      } on ApiException catch (error) {
        // Disconnected in the meantime: HTTP instead (same clientMessageId).
        // The connection was lost in this moment: use the second way
        if (error.code != ChatSocketErrorCode.notConnected) rethrow;
      }
    }
    // No: send it with normal HTTP
    return _repository.sendMessage(
      conversationId,
      body: pending.body,
      clientMessageId: pending.clientMessageId,
    );
  }

  static bool _isRetryable(ApiException error) {
    if (error.isConnectivityProblem) return true; // offline, timeouts
    if (error.code == 'RATE_LIMITED') return true; // later
    return error.type == ApiErrorType.server ||
        error.type == ApiErrorType.unknown;
    // Not retryable: CONVERSATION_READ_ONLY, CHAT_NOT_ALLOWED, validation,
    // CONVERSATION_NOT_FOUND, CLIENT_MESSAGE_ID_CONFLICT, signed out.
  }

  void _updatePending(
    String clientMessageId,
    PendingMessage Function(PendingMessage) change,
  ) {
    state = state.copyWith(
      pending: [
        for (final p in state.pending)
          p.clientMessageId == clientMessageId ? change(p) : p,
      ],
    );
  }

  // ─────────────────────────────── read receipts ───────────────────────────────

  /// Marks everything shown as read, shortly after the last change (bursts of
  /// messages cause one request). Only while the screen is visible.
  void _scheduleRead() {
    if (!_active || state.loading || state.error != null) return;
    if (state.newestSeq <= state.myLastReadSeq) return;
    _readTimer?.cancel();
    _readTimer = Timer(readDebounce, () => unawaited(_sendRead()));
  }

  Future<void> _sendRead() async {
    if (!ref.mounted) return;
    if (_readInFlight) {
      _readAgain = true;
      return;
    }
    final target = state.newestSeq;
    if (target <= state.myLastReadSeq) return;
    _readInFlight = true;
    try {
      ReadState read;
      try {
        read = _connection.isConnected
            ? await _connection.markRead(conversationId, target)
            : await _repository.markRead(conversationId, target);
      } on ApiException catch (error) {
        if (error.code != ChatSocketErrorCode.notConnected) rethrow;
        read = await _repository.markRead(conversationId, target);
      }
      if (!ref.mounted) return;
      state = state.copyWith(myLastReadSeq: read.lastReadSeq);
      _connection.publishLocal(
        ReadUpdatedEvent(
          conversationId: conversationId,
          userId: _me!,
          lastReadSeq: read.lastReadSeq,
        ),
      );
    } on ApiException {
      // Best effort: the next message or reopening marks it read.
    } finally {
      _readInFlight = false;
      if (_readAgain && ref.mounted) {
        _readAgain = false;
        _scheduleRead();
      }
    }
  }

  void _dispose() {
    _readTimer?.cancel();
    for (final subscription in _subscriptions) {
      unawaited(subscription.cancel());
    }
    _subscriptions.clear();
  }
}

final chatThreadProvider = NotifierProvider.autoDispose
    .family<ChatThreadController, ChatThreadState, String>(
      ChatThreadController.new,
    );
