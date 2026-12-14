import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/date_time_format.dart';
import '../../../shared/widgets/student_avatar.dart';
import '../../auth/application/auth_controller.dart';
import '../../chat/application/conversations_controller.dart';
import '../../chat/presentation/widgets/chat_widgets.dart';
import '../../learning_requests/application/booking_providers.dart';
import '../../notifications/presentation/notification_bell.dart';

/// Tappable card leading to a section of the app.
class _HomeAction extends StatelessWidget {
  const _HomeAction({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
    this.badge,
    super.key,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  /// Shown before the arrow (e.g. an unread count).
  final Widget? badge;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      elevation: 0,
      color: scheme.surfaceContainerLow,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(AppRadius.field),
      ),
      clipBehavior: Clip.antiAlias,
      child: ListTile(
        onTap: onTap,
        leading: Icon(icon, color: scheme.primary),
        title: Text(title),
        subtitle: Text(subtitle),
        trailing: badge == null
            ? const Icon(Icons.chevron_right_rounded)
            : Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  badge!,
                  const SizedBox(width: AppSpacing.xs),
                  const Icon(Icons.chevron_right_rounded),
                ],
              ),
      ),
    );
  }
}

/// "Messages" with the unread count. Only this tile watches the count (not
/// the whole home screen), and only the number: other chat changes and the
/// socket connection state never rebuild it.
class _MessagesAction extends ConsumerWidget {
  const _MessagesAction();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Messages button
    // Watch only the number of unread messages
    final unread = ref.watch(
      unreadSummaryProvider.select((value) => value.value?.messages ?? 0),
    );
    return _HomeAction(
      key: const Key('home.messages'),
      icon: Icons.chat_bubble_outline_rounded,
      title: 'Messages',
      // Unread messages? Show the number. Else show a short text
      subtitle: unread > 0
          ? '$unread unread'
          : 'Chat with the students you learn with',
      // The round number on the right
      badge: unread > 0
          ? UnreadBadge(key: const Key('home.messages.unread'), count: unread)
          : null,
      // On tap: open the list of conversations
      onTap: () => context.push(Routes.chats),
    );
  }
}

/// Home screen for signed-in students (the real dashboard comes later).
class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  Future<void> _confirmSignOut(BuildContext context, WidgetRef ref) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Sign out?'),
        content: const Text('You will need to sign in again on this device.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            key: const Key('home.confirmSignOut'),
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Sign out'),
          ),
        ],
      ),
    );
    if (confirmed ?? false) {
      await ref.read(authControllerProvider.notifier).logout();
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final user = auth is Authenticated ? auth.user : null;
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;

    return Scaffold(
      appBar: AppBar(
        title: const Text('SkillSphere'),
        actions: [
          const NotificationBell(),
          IconButton(
            key: const Key('home.signOut'),
            tooltip: 'Sign out',
            icon: const Icon(Icons.logout_rounded),
            onPressed: () => _confirmSignOut(context, ref),
          ),
        ],
      ),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                maxWidth: AppSpacing.maxContentWidth,
              ),
              child: Padding(
                padding: const EdgeInsets.all(AppSpacing.lg),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Center(
                      child: StudentAvatar(
                        name: user?.greetingName ?? '?',
                        imageUrl: user?.avatarUrl,
                        radius: 36,
                      ),
                    ),
                    const SizedBox(height: AppSpacing.md),
                    Text(
                      'Welcome, ${user?.greetingName ?? 'student'}!',
                      style: text.titleLarge,
                      textAlign: TextAlign.center,
                    ),
                    if (user?.universityName != null) ...[
                      const SizedBox(height: AppSpacing.xs),
                      Text(
                        user!.universityName!,
                        style: text.bodyLarge?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                        textAlign: TextAlign.center,
                      ),
                    ],
                    const SizedBox(height: AppSpacing.xl),
                    const _BookingSummary(),
                    const SizedBox(height: AppSpacing.lg),
                    _HomeAction(
                      key: const Key('home.discover'),
                      icon: Icons.travel_explore_rounded,
                      title: 'Discover students',
                      subtitle: 'Suggestions and search by skill',
                      onTap: () => context.push(Routes.discover),
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    // My profile button
                    // One line of the Home menu
                    _HomeAction(
                      key: const Key('home.myProfile'),
                      icon: Icons.person_outline_rounded,
                      title: 'My profile',
                      subtitle: 'Your details and how others see you',
                      // On tap: open My profile
                      onTap: () => context.push(Routes.myProfile),
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    _HomeAction(
                      key: const Key('home.mySkills'),
                      icon: Icons.auto_awesome_outlined,
                      title: 'My skills',
                      subtitle: 'What you can teach and want to learn',
                      onTap: () => context.push(Routes.mySkills),
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    // My sessions button
                    _HomeAction(
                      key: const Key('home.mySessions'),
                      icon: Icons.event_note_outlined,
                      title: 'My sessions',
                      subtitle: 'Upcoming, completed and cancelled',
                      // On tap: open My sessions
                      onTap: () => context.push(Routes.mySessions),
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    _HomeAction(
                      key: const Key('home.learningRequests'),
                      icon: Icons.inbox_outlined,
                      title: 'Learning requests',
                      subtitle: 'Requests you received and sent',
                      onTap: () => context.push(Routes.learningRequests),
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    const _MessagesAction(),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Next session and new requests at a glance (refreshed whenever a booking changes).
class _BookingSummary extends ConsumerWidget {
  const _BookingSummary();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final next = ref.watch(nextSessionProvider);
    // Learning requests card on Home
    // Watch the number of open requests
    final pending = ref.watch(pendingReceivedCountProvider);
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;

    // Next session card on Home
    // Three cases: data, error, loading
    final sessionCard = next.when(
      // No session? Show “No upcoming sessions”
      data: (session) => session == null
          ? const _SummaryCard(
              key: Key('home.nextSession'),
              icon: Icons.event_available_outlined,
              title: 'No upcoming sessions',
              subtitle: 'Find someone to learn from in Discover.',
            )
          // Else show the next session
          : _SummaryCard(
              key: const Key('home.nextSession'),
              icon: Icons.event_rounded,
              title: session.needsCompletion
                  ? 'Ended: ${session.skill.name} with ${session.other.displayName}'
                  // The title: skill and partner
                  : 'Next: ${session.skill.name} with ${session.other.displayName}',
              subtitle: session.needsCompletion
                  ? session.waitingLabel ?? 'Mark it as completed'
                  : BookingFormat.range(
                      context,
                      session.startsAt,
                      session.endsAt,
                    ),
              // On tap: open this session
              onTap: () => context.push(Routes.session(session.id)),
            ),
      error: (_, _) => const _SummaryCard(
        key: Key('home.nextSession'),
        icon: Icons.cloud_off_rounded,
        title: 'Sessions unavailable',
        subtitle: 'Pull down on My sessions to try again.',
      ),
      loading: () => const _SummaryCard(
        key: Key('home.nextSession'),
        icon: Icons.hourglass_empty_rounded,
        title: 'Loading your sessions…',
      ),
    );

    final count = pending.value ?? 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        sessionCard,
        const SizedBox(height: AppSpacing.sm),
        // The card on Home
        _SummaryCard(
          key: const Key('home.pendingRequests'),
          icon: Icons.mark_email_unread_outlined,
          // 0 requests: show the first text. Else show the number
          title: count == 0
              ? 'No new learning requests'
              : '$count new learning ${count == 1 ? 'request' : 'requests'}',
          subtitle: count == 0 ? null : 'Tap to accept or decline',
          // Make the card coloured if there is something new
          highlight: count > 0,
          // On tap: open the list of requests
          onTap: () => context.push(Routes.learningRequests),
        ),
        if (pending.hasError)
          Padding(
            padding: const EdgeInsets.only(top: AppSpacing.xs),
            child: Text(
              'Couldn’t check for new requests.',
              style: text.bodySmall?.copyWith(color: scheme.error),
            ),
          ),
      ],
    );
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard({
    required this.icon,
    required this.title,
    this.subtitle,
    this.onTap,
    this.highlight = false,
    super.key,
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final VoidCallback? onTap;
  final bool highlight;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      elevation: 0,
      color: highlight ? scheme.primaryContainer : scheme.surfaceContainerLow,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(AppRadius.field),
      ),
      clipBehavior: Clip.antiAlias,
      child: ListTile(
        onTap: onTap,
        leading: Icon(icon, color: scheme.primary),
        title: Text(title),
        subtitle: subtitle == null ? null : Text(subtitle!),
        trailing: onTap == null
            ? null
            : const Icon(Icons.chevron_right_rounded),
      ),
    );
  }
}
