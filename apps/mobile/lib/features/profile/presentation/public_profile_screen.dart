import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../shared/widgets/async_views.dart';
import '../../../shared/widgets/feedback.dart';
import '../../auth/application/auth_controller.dart';
import '../../chat/presentation/widgets/chat_widgets.dart';
import '../../learning_requests/application/booking_providers.dart';
import '../../reviews/presentation/widgets/review_widgets.dart';
import '../../skills/data/skill_models.dart';
import '../../skills/presentation/widgets/skill_widgets.dart';
import '../application/profile_providers.dart';
import '../data/profile_models.dart';
import 'widgets/profile_widgets.dart';

/// A student's public profile: only what other students may see
/// (no email, legal names or account settings - the server never sends them).
class PublicProfileScreen extends ConsumerWidget {
  const PublicProfileScreen({required this.userId, super.key});

  final String userId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(publicProfileProvider(userId));
    final isMe = ref.watch(currentUserIdProvider) == userId;
    return Scaffold(
      appBar: AppBar(
        title: Text(isMe ? 'Your public profile' : 'Student profile'),
      ),
      body: SafeArea(
        child: profile.when(
          data: (value) => RefreshIndicator(
            onRefresh: () {
              ref.invalidate(receivedReviewsProvider(userId));
              return refreshQuietly(
                ref.refresh(publicProfileProvider(userId).future),
              );
            },
            child: _PublicProfileBody(profile: value, isMe: isMe),
          ),
          error: (error, _) =>
              error is ApiException && error.type == ApiErrorType.notFound
              ? const _NotAvailable()
              : ErrorRetryView(
                  message: friendlyErrorText(error),
                  onRetry: () => ref.invalidate(publicProfileProvider(userId)),
                ),
          loading: () => const LoadingView(),
        ),
      ),
    );
  }
}

class _PublicProfileBody extends StatelessWidget {
  const _PublicProfileBody({required this.profile, required this.isMe});

  final PublicProfile profile;
  final bool isMe;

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
              if (isMe) ...[
                const StatusBanner(
                  key: Key('publicProfile.previewBanner'),
                  tone: BannerTone.info,
                  message:
                      'This is how other students see your profile. '
                      'Your email and legal name are never shown.',
                ),
                const SizedBox(height: AppSpacing.lg),
              ],
              ProfileHeader(profile: profile),
              const SizedBox(height: AppSpacing.xs),
              Text(
                'Member since ${formatMonthYear(profile.memberSince)}',
                style: text.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
                textAlign: TextAlign.center,
              ),
              // Request to learn button
              // Show the button only on other profiles, and only if this student teaches something
              if (!isMe && profile.skills.teaching.isNotEmpty) ...[
                const SizedBox(height: AppSpacing.md),
                // A filled button with an icon
                FilledButton.icon(
                  // The name of the button in the code
                  key: const Key('publicProfile.requestToLearn'),
                  // On tap: open the next screen and tell it which student this is
                  onPressed: () =>
                      context.push(Routes.requestToLearn(profile.userId)),
                  // The school icon and the text on the button
                  icon: const Icon(Icons.school_outlined),
                  label: const Text('Request to learn'),
                ),
              ],
              // Never on my own profile. Whether chatting is allowed is up to
              // the backend (it answers CHAT_NOT_ALLOWED otherwise).
              if (!isMe) ...[
                const SizedBox(height: AppSpacing.sm),
                MessageButton(
                  key: const Key('publicProfile.message'),
                  participantId: profile.userId,
                ),
              ],
              const SectionHeader('About'),
              ProfileAbout(profile: profile),
              SectionHeader(_title(SkillType.teach)),
              SkillListingList(
                listings: profile.skills.teaching,
                emptyText: 'No skills to teach listed yet.',
              ),
              SectionHeader(_title(SkillType.learn)),
              SkillListingList(
                listings: profile.skills.learning,
                emptyText: 'No skills to learn listed yet.',
              ),
              ReviewsSection(userId: profile.userId),
            ],
          ),
        ),
      ],
    );
  }

  String _title(SkillType type) => switch (type) {
    SkillType.teach => isMe ? 'Skills I can teach' : 'Can teach',
    SkillType.learn => isMe ? 'Skills I want to learn' : 'Wants to learn',
  };
}

class _NotAvailable extends StatelessWidget {
  const _NotAvailable();

  @override
  Widget build(BuildContext context) => Center(
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: AppSpacing.maxContentWidth),
        child: ResultView(
          key: const Key('publicProfile.notFound'),
          icon: Icons.person_off_outlined,
          title: 'Profile not available',
          message: "This student's profile doesn't exist or isn't visible right now.",
          isError: true,
          actions: [
            OutlinedButton(
              onPressed: () =>
                  context.canPop() ? context.pop() : context.go(Routes.home),
              child: const Text('Go back'),
            ),
          ],
        ),
      ),
    ),
  );
}
