import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../../core/errors/friendly_error.dart';
import '../../../../core/router/app_router.dart';
import '../../../../core/theme/app_theme.dart';
import '../../../../shared/widgets/async_views.dart';
import '../../../../shared/widgets/feedback.dart';
import '../../../../shared/widgets/student_avatar.dart';
import '../../../discovery/presentation/widgets/paged_list_footer.dart';
import '../../../learning_requests/application/booking_providers.dart';
import '../../data/review_models.dart';

/// The reviews a student received, with their average (public profiles).
/// Nothing before the launch: reviews don't exist then.
class ReviewsSection extends ConsumerWidget {
  const ReviewsSection({required this.userId, super.key});

  final String userId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!ref.watch(launchedProvider)) return const SizedBox.shrink();
    // Reviews on the profile
    // Load the reviews of this student
    final state = ref.watch(receivedReviewsProvider(userId));
    final controller = ref.read(receivedReviewsProvider(userId).notifier);
    final average = (state.lastPage as ReviewPage?)?.averageRating;
    return Column(
      key: const Key('reviews'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SectionHeader('Reviews'),
        if (state.loading)
          const LoadingView()
        else if (state.error != null && state.items.isEmpty)
          StatusBanner(
            message: friendlyErrorText(state.error!),
            action: TextButton(
              key: const Key('reviews.retry'),
              onPressed: controller.reload,
              child: const Text('Try again'),
            ),
          )
        // No reviews: show a short text
        else if (average == null)
          const Text('No reviews yet.')
        else ...[
          Row(
            children: [
              Text(
                // The average with one digit, for example 5.0
                average.toStringAsFixed(1),
                key: const Key('reviews.average'),
                style: Theme.of(context).textTheme.headlineMedium,
              ),
              const SizedBox(width: AppSpacing.sm),
              // The stars
              Stars(average.round()),
              const SizedBox(width: AppSpacing.sm),
              Flexible(
                child: Text(
                  // How many reviews
                  '${state.total} ${state.total == 1 ? 'review' : 'reviews'}',
                ),
              ),
            ],
          ),
          // One line for every review
          for (final review in state.items) _ReviewTile(review),
          if (state.hasMore)
            PagedListFooter(
              state: state,
              onLoadMore: controller.loadMore,
              noun: 'review',
            ),
        ],
      ],
    );
  }
}

/// "★★★★☆"
class Stars extends StatelessWidget {
  const Stars(this.rating, {super.key});

  final int rating;

  @override
  Widget build(BuildContext context) => Semantics(
    label: '$rating of 5 stars',
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var star = 1; star <= 5; star++)
          Icon(
            star <= rating ? Icons.star_rounded : Icons.star_outline_rounded,
            size: 18,
            color: Theme.of(context).colorScheme.primary,
          ),
      ],
    ),
  );
}

class _ReviewTile extends StatelessWidget {
  const _ReviewTile(this.review);

  final Review review;

  @override
  Widget build(BuildContext context) {
    final reviewer = review.reviewer;
    final date = MaterialLocalizations.of(context)
        .formatShortDate(review.createdAt.toLocal());
    return ListTile(
      key: Key('review.${review.id}'),
      contentPadding: EdgeInsets.zero,
      leading: reviewer == null
          ? const CircleAvatar(child: Icon(Icons.person_outline_rounded))
          : StudentAvatar(
              name: reviewer.displayName,
              imageUrl: reviewer.avatarUrl,
              radius: 20,
            ),
      title: Text(reviewer?.displayName ?? 'Anonymous student'),
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: AppSpacing.sm,
            children: [Stars(review.rating), Text(date)],
          ),
          if (review.comment != null)
            Text(review.comment!, style: Theme.of(context).textTheme.bodyLarge),
        ],
      ),
      onTap: reviewer == null
          ? null
          : () => context.push(Routes.student(reviewer.userId)),
    );
  }
}
