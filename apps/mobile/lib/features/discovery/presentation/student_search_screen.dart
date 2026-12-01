import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../shared/widgets/async_views.dart';
import '../../skills/data/skill_models.dart';
import '../application/discovery_providers.dart';
import '../data/discovery_models.dart';
import 'widgets/filters_sheet.dart';
import 'widgets/paged_list_footer.dart';
import 'widgets/student_card.dart';

/// Browse and search students: text (debounced), filters, sorting, paging.
class StudentSearchScreen extends ConsumerStatefulWidget {
  const StudentSearchScreen({
    this.initialFilters = const DiscoveryFilters(),
    super.key,
  });

  final DiscoveryFilters initialFilters;

  @override
  ConsumerState<StudentSearchScreen> createState() =>
      _StudentSearchScreenState();
}

class _StudentSearchScreenState extends ConsumerState<StudentSearchScreen> {
  late final _query = TextEditingController(text: widget.initialFilters.query);

  StudentSearchController get _controller =>
      ref.read(studentSearchProvider(widget.initialFilters).notifier);

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  Future<void> _openFilters() async {
    final next = await showDiscoveryFilters(context, _controller.filters);
    if (next != null) _controller.applyFilters(next);
  }

  void _clearAll() {
    _controller.clearFilters();
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(studentSearchProvider(widget.initialFilters));
    final filters = ref
        .watch(studentSearchProvider(widget.initialFilters).notifier)
        .filters;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Find students'),
        actions: [
          PopupMenuButton<DiscoverySort>(
            key: const Key('search.sort'),
            tooltip: 'Sort',
            icon: const Icon(Icons.sort_rounded),
            initialValue: filters.sort,
            onSelected: (sort) =>
                _controller.applyFilters(filters.copyWith(sort: sort)),
            itemBuilder: (context) => [
              for (final sort in DiscoverySort.values)
                PopupMenuItem(
                  key: Key('search.sort.${sort.apiValue}'),
                  value: sort,
                  child: Text(sort.label),
                ),
            ],
          ),
        ],
      ),
      body: SafeArea(
        child: ReadableWidth(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(
                  AppSpacing.md,
                  AppSpacing.md,
                  AppSpacing.md,
                  AppSpacing.sm,
                ),
                child: TextField(
                  key: const Key('search.query'),
                  controller: _query,
                  textInputAction: TextInputAction.search,
                  autocorrect: false,
                  onChanged: (text) {
                    _controller.setQuery(text);
                    setState(() {}); // show/hide the clear button
                  },
                  decoration: InputDecoration(
                    labelText: 'Search students',
                    hintText: 'Name, field of study or skill',
                    prefixIcon: const Icon(Icons.search_rounded),
                    suffixIcon: _query.text.isEmpty
                        ? null
                        : IconButton(
                            tooltip: 'Clear search',
                            icon: const Icon(Icons.close_rounded),
                            onPressed: () {
                              _query.clear();
                              _controller.setQuery('');
                              setState(() {});
                            },
                          ),
                  ),
                ),
              ),
              _ActiveFilters(
                filters: filters,
                onOpen: _openFilters,
                onChanged: _controller.applyFilters,
                onClearAll: _clearAll,
              ),
              const Divider(height: AppSpacing.md),
              Expanded(child: _results(state, filters)),
            ],
          ),
        ),
      ),
    );
  }

  Widget _results(PagedState<StudentCard> state, DiscoveryFilters filters) {
    if (state.loading) return const LoadingView();
    if (state.error != null && state.items.isEmpty) {
      return ErrorRetryView(
        title: "Couldn't load students",
        message: friendlyErrorText(state.error!),
        onRetry: _controller.reload,
      );
    }
    if (state.items.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.lg),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                'No students match your search.',
                key: const Key('search.empty'),
                style: Theme.of(context).textTheme.titleMedium,
                textAlign: TextAlign.center,
              ),
              if (filters.activeCount > 0 || filters.query.isNotEmpty) ...[
                const SizedBox(height: AppSpacing.md),
                OutlinedButton(
                  key: const Key('search.emptyClear'),
                  onPressed: () {
                    _query.clear();
                    _controller.applyFilters(
                      DiscoveryFilters(sort: filters.sort),
                    );
                    setState(() {});
                  },
                  child: const Text('Clear search and filters'),
                ),
              ],
            ],
          ),
        ),
      );
    }
    return NotificationListener<ScrollNotification>(
      onNotification: (n) => loadMoreOnScroll(n, _controller.loadMore),
      child: RefreshIndicator(
        onRefresh: _controller.reload,
        child: ListView.builder(
          key: const Key('search.results'),
          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md),
          itemCount: state.items.length + 1,
          itemBuilder: (context, index) {
            if (index == state.items.length) {
              return PagedListFooter(
                state: state,
                onLoadMore: _controller.loadMore,
                noun: 'student',
              );
            }
            final student = state.items[index];
            return StudentCardTile(
              student: student,
              highlightSkillId: filters.skill?.id,
              onTap: () => context.push(Routes.student(student.userId)),
            );
          },
        ),
      ),
    );
  }
}

/// "Filters (2)" button plus a removable chip per active filter.
class _ActiveFilters extends StatelessWidget {
  const _ActiveFilters({
    required this.filters,
    required this.onOpen,
    required this.onChanged,
    required this.onClearAll,
  });

  final DiscoveryFilters filters;
  final VoidCallback onOpen;
  final ValueChanged<DiscoveryFilters> onChanged;
  final VoidCallback onClearAll;

  @override
  Widget build(BuildContext context) {
    final chips = <Widget>[
      if (filters.skill != null)
        _chip(
          'skill',
          'Skill: ${filters.skill!.name}',
          () => onChanged(filters.copyWith(skill: () => null)),
        ),
      if (filters.type != null)
        _chip(
          'type',
          filters.type == SkillType.teach ? 'Can teach' : 'Wants to learn',
          () => onChanged(filters.copyWith(type: () => null)),
        ),
      if (filters.category != null)
        _chip(
          'category',
          filters.category!.name,
          () => onChanged(filters.copyWith(category: () => null)),
        ),
      if (filters.minLevel != null)
        _chip(
          'level',
          '${filters.minLevel!.label}+',
          () => onChanged(filters.copyWith(minLevel: () => null)),
        ),
      if (filters.university != null)
        _chip(
          'university',
          filters.university!.name,
          () => onChanged(filters.copyWith(university: () => null)),
        ),
    ];
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md),
      child: Row(
        children: [
          OutlinedButton.icon(
            key: const Key('search.filters'),
            // The theme makes buttons full-width (forms); in a horizontal
            // scroller that would be infinitely wide, so size to the content.
            style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: onOpen,
            icon: const Icon(Icons.tune_rounded),
            label: Text(
              filters.activeCount == 0
                  ? 'Filters'
                  : 'Filters (${filters.activeCount})',
            ),
          ),
          for (final chip in chips) ...[
            const SizedBox(width: AppSpacing.sm),
            chip,
          ],
          if (chips.isNotEmpty) ...[
            const SizedBox(width: AppSpacing.sm),
            TextButton(
              key: const Key('search.clear'),
              style: TextButton.styleFrom(minimumSize: const Size(0, 44)),
              onPressed: onClearAll,
              child: const Text('Clear filters'),
            ),
          ],
        ],
      ),
    );
  }

  Widget _chip(String id, String label, VoidCallback onDeleted) => InputChip(
    key: Key('search.chip.$id'),
    label: Text(label),
    onDeleted: onDeleted,
    deleteButtonTooltipMessage: 'Remove filter',
  );
}
