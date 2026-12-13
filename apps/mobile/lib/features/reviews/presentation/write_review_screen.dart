import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../shared/widgets/async_views.dart';
import '../../../shared/widgets/feedback.dart';
import '../../../shared/widgets/form_fields.dart';
import '../../learning_requests/application/booking_providers.dart';
import '../../sessions/data/session_models.dart';
import '../../sessions/presentation/widgets/booking_widgets.dart';

/// Review the other participant of a completed session, once.
class WriteReviewScreen extends ConsumerWidget {
  const WriteReviewScreen({required this.sessionId, super.key});

  final String sessionId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionDetailProvider(sessionId));
    return Scaffold(
      appBar: AppBar(title: const Text('Write a review')),
      body: SafeArea(
        child: session.when(
          // A failed background refresh must not discard the review.
          skipError: true,
          data: (value) => value.canReview
              ? _ReviewForm(session: value)
              : const Center(
                  child: Padding(
                    padding: EdgeInsets.all(AppSpacing.lg),
                    child: Text(
                      'You can’t review this session, or you already did.',
                      key: Key('review.unavailable'),
                      textAlign: TextAlign.center,
                    ),
                  ),
                ),
          error: (error, _) => ErrorRetryView(
            message: friendlyErrorText(error),
            onRetry: () => ref.invalidate(sessionDetailProvider(sessionId)),
          ),
          loading: () => const LoadingView(),
        ),
      ),
    );
  }
}

class _ReviewForm extends ConsumerStatefulWidget {
  const _ReviewForm({required this.session});

  final LearningSession session;

  @override
  ConsumerState<_ReviewForm> createState() => _ReviewFormState();
}

class _ReviewFormState extends ConsumerState<_ReviewForm> {
  final _comment = TextEditingController();
  int _rating = 0;
  bool _sending = false;
  String? _error;

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    final name = widget.session.other.displayName;
    final ok = await confirmBookingAction(
      context,
      title: 'Publish this review?',
      message:
          'Everyone can read it on $name’s profile, with your name unless your '
          'profile is hidden. You can’t change or delete it later.',
      confirmLabel: 'Publish',
      confirmKey: const Key('review.confirm'),
    );
    if (!ok || !mounted) return;
    setState(() {
      _sending = true;
      _error = null;
    });
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref
          .read(bookingActionsProvider)
          .review(widget.session.id, rating: _rating, comment: _comment.text);
      messenger.showSnackBar(
        const SnackBar(content: Text('Review published. Thank you!')),
      );
      if (mounted) popOrGo(context, Routes.session(widget.session.id));
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _sending = false;
        _error = friendlyErrorText(
          error,
          fieldLabels: const {'comment': 'Comment'},
        );
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.session;
    final text = Theme.of(context).textTheme;
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        ReadableWidth(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'How was your ${s.skill.name} session with ${s.other.displayName}?',
                style: text.titleLarge,
              ),
              const SizedBox(height: AppSpacing.md),
              Wrap(
                alignment: WrapAlignment.center,
                children: [
                  for (var star = 1; star <= 5; star++)
                    IconButton(
                      key: Key('review.star.$star'),
                      tooltip: star == 1 ? '1 star' : '$star stars',
                      iconSize: 36,
                      isSelected: star <= _rating,
                      color: Theme.of(context).colorScheme.primary,
                      icon: const Icon(Icons.star_outline_rounded),
                      selectedIcon: const Icon(Icons.star_rounded),
                      onPressed: _sending
                          ? null
                          : () => setState(() => _rating = star),
                    ),
                ],
              ),
              const SizedBox(height: AppSpacing.md),
              AppTextField(
                controller: _comment,
                fieldKey: const Key('review.comment'),
                label: 'Comment (optional)',
                keyboardType: TextInputType.multiline,
                textInputAction: TextInputAction.newline,
                textCapitalization: TextCapitalization.sentences,
                minLines: 3,
                maxLines: 8,
                maxLength: 1000,
                enabled: !_sending,
              ),
              if (_error != null) ...[
                const SizedBox(height: AppSpacing.md),
                StatusBanner(key: const Key('review.error'), message: _error!),
              ],
              const SizedBox(height: AppSpacing.lg),
              PrimaryButton(
                key: const Key('review.submit'),
                label: _rating == 0 ? 'Choose 1 to 5 stars' : 'Publish review',
                loading: _sending,
                onPressed: _rating == 0 ? null : _submit,
              ),
            ],
          ),
        ),
      ],
    );
  }
}
