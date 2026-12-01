import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../shared/widgets/async_views.dart';
import '../../../shared/widgets/feedback.dart';
import '../../../shared/widgets/form_fields.dart';
import '../../profile/domain/profile_validators.dart';
import '../application/skills_providers.dart';
import '../data/skill_models.dart';
import 'widgets/skill_widgets.dart';

/// Step 1: find a skill in the catalogue (search + category filter).
/// Step 2: choose teach/learn, level and an optional note, then save.
class AddSkillScreen extends ConsumerStatefulWidget {
  const AddSkillScreen({this.initialType = SkillType.teach, super.key});

  final SkillType initialType;

  @override
  ConsumerState<AddSkillScreen> createState() => _AddSkillScreenState();
}

class _AddSkillScreenState extends ConsumerState<AddSkillScreen> {
  late SkillType _type = widget.initialType;
  Skill? _selected;
  ProficiencyLevel? _level;
  final _search = TextEditingController();
  final _description = TextEditingController();
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _search.dispose();
    _description.dispose();
    super.dispose();
  }

  bool _alreadyListed(String skillId, SkillType type) =>
      ref.read(mySkillsProvider).value?.isListed(skillId, type) ?? false;

  void _select(Skill skill) => setState(() {
    _selected = skill;
    _error = null;
  });

  void _backToSearch() => setState(() {
    _selected = null;
    _error = null;
  });

  Future<void> _save() async {
    final skill = _selected;
    if (skill == null) return;
    if (_level == null) {
      setState(() => _error = 'Choose your level.');
      return;
    }
    final description = _description.text.trim();
    if (description.length > ProfileValidators.listingDescriptionMax) {
      setState(() => _error = 'Use at most 500 characters in the note.');
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _saving = true;
      _error = null;
    });
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref
          .read(skillActionsProvider)
          .add(
            skill: skill,
            type: _type,
            level: _level!,
            description: description,
          );
      if (!mounted) return;
      final where = _type == SkillType.teach
          ? 'skills you teach'
          : 'skills you want to learn';
      messenger.showSnackBar(
        SnackBar(content: Text('Added ${skill.name} to $where.')),
      );
      popOrGo(context, Routes.mySkills);
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = friendlyErrorText(
          error,
          fieldLabels: const {'description': 'The note'},
        );
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    // Keep "already added" markers current.
    ref.watch(mySkillsProvider);
    return PopScope(
      // Back from step 2 returns to the search instead of leaving.
      canPop: _selected == null,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _backToSearch();
      },
      child: Scaffold(
        appBar: AppBar(title: const Text('Add a skill')),
        body: SafeArea(
          child: ReadableWidth(
            child: _selected == null ? _picker() : _details(_selected!),
          ),
        ),
      ),
    );
  }

  Widget _typeSelector() => SegmentedButton<SkillType>(
    key: const Key('addSkill.type'),
    segments: const [
      ButtonSegment(
        value: SkillType.teach,
        icon: Icon(Icons.school_outlined),
        label: Text('I can teach'),
      ),
      ButtonSegment(
        value: SkillType.learn,
        icon: Icon(Icons.lightbulb_outline_rounded),
        label: Text('I want to learn'),
      ),
    ],
    selected: {_type},
    onSelectionChanged: _saving
        ? null
        : (selection) => setState(() {
            _type = selection.first;
            _error = null;
          }),
  );

  // ───────────────────────────── Step 1 ─────────────────────────────

  Widget _picker() {
    final search = ref.watch(skillSearchProvider);
    final controller = ref.read(skillSearchProvider.notifier);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.md,
            AppSpacing.md,
            AppSpacing.md,
            0,
          ),
          child: _typeSelector(),
        ),
        Padding(
          padding: const EdgeInsets.all(AppSpacing.md),
          child: TextField(
            key: const Key('addSkill.search'),
            controller: _search,
            textInputAction: TextInputAction.search,
            autocorrect: false,
            onChanged: controller.setQuery,
            decoration: InputDecoration(
              labelText: 'Search skills',
              hintText: 'e.g. Python, Spanish, Guitar',
              prefixIcon: const Icon(Icons.search_rounded),
              suffixIcon: _search.text.isEmpty
                  ? null
                  : IconButton(
                      tooltip: 'Clear search',
                      icon: const Icon(Icons.close_rounded),
                      onPressed: () {
                        _search.clear();
                        controller.setQuery('');
                        setState(() {});
                      },
                    ),
            ),
          ),
        ),
        _CategoryChips(
          selected: search.categoryId,
          onSelected: controller.setCategory,
        ),
        const Divider(height: AppSpacing.md),
        Expanded(child: _results(search, controller)),
      ],
    );
  }

  Widget _results(SkillSearchState search, SkillSearchController controller) {
    if (search.loading) return const LoadingView();
    if (search.error != null && search.items.isEmpty) {
      return ErrorRetryView(
        title: "Couldn't load skills",
        message: friendlyErrorText(search.error!),
        onRetry: controller.retry,
      );
    }
    if (search.items.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.lg),
          child: Text(
            search.query.isEmpty
                ? 'No skills in this category yet.'
                : 'No skills match "${search.query}".',
            key: const Key('addSkill.noResults'),
            textAlign: TextAlign.center,
          ),
        ),
      );
    }
    return ListView.builder(
      key: const Key('addSkill.results'),
      itemCount: search.items.length + 1,
      itemBuilder: (context, index) {
        if (index == search.items.length) {
          return _ResultsFooter(
            search: search,
            onLoadMore: controller.loadMore,
          );
        }
        final skill = search.items[index];
        final listed = _alreadyListed(skill.id, _type);
        return ListTile(
          key: Key('addSkill.skill.${skill.id}'),
          title: Text(skill.name),
          subtitle: Text(skill.category.name),
          enabled: !listed,
          trailing: listed
              ? const Text('Added')
              : const Icon(Icons.chevron_right_rounded),
          onTap: listed ? null : () => _select(skill),
        );
      },
    );
  }

  // ───────────────────────────── Step 2 ─────────────────────────────

  Widget _details(Skill skill) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final listed = _alreadyListed(skill.id, _type);
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        Card(
          elevation: 0,
          color: scheme.surfaceContainerLow,
          child: ListTile(
            contentPadding: const EdgeInsets.symmetric(
              horizontal: AppSpacing.md,
              vertical: AppSpacing.xs,
            ),
            title: Text(
              skill.name,
              key: const Key('addSkill.selected'),
              style: text.titleMedium,
            ),
            subtitle: Text(skill.description ?? skill.category.name),
            trailing: TextButton(
              key: const Key('addSkill.change'),
              onPressed: _saving ? null : _backToSearch,
              child: const Text('Change'),
            ),
          ),
        ),
        const SizedBox(height: AppSpacing.lg),
        _typeSelector(),
        if (listed) ...[
          const SizedBox(height: AppSpacing.md),
          StatusBanner(
            key: const Key('addSkill.alreadyListed'),
            tone: BannerTone.info,
            message: _type == SkillType.teach
                ? 'You already offer to teach ${skill.name}.'
                : 'You already want to learn ${skill.name}.',
          ),
        ],
        const SizedBox(height: AppSpacing.lg),
        Text(
          _type == SkillType.teach
              ? 'How well do you know it?'
              : 'What is your current level?',
          style: text.titleSmall,
        ),
        const SizedBox(height: AppSpacing.sm),
        LevelPicker(
          selected: _level,
          enabled: !_saving,
          onChanged: (level) => setState(() {
            _level = level;
            _error = null;
          }),
        ),
        const SizedBox(height: AppSpacing.lg),
        AppTextField(
          controller: _description,
          fieldKey: const Key('addSkill.description'),
          label: 'Note (optional)',
          hint: _type == SkillType.teach
              ? 'What can you help with?'
              : 'What would you like to learn?',
          keyboardType: TextInputType.multiline,
          textInputAction: TextInputAction.newline,
          textCapitalization: TextCapitalization.sentences,
          minLines: 2,
          maxLines: 5,
          maxLength: ProfileValidators.listingDescriptionMax,
          enabled: !_saving,
        ),
        if (_error != null) ...[
          const SizedBox(height: AppSpacing.md),
          StatusBanner(key: const Key('addSkill.error'), message: _error!),
        ],
        const SizedBox(height: AppSpacing.lg),
        PrimaryButton(
          key: const Key('addSkill.save'),
          label: 'Add skill',
          loading: _saving,
          onPressed: listed ? null : _save,
        ),
      ],
    );
  }
}

class _CategoryChips extends ConsumerWidget {
  const _CategoryChips({required this.selected, required this.onSelected});

  final String? selected;
  final ValueChanged<String?> onSelected;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final categories = ref.watch(skillCategoriesProvider);
    return SizedBox(
      height: 48,
      child: categories.when(
        data: (list) => ListView(
          key: const Key('addSkill.categories'),
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md),
          children: [
            Padding(
              padding: const EdgeInsets.only(right: AppSpacing.sm),
              child: FilterChip(
                key: const Key('addSkill.category.all'),
                label: const Text('All'),
                selected: selected == null,
                onSelected: (_) => onSelected(null),
              ),
            ),
            for (final category in list)
              Padding(
                padding: const EdgeInsets.only(right: AppSpacing.sm),
                child: FilterChip(
                  key: Key('addSkill.category.${category.id}'),
                  label: Text(category.name),
                  selected: selected == category.id,
                  onSelected: (on) => onSelected(on ? category.id : null),
                ),
              ),
          ],
        ),
        error: (error, _) => Row(
          children: [
            const SizedBox(width: AppSpacing.md),
            const Expanded(child: Text("Couldn't load categories.")),
            TextButton(
              key: const Key('addSkill.categories.retry'),
              onPressed: () => ref.invalidate(skillCategoriesProvider),
              child: const Text('Retry'),
            ),
          ],
        ),
        loading: () => const Center(child: LinearProgressIndicator()),
      ),
    );
  }
}

class _ResultsFooter extends StatelessWidget {
  const _ResultsFooter({required this.search, required this.onLoadMore});

  final SkillSearchState search;
  final VoidCallback onLoadMore;

  @override
  Widget build(BuildContext context) {
    Widget child;
    if (search.loadingMore) {
      child = const CircularProgressIndicator(semanticsLabel: 'Loading more');
    } else if (search.error != null) {
      child = TextButton.icon(
        key: const Key('addSkill.loadMore'),
        onPressed: onLoadMore,
        icon: const Icon(Icons.refresh_rounded),
        label: const Text("Couldn't load more. Try again"),
      );
    } else if (search.hasMore) {
      child = OutlinedButton(
        key: const Key('addSkill.loadMore'),
        onPressed: onLoadMore,
        child: Text('Show more (${search.items.length} of ${search.total})'),
      );
    } else {
      child = Text(
        '${search.total} ${search.total == 1 ? 'skill' : 'skills'}',
        style: Theme.of(context).textTheme.bodySmall,
      );
    }
    return Padding(
      padding: const EdgeInsets.all(AppSpacing.md),
      child: Center(child: child),
    );
  }
}
