import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../shared/widgets/async_views.dart';
import '../application/discovery_providers.dart';
import '../data/discovery_models.dart';
import 'match_reasons.dart';
import 'widgets/match_card.dart';
import 'widgets/paged_list_footer.dart';

/// All suggestions, in three tabs: everyone, who can teach you, who wants to learn from you.
class MatchesScreen extends StatelessWidget {
  const MatchesScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: MatchDirection.values.length,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Suggested for you'),
          bottom: TabBar(
            isScrollable: true,
            tabAlignment: TabAlignment.start,
            tabs: [
              for (final direction in MatchDirection.values)
                Tab(
                  key: Key('matches.tab.${direction.apiValue}'),
                  text: direction.label,
                ),
            ],
          ),
        ),
        body: SafeArea(
          child: TabBarView(
            children: [
              for (final direction in MatchDirection.values)
                MatchesList(direction: direction),
            ],
          ),
        ),
      ),
    );
  }
}

/// One direction's suggestions with paging, pull to refresh and empty states.
class MatchesList extends ConsumerWidget {
  const MatchesList({required this.direction, super.key});

  final MatchDirection direction;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(matchesProvider(direction));
    final controller = ref.read(matchesProvider(direction).notifier);

    if (state.loading) return const LoadingView();
    if (state.error != null && state.items.isEmpty) {
      return ErrorRetryView(
        title: "Couldn't load suggestions",
        message: friendlyErrorText(state.error!),
        onRetry: controller.reload,
      );
    }
    if (state.items.isEmpty) {
      return NoMatchesView(basis: controller.basis, direction: direction);
    }
    return NotificationListener<ScrollNotification>(
      onNotification: (n) => loadMoreOnScroll(n, controller.loadMore),
      child: RefreshIndicator(
        onRefresh: controller.reload,
        child: ListView.builder(
          key: Key('matches.list.${direction.apiValue}'),
          padding: const EdgeInsets.all(AppSpacing.md),
          itemCount: state.items.length + 2,
          itemBuilder: (context, index) {
            if (index == 0) {
              return Padding(
                padding: const EdgeInsets.only(bottom: AppSpacing.md),
                child: Text(
                  matchDisclaimer,
                  key: const Key('matches.disclaimer'),
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              );
            }
            if (index == state.items.length + 1) {
              return PagedListFooter(
                state: state,
                onLoadMore: controller.loadMore,
                noun: 'suggestion',
              );
            }
            final match = state.items[index - 1];
            return ReadableWidth(
              child: MatchCard(
                match: match,
                onTap: () => context.push(Routes.student(match.student.userId)),
              ),
            );
          },
        ),
      ),
    );
  }
}

/// Why there are no suggestions, and what to do about it.
class NoMatchesView extends StatelessWidget {
  const NoMatchesView({required this.basis, this.direction, super.key});

  final MatchBasis? basis;
  final MatchDirection? direction;

  @override
  Widget build(BuildContext context) {
    final noListings = basis?.isEmpty ?? false;
    final message = noListings
        ? 'Add skills you want to learn or can teach, and we will suggest '
              'students who fit.'
        : switch (direction) {
            MatchDirection.canTeachMe =>
              'Nobody teaches the skills you want to learn yet. '
                  'Try adding more skills or browse all students.',
            MatchDirection.wantToLearnFromMe =>
              'Nobody is looking to learn the skills you teach yet.',
            _ =>
              'No suggestions yet. As more students join and list skills, '
                  'they will appear here.',
          };
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(AppSpacing.lg),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              Icons.diversity_3_outlined,
              size: 48,
              color: Theme.of(context).colorScheme.primary,
            ),
            const SizedBox(height: AppSpacing.md),
            Text(
              message,
              key: const Key('matches.empty'),
              textAlign: TextAlign.center,
            ),
            if (noListings) ...[
              const SizedBox(height: AppSpacing.md),
              FilledButton(
                key: const Key('matches.addSkills'),
                onPressed: () => context.push(Routes.mySkills),
                child: const Text('Add my skills'),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
