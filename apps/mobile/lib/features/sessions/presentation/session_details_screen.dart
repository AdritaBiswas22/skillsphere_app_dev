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
import '../../profile/presentation/widgets/profile_widgets.dart';
import '../../learning_requests/application/booking_providers.dart';
import '../data/session_models.dart';
import 'widgets/booking_widgets.dart';

/// One booked session: who, what, when, status, and the allowed actions
/// (respond to / withdraw a reschedule proposal, propose a new time,
/// cancel, mark completed).
class SessionDetailsScreen extends ConsumerWidget {
  const SessionDetailsScreen({required this.sessionId, super.key});

  final String sessionId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionDetailProvider(sessionId));
    return Scaffold(
      appBar: AppBar(title: const Text('Session')),
      body: SafeArea(
        child: session.when(
          data: (value) => RefreshIndicator(
            onRefresh: () => refreshQuietly(
              ref.refresh(sessionDetailProvider(sessionId).future),
            ),
            child: _Details(session: value),
          ),
          error: (error, _) =>
              error is ApiException && error.type == ApiErrorType.notFound
              ? const Center(
                  child: Padding(
                    padding: EdgeInsets.all(AppSpacing.lg),
                    child: Text(
                      'This session doesn’t exist or isn’t yours.',
                      key: Key('sessionDetail.notFound'),
                    ),
                  ),
                )
              : ErrorRetryView(
                  message: friendlyErrorText(error),
                  onRetry: () =>
                      ref.invalidate(sessionDetailProvider(sessionId)),
                ),
          loading: () => const LoadingView(),
        ),
      ),
    );
  }
}

class _Details extends ConsumerStatefulWidget {
  const _Details({required this.session});

  final LearningSession session;

  @override
  ConsumerState<_Details> createState() => _DetailsState();
}

class _DetailsState extends ConsumerState<_Details> {
  bool _busy = false;

  LearningSession get s => widget.session;

  Future<void> _run(Future<void> Function() action, String success) async {
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await action();
      messenger.showSnackBar(SnackBar(content: Text(success)));
    } on ApiException catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyErrorText(error))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _acceptProposal() async {
    final p = s.proposal!;
    final ok = await confirmBookingAction(
      context,
      title: 'Move the session?',
      message:
          'The session will move to ${BookingFormat.range(context, p.startsAt, p.endsAt)} for both of you.',
      confirmLabel: 'Accept new time',
      confirmKey: const Key('acceptProposal.confirm'),
    );
    if (!ok || !mounted) return;
    await _run(
      () => ref.read(bookingActionsProvider).acceptReschedule(s.id),
      'Session moved to the new time.',
    );
  }

  Future<void> _cancel() async {
    final reason = await askOptionalReason(
      context,
      title: 'Cancel this session?',
      message:
          'This cancels the session for both you and ${s.other.displayName}. '
          'It will move to “Cancelled” for both of you.',
      confirmLabel: 'Cancel session',
      fieldKey: const Key('cancelSession.reason'),
      confirmKey: const Key('cancelSession.confirm'),
    );
    if (reason == null || !mounted) return;
    await _run(
      () =>
          ref.read(bookingActionsProvider).cancelSession(s.id, reason: reason),
      'Session cancelled.',
    );
  }

  Future<void> _complete() async {
    final ok = await confirmBookingAction(
      context,
      title: 'Mark as completed?',
      message: 'This records the session as completed for both of you.',
      confirmLabel: 'Mark completed',
      confirmKey: const Key('completeSession.confirm'),
    );
    if (!ok || !mounted) return;
    await _run(
      () => ref.read(bookingActionsProvider).completeSession(s.id),
      'Session marked as completed.',
    );
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final me = s.iAmTeacher ? s.teacher : s.learner;
    String who(String? userId) =>
        userId == me.userId ? 'you' : s.other.displayName;

    return ListView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        ReadableWidth(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Align(
                alignment: Alignment.centerLeft,
                child: sessionStatusChip(s),
              ),
              const SizedBox(height: AppSpacing.sm),
              Text(
                s.iAmTeacher
                    ? 'You’re teaching ${s.skill.name}'
                    : 'You’re learning ${s.skill.name}',
                key: const Key('sessionDetail.headline'),
                style: text.titleLarge,
              ),
              const SizedBox(height: AppSpacing.md),
              ParticipantTile(
                participant: s.other,
                caption: s.iAmTeacher ? 'Learner' : 'Teacher',
              ),
              const SizedBox(height: AppSpacing.sm),
              MessageButton(
                key: const Key('sessionDetail.message'),
                participantId: s.other.userId,
              ),
              const SectionHeader('Booking'),
              InfoRow(
                icon: Icons.event_rounded,
                label: 'When (your local time)',
                value: BookingFormat.range(context, s.startsAt, s.endsAt),
              ),
              InfoRow(
                icon: Icons.timelapse_rounded,
                label: 'Duration',
                value: BookingFormat.duration(s.durationMinutes),
              ),
              InfoRow(
                icon: Icons.public_rounded,
                label: 'Agreed in time zone',
                value: s.timezone,
              ),
              InfoRow(
                icon: Icons.auto_awesome_outlined,
                label: 'Skill',
                value: '${s.skill.name} (${s.skill.category.name})',
              ),
              if (s.location != null)
                InfoRow(
                  icon: Icons.place_outlined,
                  label: 'Place',
                  value: s.location!,
                ),
              if (s.status == SessionStatus.cancelled)
                InfoRow(
                  icon: Icons.cancel_outlined,
                  label: 'Cancelled by ${who(s.cancelledBy)}',
                  value: s.cancellationReason ?? 'No reason given',
                ),
              if (s.status == SessionStatus.completed && s.completedAt != null)
                InfoRow(
                  icon: Icons.check_circle_outline_rounded,
                  label: 'Marked completed by ${who(s.completedBy)}',
                  value: BookingFormat.date(context, s.completedAt!),
                ),
              if (s.proposal != null) ...[
                const SizedBox(height: AppSpacing.md),
                StatusBanner(
                  key: const Key('sessionDetail.proposal'),
                  tone: BannerTone.info,
                  message: s.proposal!.proposedByMe
                      ? 'You proposed a new time: '
                            '${BookingFormat.range(context, s.proposal!.startsAt, s.proposal!.endsAt)}. '
                            'Waiting for ${s.other.displayName} to confirm. The booking stays as it is until then.'
                      : '${s.other.displayName} proposed a new time: '
                            '${BookingFormat.range(context, s.proposal!.startsAt, s.proposal!.endsAt)}.',
                ),
              ],
              if (s.needsCompletion) ...[
                const SizedBox(height: AppSpacing.md),
                const StatusBanner(
                  key: Key('sessionDetail.needsCompletion'),
                  tone: BannerTone.info,
                  message: 'This session has ended. Mark it as completed so it appears in your history.',
                ),
              ],
              const SizedBox(height: AppSpacing.lg),
              if (s.canRespondToProposal) ...[
                FilledButton.icon(
                  key: const Key('sessionDetail.acceptProposal'),
                  onPressed: _busy ? null : _acceptProposal,
                  icon: const Icon(Icons.check_rounded),
                  label: const Text('Accept new time'),
                ),
                const SizedBox(height: AppSpacing.sm),
                OutlinedButton(
                  key: const Key('sessionDetail.declineProposal'),
                  onPressed: _busy
                      ? null
                      : () => _run(
                          () => ref
                              .read(bookingActionsProvider)
                              .declineReschedule(s.id),
                          'Kept the current time.',
                        ),
                  child: const Text('Keep the current time'),
                ),
                const SizedBox(height: AppSpacing.sm),
              ],
              if (s.canWithdrawProposal) ...[
                OutlinedButton(
                  key: const Key('sessionDetail.withdrawProposal'),
                  onPressed: _busy
                      ? null
                      : () => _run(
                          () => ref
                              .read(bookingActionsProvider)
                              .withdrawReschedule(s.id),
                          'Proposal withdrawn.',
                        ),
                  child: const Text('Withdraw my proposal'),
                ),
                const SizedBox(height: AppSpacing.sm),
              ],
              if (s.canComplete) ...[
                FilledButton.icon(
                  key: const Key('sessionDetail.complete'),
                  onPressed: _busy ? null : _complete,
                  icon: const Icon(Icons.task_alt_rounded),
                  label: const Text('Mark as completed'),
                ),
                const SizedBox(height: AppSpacing.sm),
              ],
              if (s.canProposeReschedule) ...[
                OutlinedButton.icon(
                  key: const Key('sessionDetail.reschedule'),
                  onPressed: _busy
                      ? null
                      : () => context.push(Routes.rescheduleSession(s.id)),
                  icon: const Icon(Icons.edit_calendar_rounded),
                  label: Text(
                    s.proposal == null
                        ? 'Propose a new time'
                        : 'Change my proposal',
                  ),
                ),
                const SizedBox(height: AppSpacing.sm),
              ],
              if (s.canCancel)
                TextButton.icon(
                  key: const Key('sessionDetail.cancel'),
                  style: TextButton.styleFrom(
                    foregroundColor: Theme.of(context).colorScheme.error,
                  ),
                  onPressed: _busy ? null : _cancel,
                  icon: const Icon(Icons.event_busy_rounded),
                  label: const Text('Cancel session'),
                ),
              const SizedBox(height: AppSpacing.md),
              Text(BookingFormat.localTimeNote, style: text.bodySmall),
            ],
          ),
        ),
      ],
    );
  }
}
