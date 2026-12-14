import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/network/api_guard.dart';
import '../../auth/application/auth_controller.dart';
import '../../chat/application/chat_connection.dart';
import '../../chat/data/chat_models.dart';
import '../../discovery/application/discovery_providers.dart';
import '../../discovery/data/discovery_models.dart';
import '../data/app_notification.dart';
import '../data/notifications_repository.dart';

const _debounce = Duration(milliseconds: 300);

/// Runs [refresh] shortly after my notifications may have changed: a new one
/// arrived, I read or answered a chat (which marks its notification as read),
/// or the socket reconnected. A burst of events causes one refresh. Returns a
/// function that schedules a refresh the same way.
void Function() _refreshOnChanges(
  Ref ref,
  String me,
  Future<void> Function() refresh,
) {
  Timer? timer;
  void soon() {
    timer?.cancel();
    timer = Timer(_debounce, () async {
      try {
        await refresh();
      } on ApiException {
        // Keep what is shown; the next change or pull-to-refresh tries again.
      }
    });
  }

  // Notifications: live update
  // The live connection
  final connection = ref.read(chatConnectionProvider.notifier);
  final events = connection.events.listen((event) {
    final relevant = switch (event) {
      // A new notification came: load again
      NotificationsChangedEvent() => true,
      // I wrote a message: its notification is read now
      MessageNewEvent(:final message) => message.senderId == me,
      ReadUpdatedEvent(:final userId) => userId == me,
      ChatErrorEvent() || BookingsChangedEvent() => false,
    };
    // Wait a very short time, then load once
    if (relevant) soon();
  });
  final connected = connection.connected.listen((_) => soon());
  ref.onDispose(() {
    timer?.cancel();
    unawaited(events.cancel());
    unawaited(connected.cancel());
  });
  return soon;
}

/// The notification centre: my notifications, newest first.
class NotificationsController extends PagedListController<AppNotification> {
  late void Function() _syncSoon;
  late ChatConnection _connection;

  NotificationsRepository get _repository =>
      ref.read(notificationsRepositoryProvider);

  @override
  PagedState<AppNotification> build() {
    final me = ref.watch(currentUserIdProvider);
    if (me == null) return const PagedState();
    _connection = ref.read(chatConnectionProvider.notifier);
    _syncSoon = _refreshOnChanges(ref, me, _sync);
    Future.microtask(reload);
    return const PagedState(loading: true);
  }

  @override
  Future<PageResult<AppNotification>> fetchPage(int page) async {
    if (page == 1) return _repository.list();
    // New and deleted notifications shift the pages: ask for the page that
    // holds the next one, and keep each notification once.
    final next = state.items.length ~/ NotificationsRepository.pageSize + 1;
    final result = await _repository.list(page: next);
    final known = {for (final n in state.items) n.id};
    return PageResult(
      items: result.items.where((n) => !known.contains(n.id)).toList(),
      page: result.page,
      totalPages: result.totalPages,
      total: result.total,
    );
  }

  /// Updates the newest notifications in the background (no spinner); older
  /// pages that are already loaded stay.
  Future<void> _sync() async {
    if (state.loading || state.items.isEmpty) return reload();
    final fresh = await _repository.list();
    if (!ref.mounted) return;
    if (state.loading || state.loadingMore) return _syncSoon();
    final ids = {for (final n in fresh.items) n.id};
    state = state.withItems(
      [
        ...fresh.items,
        if (fresh.totalPages > 1)
          for (final n in state.items)
            if (!ids.contains(n.id) &&
                n.createdAt.isBefore(fresh.items.last.createdAt))
              n,
      ],
      total: fresh.total,
      totalPages: fresh.totalPages,
    );
  }

  Future<void> markRead(AppNotification notification) async {
    if (notification.isRead) return;
    await _repository.markRead(notification.id);
    _changed(
      (items) => [
        for (final n in items) n.id == notification.id ? n.asRead() : n,
      ],
    );
  }

  // Mark all as read button: what it does
  Future<void> markAllRead() async {
    // Tell the server
    await _repository.markAllRead();
    // Change the entries on the screen to “read”
    _changed((items) => [for (final n in items) n.asRead()]);
  }

  // Delete notification button: what it does
  Future<void> delete(AppNotification notification) async {
    // Delete it on the server
    await _repository.delete(notification.id);
    // Take it out of the list on the screen
    _changed((items) => items.where((n) => n.id != notification.id).toList());
  }

  /// Tells the badge about my own change (also when the screen was closed
  /// meanwhile) and shows it at once.
  void _changed(
    List<AppNotification> Function(List<AppNotification> items) update,
  ) {
    _connection.publishLocal(const NotificationsChangedEvent());
    if (ref.mounted) state = state.withItems(update(state.items));
  }
}

final notificationsProvider =
    NotifierProvider.autoDispose<
      NotificationsController,
      PagedState<AppNotification>
    >(NotificationsController.new);

/// How many notifications I haven't read (the bell on the home screen).
class UnreadNotificationsController extends AsyncNotifier<int> {
  @override
  Future<int> build() async {
    final me = ref.watch(currentUserIdProvider);
    if (me == null) return 0;
    final repository = ref.read(notificationsRepositoryProvider);
    _refreshOnChanges(ref, me, () async {
      final unread = await repository.unreadCount();
      if (ref.mounted) state = AsyncData(unread);
    });
    return repository.unreadCount();
  }
}

final unreadNotificationsProvider =
    AsyncNotifierProvider.autoDispose<UnreadNotificationsController, int>(
      UnreadNotificationsController.new,
      retry: noAutomaticRetry,
    );
