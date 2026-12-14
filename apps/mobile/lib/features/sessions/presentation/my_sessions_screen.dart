import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/date_time_format.dart';
import '../../../shared/widgets/async_views.dart';
import '../../discovery/presentation/widgets/paged_list_footer.dart';
import '../../learning_requests/application/booking_providers.dart';
import '../data/session_models.dart';
import 'widgets/booking_widgets.dart';

/// "My sessions": upcoming, completed and cancelled bookings.
class MySessionsScreen extends StatelessWidget {
  const MySessionsScreen({this.initialView = SessionView.upcoming, super.key});

  final SessionView initialView;

  @override
  Widget build(BuildContext context) {
    // Upcoming tab, Completed tab and Cancelled tab
    // A screen with tabs
    return DefaultTabController(
      length: SessionView.values.length,
      initialIndex: initialView.index,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('My sessions'),
          actions: [
            IconButton(
              key: const Key('sessions.requests'),
              tooltip: 'Learning requests',
              icon: const Icon(Icons.inbox_outlined),
              onPressed: () => context.push(Routes.learningRequests),
            ),
          ],
          bottom: TabBar(
            tabs: [
              // Make one tab for every view
              for (final view in SessionView.values)
                Tab(
                  key: Key('sessions.tab.${view.apiValue}'),
                  text: view.label,
                ),
            ],
          ),
        ),
        body: SafeArea(
          child: TabBarView(
            children: [
              // Show one list for every tab
              for (final view in SessionView.values) _SessionList(view: view),
            ],
          ),
        ),
      ),
    );
  }
}

class _SessionList extends ConsumerWidget {
  const _SessionList({required this.view});

  final SessionView view;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Session card
    // Watch the list of this tab
    final state = ref.watch(sessionListProvider(view));
    final controller = ref.read(sessionListProvider(view).notifier);
    // Still loading: show the circle
    if (state.loading) return const LoadingView();
    // Error: show a text and “Try again”
    if (state.error != null && state.items.isEmpty) {
      return ErrorRetryView(
        title: "Couldn't load sessions",
        message: friendlyErrorText(state.error!),
        onRetry: controller.reload,
      );
    }
    if (state.items.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.lg),
          child: Text(
            switch (view) {
              SessionView.upcoming => 'No upcoming sessions. Find a student who teaches what you want to learn and send a request.',
              SessionView.completed => 'Completed sessions will appear here.',
              SessionView.cancelled => 'No cancelled sessions.',
            },
            key: Key('sessions.${view.apiValue}.empty'),
            textAlign: TextAlign.center,
          ),
        ),
      );
    }
    return NotificationListener<ScrollNotification>(
      onNotification: (n) => loadMoreOnScroll(n, controller.loadMore),
      child: RefreshIndicator(
        onRefresh: controller.reload,
        child: ListView.builder(
          key: Key('sessions.${view.apiValue}.list'),
          padding: const EdgeInsets.all(AppSpacing.md),
          itemCount: state.items.length + 2,
          itemBuilder: (context, index) {
            if (index == 0) {
              return Padding(
                padding: const EdgeInsets.only(bottom: AppSpacing.sm),
                child: Text(
                  BookingFormat.localTimeNote,
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              );
            }
            if (index == state.items.length + 1) {
              return PagedListFooter(
                state: state,
                onLoadMore: controller.loadMore,
                noun: 'session',
              );
            }
            return ReadableWidth(
              child: SessionTile(session: state.items[index - 1]),
            );
          },
        ),
      ),
    );
  }
}

class SessionTile extends StatelessWidget {
  const SessionTile({required this.session, super.key});

  final LearningSession session;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    return Card(
      key: Key('session.${session.id}'),
      elevation: 0,
      color: scheme.surfaceContainerLow,
      margin: const EdgeInsets.only(bottom: AppSpacing.sm),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        // Tap on a card: open the session
        onTap: () => context.push(Routes.session(session.id)),
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(
                    session.iAmTeacher
                        ? Icons.school_outlined
                        : Icons.lightbulb_outline_rounded,
                    color: scheme.primary,
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: Text(
                      session.iAmTeacher
                          ? 'Teaching ${session.skill.name} to ${session.other.displayName}'
                          : 'Learning ${session.skill.name} with ${session.other.displayName}',
                      style: text.titleSmall,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                '${BookingFormat.range(context, session.startsAt, session.endsAt)} '
                '(${BookingFormat.duration(session.durationMinutes)})',
              ),
              const SizedBox(height: AppSpacing.sm),
              sessionStatusChip(session),
            ],
          ),
        ),
      ),
    );
  }
}
