import 'package:material_ui/material_ui.dart';

import '../../../../core/theme/app_theme.dart';
import '../../data/discovery_models.dart';
import '../match_reasons.dart';
import 'student_card.dart';

IconData _reasonIcon(MatchReasonKind kind) => switch (kind) {
  MatchReasonKind.canTeachYou => Icons.school_outlined,
  MatchReasonKind.wantsToLearnFromYou => Icons.volunteer_activism_outlined,
  MatchReasonKind.relatedCategory => Icons.hub_outlined,
  MatchReasonKind.sameUniversity => Icons.location_city_outlined,
};

/// A suggested student with the reasons for the suggestion. The relevance
/// score is never shown: it orders the list, it doesn't measure compatibility.
class MatchCard extends StatelessWidget {
  const MatchCard({
    required this.match,
    required this.onTap,
    this.maxReasons,
    super.key,
  });

  final StudentMatch match;
  final VoidCallback onTap;

  /// Show only the first few reasons (compact cards on Discover).
  final int? maxReasons;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final reasons = maxReasons == null
        ? match.reasons
        : match.reasons.take(maxReasons!).toList();
    return Card(
      key: Key('match.${match.student.userId}'),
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
                student: match.student,
                trailing: const Icon(Icons.chevron_right_rounded),
              ),
              if (match.mutual) ...[
                const SizedBox(height: AppSpacing.sm),
                Container(
                  key: Key('match.mutual.${match.student.userId}'),
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpacing.sm,
                    vertical: 2,
                  ),
                  decoration: BoxDecoration(
                    color: scheme.primaryContainer,
                    borderRadius: BorderRadius.circular(AppSpacing.sm),
                  ),
                  child: Text(
                    'Skill exchange possible',
                    style: text.labelMedium?.copyWith(
                      color: scheme.onPrimaryContainer,
                    ),
                  ),
                ),
              ],
              const SizedBox(height: AppSpacing.sm),
              for (final reason in reasons)
                Padding(
                  padding: const EdgeInsets.only(top: AppSpacing.xs),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(
                        _reasonIcon(reason.kind),
                        size: 18,
                        color: scheme.primary,
                      ),
                      const SizedBox(width: AppSpacing.sm),
                      Expanded(child: Text(matchReasonText(reason))),
                    ],
                  ),
                ),
              if (reasons.length < match.reasons.length)
                Padding(
                  padding: const EdgeInsets.only(top: AppSpacing.xs),
                  child: Text(
                    '+${match.reasons.length - reasons.length} more reasons',
                    style: text.bodySmall?.copyWith(
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
