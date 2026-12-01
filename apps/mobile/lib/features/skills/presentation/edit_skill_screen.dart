import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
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

/// Change the level or note of one listing, or remove it.
/// (To change the skill or teach/learn, remove it and add a new one.)
class EditSkillScreen extends ConsumerWidget {
  const EditSkillScreen({required this.listingId, super.key});

  final String listingId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final skills = ref.watch(mySkillsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Edit skill')),
      body: SafeArea(
        child: skills.when(
          data: (value) {
            final listing = value.byId(listingId);
            return listing == null
                ? const _ListingNotFound()
                : _EditSkillForm(key: ValueKey(listing.id), listing: listing);
          },
          error: (error, _) => ErrorRetryView(
            message: friendlyErrorText(error),
            onRetry: () => ref.invalidate(mySkillsProvider),
          ),
          loading: () => const LoadingView(),
        ),
      ),
    );
  }
}

class _EditSkillForm extends ConsumerStatefulWidget {
  const _EditSkillForm({required this.listing, super.key});

  final SkillListing listing;

  @override
  ConsumerState<_EditSkillForm> createState() => _EditSkillFormState();
}

class _EditSkillFormState extends ConsumerState<_EditSkillForm> {
  late ProficiencyLevel _level = widget.listing.level;
  late final _description = TextEditingController(
    text: widget.listing.description,
  );
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _description.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final listing = widget.listing;
    final description = _description.text.trim();
    final unchanged =
        _level == listing.level && description == (listing.description ?? '');
    final messenger = ScaffoldMessenger.of(context);
    if (unchanged) {
      popOrGo(context, Routes.mySkills);
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref
          .read(skillActionsProvider)
          .update(listing, level: _level, description: description);
      if (!mounted) return;
      messenger.showSnackBar(
        SnackBar(content: Text('Updated ${listing.skill.name}.')),
      );
      popOrGo(context, Routes.mySkills);
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = friendlyErrorText(
          error,
          fieldLabels: const {'description': 'The note'},
        );
      });
    }
  }

  Future<void> _remove() async {
    final listing = widget.listing;
    if (!await confirmRemoveListing(context, listing)) return;
    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(skillActionsProvider).remove(listing);
      messenger.showSnackBar(
        SnackBar(content: Text('Removed ${listing.skill.name}.')),
      );
      router.canPop() ? router.pop() : router.go(Routes.mySkills);
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = friendlyErrorText(error);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final listing = widget.listing;
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        ReadableWidth(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                listing.skill.name,
                key: const Key('editSkill.name'),
                style: text.headlineSmall,
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                '${listing.skill.category.name} · '
                '${listing.type == SkillType.teach ? 'You teach this' : 'You want to learn this'}',
                style: text.bodyMedium?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
              const SizedBox(height: AppSpacing.lg),
              Text(
                listing.type == SkillType.teach
                    ? 'How well do you know it?'
                    : 'What is your current level?',
                style: text.titleSmall,
              ),
              const SizedBox(height: AppSpacing.sm),
              LevelPicker(
                selected: _level,
                enabled: !_busy,
                onChanged: (level) => setState(() => _level = level),
              ),
              const SizedBox(height: AppSpacing.lg),
              AppTextField(
                controller: _description,
                fieldKey: const Key('editSkill.description'),
                label: 'Note (optional)',
                keyboardType: TextInputType.multiline,
                textInputAction: TextInputAction.newline,
                textCapitalization: TextCapitalization.sentences,
                minLines: 2,
                maxLines: 5,
                maxLength: ProfileValidators.listingDescriptionMax,
                enabled: !_busy,
              ),
              if (_error != null) ...[
                const SizedBox(height: AppSpacing.md),
                StatusBanner(
                  key: const Key('editSkill.error'),
                  message: _error!,
                ),
              ],
              const SizedBox(height: AppSpacing.lg),
              PrimaryButton(
                key: const Key('editSkill.save'),
                label: 'Save changes',
                loading: _busy,
                onPressed: _save,
              ),
              const SizedBox(height: AppSpacing.sm),
              TextButton.icon(
                key: const Key('editSkill.remove'),
                style: TextButton.styleFrom(foregroundColor: scheme.error),
                onPressed: _busy ? null : _remove,
                icon: const Icon(Icons.delete_outline_rounded),
                label: const Text('Remove from my skills'),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _ListingNotFound extends StatelessWidget {
  const _ListingNotFound();

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(AppSpacing.lg),
      child: ResultView(
        key: const Key('editSkill.notFound'),
        icon: Icons.search_off_rounded,
        title: 'Skill not found',
        message: 'This skill is no longer in your list.',
        isError: true,
        actions: [
          OutlinedButton(
            onPressed: () => context.go(Routes.mySkills),
            child: const Text('Back to my skills'),
          ),
        ],
      ),
    ),
  );
}
