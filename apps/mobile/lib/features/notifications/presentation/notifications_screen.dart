import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/clock.dart';
import '../../../shared/widgets/async_views.dart';
import '../../auth/application/auth_controller.dart';
import '../../chat/presentation/chat_format.dart';
import '../../discovery/presentation/widgets/paged_list_footer.dart';
import '../application/notifications_controller.dart';
import '../application/push_notifications.dart';
import '../data/app_notification.dart';

/// Runs an action and shows the reason if it failed.
Future<void> _run(BuildContext context, Future<void> Function() action) async {
  final messenger = ScaffoldMessenger.of(context);
  try {
    await action();
  } on ApiException catch (error) {
    messenger.showSnackBar(SnackBar(content: Text(friendlyErrorText(error))));
  }
}

/// The notification centre. Everything comes from [notificationsProvider]
/// (paging + live updates); this screen only shows it.
class NotificationsScreen extends ConsumerWidget {
  const NotificationsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(notificationsProvider);
    final controller = ref.read(notificationsProvider.notifier);
    final unread = ref.watch(unreadNotificationsProvider).value ?? 0;

    final Widget body;
    if (state.loading && state.items.isEmpty) {
      body = const LoadingView();
    } else if (state.error != null && state.items.isEmpty) {
      body = ErrorRetryView(
        title: "Couldn't load your notifications",
        message: friendlyErrorText(state.error!),
        onRetry: controller.reload,
      );
    } else {
      body = RefreshIndicator(
        onRefresh: () => refreshQuietly(controller.reload()),
        child: state.items.isEmpty
            ? const _NoNotifications()
            : NotificationListener<ScrollNotification>(
                onNotification: (n) => loadMoreOnScroll(n, controller.loadMore),
                child: ListView.builder(
                  key: const Key('notifications.list'),
                  physics: const AlwaysScrollableScrollPhysics(),
                  itemCount: state.items.length + 1,
                  itemBuilder: (context, index) => index == state.items.length
                      ? PagedListFooter(
                          state: state,
                          onLoadMore: controller.loadMore,
                          noun: 'notification',
                        )
                      : ReadableWidth(
                          child: _NotificationTile(state.items[index]),
                        ),
                ),
              ),
      );
    }

    return Scaffold(
      appBar: AppBar(
        title: const Text('Notifications'),
        actions: [
          // Mark all as read button
          // The icon with two ticks at the top
          IconButton(
            key: const Key('notifications.markAllRead'),
            tooltip: 'Mark all as read',
            icon: const Icon(Icons.done_all_rounded),
            // Works only if something is unread
            onPressed: unread > 0
                ? () => _run(context, controller.markAllRead)
                // Nothing unread: the icon is grey
                : null,
          ),
        ],
      ),
      body: SafeArea(child: body),
    );
  }
}

class _NoNotifications extends StatelessWidget {
  const _NoNotifications();

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    // Scrollable, so pull-to-refresh also works on the empty state.
    return ListView(
      key: const Key('notifications.empty'),
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(AppSpacing.xl),
      children: [
        const SizedBox(height: AppSpacing.xl),
        Icon(
          Icons.notifications_none_rounded,
          size: 56,
          color: scheme.onSurfaceVariant,
        ),
        const SizedBox(height: AppSpacing.md),
        Text(
          'No notifications yet',
          style: text.titleLarge,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: AppSpacing.sm),
        Text(
          'Learning requests, sessions and new messages appear here.',
          style: text.bodyMedium?.copyWith(color: scheme.onSurfaceVariant),
          textAlign: TextAlign.center,
        ),
      ],
    );
  }
}

/// One notification. Unread ones are tinted, bold and have a dot.
class _NotificationTile extends ConsumerWidget {
  const _NotificationTile(this.notification);

  final AppNotification notification;

  static IconData _icon(NotificationType type) => switch (type) {
    NotificationType.learningRequestReceived => Icons.inbox_outlined,
    NotificationType.learningRequestAccepted => Icons.check_circle_outline,
    NotificationType.learningRequestDeclined => Icons.cancel_outlined,
    NotificationType.sessionBooked => Icons.event_available_outlined,
    NotificationType.sessionCancelled => Icons.event_busy_outlined,
    NotificationType.sessionReminder => Icons.alarm_rounded,
    NotificationType.sessionReschedule => Icons.event_repeat_outlined,
    NotificationType.sessionCompletion => Icons.task_alt_rounded,
    NotificationType.sessionDispute => Icons.report_problem_outlined,
    NotificationType.sessionDisputeResolved => Icons.gavel_rounded,
    NotificationType.chatMessage => Icons.chat_bubble_outline_rounded,
    NotificationType.other => Icons.notifications_outlined,
  };

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final n = notification;
    final unread = !n.isRead;
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final controller = ref.read(notificationsProvider.notifier);
    final time = ChatFormat.listTime(
      context,
      n.createdAt,
      ref.watch(clockProvider)(),
    );

    // Notification in the list
    return ListTile(
      key: Key('notification.${n.id}'),
      // Unread entries have a coloured background
      tileColor: unread ? scheme.primaryContainer.withAlpha(90) : null,
      leading: Badge(
        // Unread entries also have a small dot
        isLabelVisible: unread,
        smallSize: 10,
        backgroundColor: scheme.primary,
        child: Icon(
          _icon(n.type),
          color: unread ? scheme.primary : scheme.onSurfaceVariant,
          semanticLabel: unread ? 'Unread' : null,
        ),
      ),
      title: Text(
        // The title, and below the text and the time
        n.title,
        style: text.titleMedium?.copyWith(
          fontWeight: unread ? FontWeight.w700 : FontWeight.w400,
        ),
      ),
      subtitle: Text(
        '${n.body}\n$time',
        maxLines: 4,
        overflow: TextOverflow.ellipsis,
      ),
      // Delete notification button
      // The menu with three dots
      trailing: PopupMenuButton<Future<void> Function()>(
        key: Key('notification.${n.id}.menu'),
        tooltip: 'More options',
        onSelected: (action) => _run(context, action),
        itemBuilder: (context) => [
          // Unread entries also have “Mark as read”
          if (unread)
            PopupMenuItem(
              value: () => controller.markRead(n),
              child: const Text('Mark as read'),
            ),
          PopupMenuItem(
            // Delete this entry
            value: () => controller.delete(n),
            child: const Text('Delete'),
          ),
        ],
      ),
      onTap: () {
        // On tap: mark it as read
        unawaited(_run(context, () => controller.markRead(n)));
        // Find the right screen for this notification
        final route = notificationRoute(
          n.type,
          n.entityId,
          admin: ref.read(currentUserIsAdminProvider),
        );
        // Open this screen
        if (route != null) unawaited(context.push(route));
      },
    );
  }
}
