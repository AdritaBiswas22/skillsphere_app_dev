import 'package:material_ui/material_ui.dart';

import '../../../../core/theme/app_theme.dart';
import '../../data/discovery_models.dart';

/// Avatar initial + name + university, shared by student and match cards.
class StudentCardHeader extends StatelessWidget {
  const StudentCardHeader({required this.student, this.trailing, super.key});

  final StudentCard student;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final subtitle = [
      ?student.university?.name,
      ?student.fieldOfStudy,
    ].join(' · ');
    return Row(
      children: [
        CircleAvatar(
          radius: 22,
          backgroundColor: scheme.primaryContainer,
          child: Text(
            student.displayName.isEmpty
                ? '?'
                : student.displayName.characters.first.toUpperCase(),
            style: text.titleMedium?.copyWith(color: scheme.onPrimaryContainer),
          ),
        ),
        const SizedBox(width: AppSpacing.sm + AppSpacing.xs),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(student.displayName, style: text.titleMedium),
              if (subtitle.isNotEmpty)
                Text(
                  subtitle,
                  style: text.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
            ],
          ),
        ),
        ?trailing,
      ],
    );
  }
}

/// "Teaches: Python · Excel +2" or "Wants to learn: …", with a distinct
/// icon and colour so teaching and learning are never confused.
class SkillChipsRow extends StatelessWidget {
  const SkillChipsRow({
    required this.label,
    required this.skills,
    required this.teaching,
    this.highlightSkillId,
    this.maxShown = 4,
    super.key,
  });

  final String label;
  final List<CardSkill> skills;
  final bool teaching;
  final String? highlightSkillId;
  final int maxShown;

  @override
  Widget build(BuildContext context) {
    if (skills.isEmpty) return const SizedBox.shrink();
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    // The filtered skill first, so it's always visible.
    final ordered = [
      ...skills.where((s) => s.skillId == highlightSkillId),
      ...skills.where((s) => s.skillId != highlightSkillId),
    ];
    final shown = ordered.take(maxShown).toList();
    final hidden = ordered.length - shown.length;
    final background = teaching
        ? scheme.tertiaryContainer
        : scheme.secondaryContainer;
    final foreground = teaching
        ? scheme.onTertiaryContainer
        : scheme.onSecondaryContainer;
    return Padding(
      padding: const EdgeInsets.only(top: AppSpacing.sm),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 3),
            child: Icon(
              teaching
                  ? Icons.school_outlined
                  : Icons.lightbulb_outline_rounded,
              size: 18,
              color: scheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(width: AppSpacing.xs),
          Expanded(
            child: Wrap(
              spacing: AppSpacing.xs,
              runSpacing: AppSpacing.xs,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text('$label:', style: text.labelMedium),
                for (final skill in shown)
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: AppSpacing.sm,
                      vertical: 2,
                    ),
                    decoration: BoxDecoration(
                      color: background,
                      borderRadius: BorderRadius.circular(AppSpacing.sm),
                      border: skill.skillId == highlightSkillId
                          ? Border.all(color: scheme.primary, width: 1.5)
                          : null,
                    ),
                    child: Text(
                      '${skill.name} · ${skill.level.label}',
                      style: text.labelMedium?.copyWith(color: foreground),
                    ),
                  ),
                if (hidden > 0)
                  Text(
                    '+$hidden more',
                    style: text.labelMedium?.copyWith(
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// A student in search results. Tapping opens their public profile.
class StudentCardTile extends StatelessWidget {
  const StudentCardTile({
    required this.student,
    required this.onTap,
    this.highlightSkillId,
    super.key,
  });

  final StudentCard student;
  final VoidCallback onTap;
  final String? highlightSkillId;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      key: Key('student.${student.userId}'),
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
          padding: const EdgeInsets.all(AppSpacing.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              StudentCardHeader(
                student: student,
                trailing: const Icon(Icons.chevron_right_rounded),
              ),
              if (student.headline != null) ...[
                const SizedBox(height: AppSpacing.sm),
                Text(student.headline!),
              ],
              SkillChipsRow(
                label: 'Teaches',
                skills: student.teaching,
                teaching: true,
                highlightSkillId: highlightSkillId,
              ),
              SkillChipsRow(
                label: 'Wants to learn',
                skills: student.learning,
                teaching: false,
                highlightSkillId: highlightSkillId,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
