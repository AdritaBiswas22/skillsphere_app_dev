import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../shared/widgets/async_views.dart';
import '../../skills/application/skills_providers.dart';
import '../application/discovery_providers.dart';
import '../data/discovery_models.dart';
import 'match_reasons.dart';
import 'matches_screen.dart';
import 'widgets/match_card.dart';

/// Discover: search, top suggestions, browse everyone, explore by category.
class DiscoveryHomeScreen extends ConsumerStatefulWidget {
  const DiscoveryHomeScreen({super.key});

  static const previewCount = 3;

  @override
  ConsumerState<DiscoveryHomeScreen> createState() =>
      _DiscoveryHomeScreenState();
}

class _DiscoveryHomeScreenState extends ConsumerState<DiscoveryHomeScreen> {
  final _search = TextEditingController();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  void _openSearch() {
    final text = _search.text.trim();
    context.push(Routes.discoverSearchWith(query: text));
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: const Text('Discover')),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: () async {
            ref.invalidate(skillCategoriesProvider);
            await ref
                .read(matchesProvider(MatchDirection.all).notifier)
                .reload();
          },
          child: ListView(
            padding: const EdgeInsets.all(AppSpacing.lg),
            children: [
              ReadableWidth(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    TextField(
                      key: const Key('discover.search'),
                      controller: _search,
                      textInputAction: TextInputAction.search,
                      autocorrect: false,
                      onSubmitted: (_) => _openSearch(),
                      decoration: InputDecoration(
                        labelText: 'Search students',
                        hintText: 'Name, field of study or skill',
                        prefixIcon: const Icon(Icons.search_rounded),
                        suffixIcon: IconButton(
                          key: const Key('discover.searchGo'),
                          tooltip: 'Search',
                          icon: const Icon(Icons.arrow_forward_rounded),
                          onPressed: _openSearch,
                        ),
                      ),
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    OutlinedButton.icon(
                      key: const Key('discover.browseAll'),
                      onPressed: () => context.push(Routes.discoverSearch),
                      icon: const Icon(Icons.groups_outlined),
                      label: const Text('Browse all students'),
                    ),
                    SectionHeader(
                      'Suggested for you',
                      trailing: TextButton(
                        key: const Key('discover.seeAllMatches'),
                        onPressed: () => context.push(Routes.discoverMatches),
                        child: const Text('See all'),
                      ),
                    ),
                    const _MatchPreview(),
                    const SectionHeader('Explore by skill category'),
                    const _CategoryChips(),
                    const SizedBox(height: AppSpacing.lg),
                    Text(
                      matchDisclaimer,
                      style: text.bodySmall?.copyWith(
                        color: Theme.of(context).colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MatchPreview extends ConsumerWidget {
  const _MatchPreview();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(matchesProvider(MatchDirection.all));
    final controller = ref.read(matchesProvider(MatchDirection.all).notifier);
    if (state.loading) {
      return const Padding(
        padding: EdgeInsets.all(AppSpacing.lg),
        child: Center(child: CircularProgressIndicator()),
      );
    }
    if (state.error != null && state.items.isEmpty) {
      return Column(
        children: [
          Text(
            friendlyErrorText(state.error!),
            key: const Key('discover.matchesError'),
            textAlign: TextAlign.center,
          ),
          TextButton(
            key: const Key('discover.matchesRetry'),
            onPressed: controller.reload,
            child: const Text('Try again'),
          ),
        ],
      );
    }
    if (state.items.isEmpty) {
      return SizedBox(
        height: 220,
        child: NoMatchesView(basis: controller.basis),
      );
    }
    return Column(
      children: [
        for (final match in state.items.take(DiscoveryHomeScreen.previewCount))
          MatchCard(
            match: match,
            maxReasons: 2,
            onTap: () => context.push(Routes.student(match.student.userId)),
          ),
      ],
    );
  }
}

class _CategoryChips extends ConsumerWidget {
  const _CategoryChips();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final categories = ref.watch(skillCategoriesProvider);
    return categories.when(
      data: (list) => Wrap(
        spacing: AppSpacing.sm,
        runSpacing: AppSpacing.sm,
        children: [
          for (final category in list)
            ActionChip(
              key: Key('discover.category.${category.id}'),
              label: Text(category.name),
              onPressed: () => context.push(
                Routes.discoverSearchWith(
                  categoryId: category.id,
                  categoryName: category.name,
                ),
              ),
            ),
        ],
      ),
      error: (error, _) => TextButton(
        onPressed: () => ref.invalidate(skillCategoriesProvider),
        child: Text("Couldn't load categories. Try again"),
      ),
      loading: () => const LinearProgressIndicator(),
    );
  }
}
