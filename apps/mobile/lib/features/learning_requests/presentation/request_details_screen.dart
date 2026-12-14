import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/date_time_format.dart';
import '../../../shared/widgets/async_views.dart';
import '../../../shared/widgets/feedback.dart';
import '../../chat/presentation/widgets/chat_widgets.dart';
import '../../credits/data/credit_models.dart';
import '../../credits/presentation/widgets/credit_widgets.dart';
import '../../profile/presentation/widgets/profile_widgets.dart';
import '../../sessions/presentation/widgets/booking_widgets.dart';
import '../application/booking_providers.dart';
import '../data/learning_request_models.dart';
import 'request_actions.dart';

/// One learning request, with only the actions you are allowed to take.
class RequestDetailsScreen extends ConsumerWidget {
  const RequestDetailsScreen({required this.requestId, super.key});

  final String requestId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final request = ref.watch(requestDetailProvider(requestId));
    return Scaffold(
      appBar: AppBar(title: const Text('Learning request')),
      body: SafeArea(
        child: request.when(
          data: (value) => RefreshIndicator(
            onRefresh: () => refreshQuietly(
              ref.refresh(requestDetailProvider(requestId).future),
            ),
            child: _Details(request: value),
          ),
          error: (error, _) =>
              error is ApiException && error.type == ApiErrorType.notFound
              ? const Center(
                  child: Padding(
                    padding: EdgeInsets.all(AppSpacing.lg),
                    child: Text(
                      'This request doesn’t exist or isn’t yours.',
                      key: Key('requestDetail.notFound'),
                    ),
                  ),
                )
              : ErrorRetryView(
                  message: friendlyErrorText(error),
                  onRetry: () =>
                      ref.invalidate(requestDetailProvider(requestId)),
                ),
          loading: () => const LoadingView(),
        ),
      ),
    );
  }
}

class _Details extends ConsumerWidget {
  const _Details({required this.request});

  final LearningRequest request;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final other = request.other;
    final headline = request.iAmRecipient
        ? '${other.displayName} wants to learn ${request.skill.name} from you'
        : 'You asked ${other.displayName} to teach you ${request.skill.name}';
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        ReadableWidth(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Align(
                alignment: Alignment.centerLeft,
                child: requestStatusChip(request),
              ),
              const SizedBox(height: AppSpacing.sm),
              Text(
                headline,
                key: const Key('requestDetail.headline'),
                style: text.titleLarge,
              ),
              const SizedBox(height: AppSpacing.md),
              ParticipantTile(
                participant: other,
                caption: request.iAmRecipient ? 'Wants to learn' : 'Teacher',
              ),
              const SizedBox(height: AppSpacing.sm),
              MessageButton(
                key: const Key('requestDetail.message'),
                participantId: other.userId,
              ),
              const SectionHeader('Proposed session'),
              InfoRow(
                icon: Icons.auto_awesome_outlined,
                label: 'Skill',
                value: '${request.skill.name} (${request.skill.category.name})',
              ),
              InfoRow(
                icon: Icons.event_rounded,
                label: 'When (your local time)',
                value: BookingFormat.range(
                  context,
                  request.proposedStartsAt,
                  request.proposedEndsAt,
                ),
              ),
              InfoRow(
                icon: Icons.timelapse_rounded,
                label: 'Duration',
                value: BookingFormat.duration(request.durationMinutes),
              ),
              if (request.creditCost > 0)
                InfoRow(
                  icon: Icons.toll_outlined,
                  label: request.status == LearningRequestStatus.pending
                      ? 'Price · reserved when the request is accepted'
                      : 'Price',
                  value: formatCredits(request.creditCost),
                ),
              InfoRow(
                icon: Icons.public_rounded,
                label: 'Planned in time zone',
                value: request.timezone,
              ),
              if (request.location != null)
                InfoRow(
                  icon: Icons.place_outlined,
                  label: 'Place',
                  value: request.location!,
                ),
              if (request.message != null)
                InfoRow(
                  icon: Icons.chat_bubble_outline_rounded,
                  label: 'Message',
                  value: request.message!,
                ),
              if (request.responseMessage != null)
                InfoRow(
                  icon: Icons.reply_rounded,
                  label: 'Reply from ${request.recipient.displayName}',
                  value: request.responseMessage!,
                ),
              if (request.isExpired) ...[
                const SizedBox(height: AppSpacing.md),
                const StatusBanner(
                  key: Key('requestDetail.expired'),
                  tone: BannerTone.info,
                  message: 'The proposed time has passed, so this request can no longer be accepted.',
                ),
              ],
              if (request.canCancel && !request.isExpired)
                NotEnoughCreditsWarning(amount: request.creditCost),
              const SizedBox(height: AppSpacing.lg),
              // Accept and book button
              // Only the teacher can see this, and only while the request is open
              if (request.canAccept)
                // The filled button
                FilledButton.icon(
                  key: const Key('requestDetail.accept'),
                  // On tap: run accept()
                  onPressed: () =>
                      RequestActionFlows.accept(context, ref, request),
                  // Icon and text
                  icon: const Icon(Icons.check_rounded),
                  label: const Text('Accept and book'),
                ),
              // Decline button on the request page
              // The second button: Decline
              if (request.canReject) ...[
                const SizedBox(height: AppSpacing.sm),
                OutlinedButton.icon(
                  key: const Key('requestDetail.reject'),
                  onPressed: () =>
                      RequestActionFlows.reject(context, ref, request),
                  icon: const Icon(Icons.close_rounded),
                  label: const Text('Decline'),
                ),
              ],
              // Cancel request button
              // Only if cancelling is allowed
              if (request.canCancel)
                OutlinedButton.icon(
                  key: const Key('requestDetail.cancel'),
                  // On tap: run cancel()
                  onPressed: () =>
                      RequestActionFlows.cancel(context, ref, request),
                  icon: const Icon(Icons.cancel_outlined),
                  label: const Text('Cancel request'),
                ),
              if (request.sessionId != null)
                FilledButton.tonalIcon(
                  key: const Key('requestDetail.viewSession'),
                  onPressed: () =>
                      context.push(Routes.session(request.sessionId!)),
                  icon: const Icon(Icons.event_available_rounded),
                  label: const Text('View the session'),
                ),
            ],
          ),
        ),
      ],
    );
  }
}
