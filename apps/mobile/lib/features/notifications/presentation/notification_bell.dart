import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/router/app_router.dart';
import '../application/notifications_controller.dart';

/// Opens the notification centre; shows how many notifications are unread.
class NotificationBell extends ConsumerWidget {
  const NotificationBell({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Notification bell button
    // Watch the number of unread notifications
    final unread = ref.watch(unreadNotificationsProvider).value ?? 0;
    // The bell is an icon button
    return IconButton(
      key: const Key('home.notifications'),
      tooltip: unread > 0 ? 'Notifications, $unread unread' : 'Notifications',
      // The tooltip already says the count: don't announce a bare number too.
      icon: ExcludeSemantics(
        // Badge draws the small red number
        child: Badge.count(
          count: unread,
          maxCount: 99,
          // 0 unread: hide the number
          isLabelVisible: unread > 0,
          // The bell icon
          child: const Icon(Icons.notifications_outlined),
        ),
      ),
      // On tap: open the list
      onPressed: () => context.push(Routes.notifications),
    );
  }
}
