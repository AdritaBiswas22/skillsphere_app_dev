import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../shared/widgets/async_views.dart';
import '../application/skills_providers.dart';
import '../data/skill_models.dart';
import 'widgets/skill_widgets.dart';

/// The skills the student teaches and wants to learn: add, edit, remove.
class MySkillsScreen extends ConsumerWidget {
  const MySkillsScreen({super.key});

  Future<void> _remove(
    BuildContext context,
    WidgetRef ref,
    SkillListing listing,
  ) async {
    if (!await confirmRemoveListing(context, listing)) return;
    if (!context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(skillActionsProvider).remove(listing);
      messenger.showSnackBar(
        SnackBar(content: Text('Removed ${listing.skill.name}.')),
      );
    } on ApiException catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyErrorText(error))));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final skills = ref.watch(mySkillsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('My skills')),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('skills.add'),
        onPressed: () => context.push(Routes.addSkill),
        icon: const Icon(Icons.add_rounded),
        label: const Text('Add skill'),
      ),
      body: SafeArea(
        child: skills.when(
          data: (value) => RefreshIndicator(
            onRefresh: () =>
                refreshQuietly(ref.refresh(mySkillsProvider.future)),
            child: ListView(
              // Room at the bottom so the button never covers the last item.
              padding: const EdgeInsets.fromLTRB(
                AppSpacing.lg,
                AppSpacing.sm,
                AppSpacing.lg,
                96,
              ),
              children: [
                ReadableWidth(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      for (final type in SkillType.values)
                        ..._section(context, ref, value, type),
                    ],
                  ),
                ),
              ],
            ),
          ),
          error: (error, _) => ErrorRetryView(
            message: friendlyErrorText(error),
            onRetry: () => ref.invalidate(mySkillsProvider),
          ),
          loading: () => const LoadingView(),
        ),
      ),
    );
  }

  List<Widget> _section(
    BuildContext context,
    WidgetRef ref,
    MySkills skills,
    SkillType type,
  ) {
    final listings = skills.ofType(type);
    return [
      SectionHeader(
        '${type.sectionTitle} (${listings.length})',
        trailing: TextButton.icon(
          key: Key('skills.add.${type.apiValue}'),
          onPressed: () =>
              context.push(Routes.addSkillWith(type: type.apiValue)),
          icon: const Icon(Icons.add_rounded, size: 18),
          label: const Text('Add'),
        ),
      ),
      SkillListingList(
        key: Key('skills.list.${type.apiValue}'),
        listings: listings,
        emptyText: type == SkillType.teach
            ? "Add skills you're happy to help other students with."
            : 'Add skills you would like other students to help you learn.',
        onTap: (listing) => context.push(Routes.editSkill(listing.id)),
        onRemove: (listing) => _remove(context, ref, listing),
      ),
    ];
  }
}
