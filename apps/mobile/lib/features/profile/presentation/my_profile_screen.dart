import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../shared/widgets/async_views.dart';
import '../../credits/presentation/widgets/credit_widgets.dart';
import '../../learning_requests/application/booking_providers.dart';
import '../../skills/data/skill_models.dart';
import '../../skills/presentation/widgets/skill_widgets.dart';
import '../application/profile_providers.dart';
import '../data/profile_models.dart';
import 'widgets/avatar_editor.dart';
import 'widgets/profile_widgets.dart';

/// The signed-in student's own profile, including private details and skills.
class MyProfileScreen extends ConsumerWidget {
  const MyProfileScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(myProfileProvider);
    return Scaffold(
      appBar: AppBar(
        title: const Text('My profile'),
        actions: [
          IconButton(
            key: const Key('profile.edit'),
            tooltip: 'Edit profile',
            icon: const Icon(Icons.edit_outlined),
            onPressed: profile.hasValue
                ? () => context.push(Routes.editProfile)
                : null,
          ),
        ],
      ),
      body: SafeArea(
        child: profile.when(
          data: (value) => RefreshIndicator(
            onRefresh: () {
              ref.invalidate(creditsProvider);
              return refreshQuietly(ref.refresh(myProfileProvider.future));
            },
            child: _MyProfileBody(profile: value),
          ),
          error: (error, _) => ErrorRetryView(
            message: friendlyErrorText(error),
            onRetry: () => ref.invalidate(myProfileProvider),
          ),
          loading: () => const LoadingView(),
        ),
      ),
    );
  }
}

class _MyProfileBody extends StatelessWidget {
  const _MyProfileBody({required this.profile});

  final MyProfile profile;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        ReadableWidth(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ProfileHeader(
                profile: profile,
                avatar: AvatarEditor(profile: profile),
                subtitle: profile.fullName == profile.displayName
                    ? null
                    : profile.fullName,
              ),
              const SizedBox(height: AppSpacing.md),
              Center(
                child: Chip(
                  key: const Key('profile.visibility'),
                  avatar: Icon(
                    profile.isDiscoverable
                        ? Icons.visibility_outlined
                        : Icons.visibility_off_outlined,
                    size: 18,
                  ),
                  label: Text(
                    profile.isDiscoverable
                        ? 'Visible to other students'
                        : 'Hidden from other students',
                  ),
                ),
              ),
              const SizedBox(height: AppSpacing.md),
              Row(
                children: [
                  Expanded(
                    child: FilledButton.tonalIcon(
                      key: const Key('profile.editButton'),
                      onPressed: () => context.push(Routes.editProfile),
                      icon: const Icon(Icons.edit_outlined),
                      label: const Text('Edit profile'),
                    ),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: OutlinedButton.icon(
                      key: const Key('profile.preview'),
                      onPressed: () =>
                          context.push(Routes.student(profile.userId)),
                      icon: const Icon(Icons.person_search_outlined),
                      label: const Text('Public view'),
                    ),
                  ),
                ],
              ),
              const CreditSummary(),
              const SectionHeader('About'),
              ProfileAbout(profile: profile),
              InfoRow(
                icon: Icons.alternate_email_rounded,
                label: 'University email · only you can see this',
                value: profile.email,
              ),
              SectionHeader(SkillType.teach.sectionTitle),
              SkillListingList(
                listings: profile.skills.teaching,
                emptyText: "You haven't added any skills to teach yet.",
              ),
              SectionHeader(SkillType.learn.sectionTitle),
              SkillListingList(
                listings: profile.skills.learning,
                emptyText: "You haven't added any skills to learn yet.",
              ),
              const SizedBox(height: AppSpacing.md),
              FilledButton.icon(
                key: const Key('profile.manageSkills'),
                onPressed: () => context.push(Routes.mySkills),
                icon: const Icon(Icons.auto_awesome_outlined),
                label: const Text('Manage my skills'),
              ),
              const SizedBox(height: AppSpacing.md),
              Text(
                'Member since ${formatMonthYear(profile.memberSince)}',
                style: text.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
                textAlign: TextAlign.center,
              ),
            ],
          ),
        ),
      ],
    );
  }
}
