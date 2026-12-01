import 'package:material_ui/material_ui.dart';

import '../../../../core/theme/app_theme.dart';
import '../../data/skill_models.dart';

/// A small pill showing a proficiency level.
class LevelBadge extends StatelessWidget {
  const LevelBadge(this.level, {super.key});

  final ProficiencyLevel level;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.sm,
        vertical: 2,
      ),
      decoration: BoxDecoration(
        color: scheme.secondaryContainer,
        borderRadius: BorderRadius.circular(AppSpacing.sm),
      ),
      child: Text(
        level.label,
        style: Theme.of(context).textTheme.labelMedium
            ?.copyWith(color: scheme.onSecondaryContainer),
      ),
    );
  }
}

/// One listing: skill name, category, level and optional description.
/// [onTap] opens it for editing; [onRemove] shows a remove button.
class SkillListingTile extends StatelessWidget {
  const SkillListingTile({
    required this.listing,
    this.onTap,
    this.onRemove,
    super.key,
  });

  final SkillListing listing;
  final VoidCallback? onTap;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    return Card(
      margin: const EdgeInsets.only(bottom: AppSpacing.sm),
      elevation: 0,
      color: scheme.surfaceContainerLow,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(AppRadius.field),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.md,
            AppSpacing.sm + AppSpacing.xs,
            AppSpacing.xs,
            AppSpacing.sm + AppSpacing.xs,
          ),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(listing.skill.name, style: text.titleSmall),
                    const SizedBox(height: AppSpacing.xs),
                    Wrap(
                      spacing: AppSpacing.sm,
                      runSpacing: AppSpacing.xs,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        LevelBadge(listing.level),
                        Text(
                          listing.skill.category.name,
                          style: text.bodySmall?.copyWith(
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                      ],
                    ),
                    if (listing.description != null) ...[
                      const SizedBox(height: AppSpacing.xs),
                      Text(listing.description!, style: text.bodyMedium),
                    ],
                  ],
                ),
              ),
              if (onRemove != null)
                IconButton(
                  key: Key('skills.remove.${listing.id}'),
                  tooltip: 'Remove ${listing.skill.name}',
                  icon: const Icon(Icons.delete_outline_rounded),
                  onPressed: onRemove,
                )
              else if (onTap != null)
                const Padding(
                  padding: EdgeInsets.all(AppSpacing.sm),
                  child: Icon(Icons.chevron_right_rounded),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// A list of listings with a friendly message when it's empty.
class SkillListingList extends StatelessWidget {
  const SkillListingList({
    required this.listings,
    required this.emptyText,
    this.onTap,
    this.onRemove,
    super.key,
  });

  final List<SkillListing> listings;
  final String emptyText;
  final void Function(SkillListing listing)? onTap;
  final void Function(SkillListing listing)? onRemove;

  @override
  Widget build(BuildContext context) {
    if (listings.isEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
        child: Text(
          emptyText,
          style: Theme.of(context).textTheme.bodyMedium
              ?.copyWith(color: Theme.of(context).colorScheme.onSurfaceVariant),
        ),
      );
    }
    return Column(
      children: [
        for (final listing in listings)
          SkillListingTile(
            listing: listing,
            onTap: onTap == null ? null : () => onTap!(listing),
            onRemove: onRemove == null ? null : () => onRemove!(listing),
          ),
      ],
    );
  }
}

/// Asks before removing a listing. Returns true if the student confirmed.
Future<bool> confirmRemoveListing(
  BuildContext context,
  SkillListing listing,
) async {
  final verb = listing.type == SkillType.teach ? 'teach' : 'learn';
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text('Remove ${listing.skill.name}?'),
      content: Text(
        'It will no longer appear in the skills you $verb. '
        'You can add it again at any time.',
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(false),
          child: const Text('Cancel'),
        ),
        FilledButton(
          key: const Key('skills.confirmRemove'),
          style: FilledButton.styleFrom(
            backgroundColor: Theme.of(context).colorScheme.error,
            foregroundColor: Theme.of(context).colorScheme.onError,
          ),
          onPressed: () => Navigator.of(context).pop(true),
          child: const Text('Remove'),
        ),
      ],
    ),
  );
  return confirmed ?? false;
}

/// Choose a proficiency level (one of four chips).
class LevelPicker extends StatelessWidget {
  const LevelPicker({
    required this.selected,
    required this.onChanged,
    this.enabled = true,
    super.key,
  });

  final ProficiencyLevel? selected;
  final ValueChanged<ProficiencyLevel> onChanged;
  final bool enabled;

  @override
  Widget build(BuildContext context) => Wrap(
    spacing: AppSpacing.sm,
    runSpacing: AppSpacing.sm,
    children: [
      for (final level in ProficiencyLevel.values)
        ChoiceChip(
          key: Key('level.${level.apiValue}'),
          label: Text(level.label),
          selected: selected == level,
          onSelected: enabled ? (_) => onChanged(level) : null,
        ),
    ],
  );
}
