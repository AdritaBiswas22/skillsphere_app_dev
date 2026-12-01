import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../../core/errors/friendly_error.dart';
import '../../../../core/theme/app_theme.dart';
import '../../../skills/application/skills_providers.dart';
import '../../../skills/data/skill_models.dart';
import '../../application/discovery_providers.dart';
import '../../data/discovery_models.dart';

/// Opens the filters as a bottom sheet; returns the new filters, or null if dismissed.
Future<DiscoveryFilters?> showDiscoveryFilters(
  BuildContext context,
  DiscoveryFilters current,
) => showModalBottomSheet<DiscoveryFilters>(
  context: context,
  isScrollControlled: true,
  showDragHandle: true,
  builder: (context) => DiscoveryFiltersSheet(initial: current),
);

class DiscoveryFiltersSheet extends ConsumerStatefulWidget {
  const DiscoveryFiltersSheet({required this.initial, super.key});

  final DiscoveryFilters initial;

  @override
  ConsumerState<DiscoveryFiltersSheet> createState() =>
      _DiscoveryFiltersSheetState();
}

class _DiscoveryFiltersSheetState extends ConsumerState<DiscoveryFiltersSheet> {
  late DiscoveryFilters _draft = widget.initial;

  Future<void> _pickSkill() async {
    final skill = await showModalBottomSheet<Skill>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => const SkillPickerSheet(),
    );
    if (skill == null || !mounted) return;
    setState(() {
      final ref = NamedRef(id: skill.id, name: skill.name);
      // A skill belongs to one category: drop a different category filter.
      final keepCategory = _draft.category?.id == skill.category.id;
      _draft = _draft.copyWith(
        skill: () => ref,
        category: keepCategory ? null : () => null,
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final categories = ref.watch(skillCategoriesProvider);
    final universities = ref.watch(universitiesProvider);
    const gap = SizedBox(height: AppSpacing.lg);

    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(
          bottom: MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.lg,
            0,
            AppSpacing.lg,
            AppSpacing.lg,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Filters', style: text.titleLarge),
              gap,
              Text('Skill', style: text.titleSmall),
              const SizedBox(height: AppSpacing.sm),
              OutlinedButton.icon(
                key: const Key('filters.skill'),
                onPressed: _pickSkill,
                icon: const Icon(Icons.search_rounded),
                label: Text(_draft.skill?.name ?? 'Any skill'),
              ),
              if (_draft.skill != null)
                Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton(
                    key: const Key('filters.skill.clear'),
                    onPressed: () => setState(
                      () => _draft = _draft.copyWith(skill: () => null),
                    ),
                    child: const Text('Any skill'),
                  ),
                ),
              gap,
              Text('They…', style: text.titleSmall),
              const SizedBox(height: AppSpacing.sm),
              SegmentedButton<SkillType?>(
                key: const Key('filters.type'),
                segments: const [
                  ButtonSegment(value: null, label: Text('Either')),
                  ButtonSegment(
                    value: SkillType.teach,
                    label: Text('Can teach'),
                  ),
                  ButtonSegment(
                    value: SkillType.learn,
                    label: Text('Want to learn'),
                  ),
                ],
                selected: {_draft.type},
                onSelectionChanged: (selection) => setState(
                  () => _draft = _draft.copyWith(type: () => selection.first),
                ),
              ),
              gap,
              categories.when(
                data: (list) => DropdownButtonFormField<String?>(
                  key: const Key('filters.category'),
                  initialValue: _draft.category?.id,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Category'),
                  items: [
                    const DropdownMenuItem(child: Text('Any category')),
                    for (final c in list)
                      DropdownMenuItem(value: c.id, child: Text(c.name)),
                  ],
                  onChanged: (id) => setState(() {
                    final picked = id == null
                        ? null
                        : list.firstWhere((c) => c.id == id);
                    _draft = _draft.copyWith(
                      category: () => picked == null
                          ? null
                          : NamedRef(id: picked.id, name: picked.name),
                    );
                  }),
                ),
                error: (error, _) => Text(
                  "Couldn't load categories: ${friendlyErrorText(error)}",
                ),
                loading: () => const LinearProgressIndicator(),
              ),
              gap,
              Text('Minimum level', style: text.titleSmall),
              const SizedBox(height: AppSpacing.sm),
              Wrap(
                spacing: AppSpacing.sm,
                runSpacing: AppSpacing.sm,
                children: [
                  ChoiceChip(
                    key: const Key('filters.level.ANY'),
                    label: const Text('Any'),
                    selected: _draft.minLevel == null,
                    onSelected: (_) => setState(
                      () => _draft = _draft.copyWith(minLevel: () => null),
                    ),
                  ),
                  for (final level in ProficiencyLevel.values)
                    ChoiceChip(
                      key: Key('filters.level.${level.apiValue}'),
                      label: Text('${level.label}+'),
                      selected: _draft.minLevel == level,
                      onSelected: (_) => setState(
                        () => _draft = _draft.copyWith(minLevel: () => level),
                      ),
                    ),
                ],
              ),
              gap,
              universities.when(
                data: (list) => DropdownButtonFormField<String?>(
                  key: const Key('filters.university'),
                  initialValue: _draft.university?.id,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'University'),
                  items: [
                    const DropdownMenuItem(child: Text('Any university')),
                    for (final u in list)
                      DropdownMenuItem(value: u.id, child: Text(u.name)),
                  ],
                  onChanged: (id) => setState(() {
                    final picked = id == null
                        ? null
                        : list.firstWhere((u) => u.id == id);
                    _draft = _draft.copyWith(
                      university: () => picked == null
                          ? null
                          : NamedRef(id: picked.id, name: picked.name),
                    );
                  }),
                ),
                error: (error, _) => Text(
                  "Couldn't load universities: ${friendlyErrorText(error)}",
                ),
                loading: () => const LinearProgressIndicator(),
              ),
              const SizedBox(height: AppSpacing.xl),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      key: const Key('filters.clear'),
                      onPressed: () =>
                          setState(() => _draft = _draft.cleared()),
                      child: const Text('Clear all'),
                    ),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: FilledButton(
                      key: const Key('filters.apply'),
                      onPressed: () => Navigator.of(context).pop(_draft),
                      child: const Text('Show results'),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Pick a skill from the backend catalogue (reuses the Phase 6 skill search).
class SkillPickerSheet extends ConsumerStatefulWidget {
  const SkillPickerSheet({super.key});

  @override
  ConsumerState<SkillPickerSheet> createState() => _SkillPickerSheetState();
}

class _SkillPickerSheetState extends ConsumerState<SkillPickerSheet> {
  @override
  Widget build(BuildContext context) {
    final search = ref.watch(skillSearchProvider);
    final controller = ref.read(skillSearchProvider.notifier);
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(
          bottom: MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: SizedBox(
          height: MediaQuery.sizeOf(context).height * 0.7,
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md),
                child: TextField(
                  key: const Key('skillPicker.search'),
                  autofocus: true,
                  autocorrect: false,
                  onChanged: controller.setQuery,
                  decoration: const InputDecoration(
                    labelText: 'Search skills',
                    prefixIcon: Icon(Icons.search_rounded),
                  ),
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              Expanded(
                child: Builder(
                  builder: (context) {
                    if (search.loading) {
                      return const Center(child: CircularProgressIndicator());
                    }
                    if (search.error != null && search.items.isEmpty) {
                      return Center(
                        child: TextButton(
                          onPressed: controller.retry,
                          child: Text(
                            '${friendlyErrorText(search.error!)}\nTap to try again',
                            textAlign: TextAlign.center,
                          ),
                        ),
                      );
                    }
                    if (search.items.isEmpty) {
                      return const Center(child: Text('No skills found.'));
                    }
                    return ListView.builder(
                      itemCount: search.items.length + (search.hasMore ? 1 : 0),
                      itemBuilder: (context, index) {
                        if (index == search.items.length) {
                          return TextButton(
                            onPressed: controller.loadMore,
                            child: const Text('Show more'),
                          );
                        }
                        final skill = search.items[index];
                        return ListTile(
                          key: Key('skillPicker.skill.${skill.id}'),
                          title: Text(skill.name),
                          subtitle: Text(skill.category.name),
                          onTap: () => Navigator.of(context).pop(skill),
                        );
                      },
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
