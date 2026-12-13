import 'package:material_ui/material_ui.dart';

import '../../../../core/theme/app_theme.dart';
import '../../../../shared/widgets/student_avatar.dart';
import '../../data/profile_models.dart';

const _months = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/// "December 2026" (local time).
String formatMonthYear(DateTime date) {
  final local = date.toLocal();
  return '${_months[local.month - 1]} ${local.year}';
}

/// Avatar, name, headline and university at the top of a profile.
class ProfileHeader extends StatelessWidget {
  const ProfileHeader({
    required this.profile,
    this.subtitle,
    this.avatar,
    super.key,
  });

  final PublicProfile profile;

  /// Extra line under the name (e.g. the legal name on "My profile").
  final String? subtitle;

  /// Replaces the plain picture ("My profile" shows one that can be changed).
  final Widget? avatar;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    return Column(
      children: [
        avatar ??
            StudentAvatar(
              name: profile.displayName,
              imageUrl: profile.avatarUrl,
              radius: 40,
            ),
        const SizedBox(height: AppSpacing.md),
        Text(
          profile.displayName,
          key: const Key('profile.displayName'),
          style: text.headlineSmall,
          textAlign: TextAlign.center,
        ),
        if (subtitle != null) ...[
          const SizedBox(height: AppSpacing.xs),
          Text(
            subtitle!,
            style: text.bodyMedium?.copyWith(color: scheme.onSurfaceVariant),
            textAlign: TextAlign.center,
          ),
        ],
        if (profile.headline != null) ...[
          const SizedBox(height: AppSpacing.sm),
          Text(
            profile.headline!,
            style: text.bodyLarge,
            textAlign: TextAlign.center,
          ),
        ],
        if (profile.university != null) ...[
          const SizedBox(height: AppSpacing.sm),
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.school_outlined,
                size: 18,
                color: scheme.onSurfaceVariant,
              ),
              const SizedBox(width: AppSpacing.xs),
              Flexible(
                child: Text(
                  profile.university!.name,
                  style: text.bodyMedium?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ),
            ],
          ),
        ],
      ],
    );
  }
}

/// "Label: value" row with an icon.
class InfoRow extends StatelessWidget {
  const InfoRow({
    required this.icon,
    required this.label,
    required this.value,
    super.key,
  });

  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.xs + 2),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 20, color: scheme.onSurfaceVariant),
          const SizedBox(width: AppSpacing.sm + AppSpacing.xs),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: text.labelMedium?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
                Text(value, style: text.bodyLarge),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Bio and study details shared by "My profile" and public profiles.
class ProfileAbout extends StatelessWidget {
  const ProfileAbout({required this.profile, super.key});

  final PublicProfile profile;

  @override
  Widget build(BuildContext context) {
    final year = profile.yearOfStudy;
    final study = [
      ?profile.studyLevel?.label,
      if (year != null) 'Year $year',
    ].join(' · ');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (profile.bio != null)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.sm),
            child: Text(
              profile.bio!,
              style: Theme.of(context).textTheme.bodyLarge,
            ),
          ),
        if (profile.fieldOfStudy != null)
          InfoRow(
            icon: Icons.menu_book_outlined,
            label: 'Field of study',
            value: profile.fieldOfStudy!,
          ),
        if (study.isNotEmpty)
          InfoRow(icon: Icons.school_outlined, label: 'Study', value: study),
        InfoRow(
          icon: Icons.schedule_rounded,
          label: 'Time zone',
          value: profile.timezone,
        ),
        if (profile.languages.isNotEmpty)
          InfoRow(
            icon: Icons.translate_rounded,
            label: 'Languages',
            value: profile.languages.map((l) => l.toUpperCase()).join(', '),
          ),
      ],
    );
  }
}
