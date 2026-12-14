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
import '../../learning_requests/application/booking_providers.dart';
import '../../video/presentation/join_video_button.dart';
import '../data/session_models.dart';
import 'widgets/booking_widgets.dart';

/// One booked session: who, what, when, status, and the allowed actions
/// (join the video class, respond to / withdraw a reschedule proposal,
/// propose a new time, cancel, mark completed).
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

  /// What accepting the proposed time does to the price.
  String get _priceChange {
    final price = s.proposal!.creditCost;
    return price == s.creditCost
        ? ''
        : ' The price changes from ${formatCredits(s.creditCost)} to ${formatCredits(price)}.';
  }

  Future<void> _run<T>(
    Future<T> Function() action,
    String Function(T result) success,
  ) async {
    // All session buttons: run the action and show a message
    // Switch all buttons off
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      // Run the action and wait
      final text = success(await action());
      // Show the result at the bottom
      messenger.showSnackBar(SnackBar(content: Text(text)));
    } on ApiException catch (error) {
      // Or show the error
      messenger.showSnackBar(SnackBar(content: Text(friendlyErrorText(error))));
    } finally {
      // Switch the buttons on again
      if (mounted) setState(() => _busy = false);
    }
  }

  // Accept new time button: what it does
  Future<void> _acceptProposal() async {
    // The proposed time
    final p = s.proposal!;
    // The confirm window with the new time
    final ok = await confirmBookingAction(
      context,
      title: 'Move the session?',
      message:
          'The session will move to ${BookingFormat.range(context, p.startsAt, p.endsAt)} for both of you.$_priceChange',
      confirmLabel: 'Accept new time',
      confirmKey: const Key('acceptProposal.confirm'),
    );
    // Back: stop here
    if (!ok || !mounted) return;
    await _run(
      // Send “accept”
      () => ref.read(bookingActionsProvider).acceptReschedule(s.id),
      // The small message after it
      (_) => 'Session moved to the new time.',
    );
  }

  /// E.g. "Back to you: 0.5 credits" and "To Leo K.: 0.5 credits".
  String _creditsText(CreditSplit split) {
    final (learner, teacher) = s.iAmTeacher
        ? (s.learner.displayName, 'you')
        : ('you', s.teacher.displayName);
    return [
      if (split.toLearner > 0)
        'Back to $learner: ${formatCredits(split.toLearner)}',
      if (split.toTeacher > 0) 'To $teacher: ${formatCredits(split.toTeacher)}',
    ].join('\n');
  }

  Future<void> _cancel() async {
    var credits = '';
    if (s.creditCost > 0) {
      // The refund may have changed while this screen was open.
      setState(() => _busy = true);
      try {
        // Cancel session button: show the refund
        // Load the session again, because the refund may have changed
        final now = await ref.refresh(sessionDetailProvider(s.id).future);
        if (!now.canCancel) return;
        // Who would get the credits now?
        final split = now.ifCancelledNow;
        if (split != null) {
          credits =
              // Write the exact amounts in the window
              '\n\nPrice: ${formatCredits(now.creditCost)}. If you cancel now:\n'
              '${_creditsText(split)}'
              // Less than 24 hours: explain the half
              '${split.toTeacher > 0 ? '\n(Half, because it starts within 24 hours.)' : ''}';
        }
      } on ApiException {
        return; // The screen shows the error.
      } finally {
        if (mounted) setState(() => _busy = false);
      }
      if (!mounted) return;
    }
    // Cancel session button: open the window for the reason
    // The window with a text field
    final reason = await askOptionalReason(
      context,
      title: 'Cancel this session?',
      message:
          'This cancels the session for both you and ${s.other.displayName}, '
          'and moves it to “Cancelled”.$credits',
      confirmLabel: 'Cancel session',
      fieldKey: const Key('cancelSession.reason'),
      confirmKey: const Key('cancelSession.confirm'),
    );
    // Back: stop here
    if (reason == null || !mounted) return;
    // Cancel session button: send it
    await _run(
      () =>
          // Send “cancel” with the reason
          ref.read(bookingActionsProvider).cancelSession(s.id, reason: reason),
      // The small message
      (_) => 'Session cancelled.',
    );
  }

  Future<void> _complete() async {
    // Confirm session button: open the confirm window
    // Open the confirm window
    final ok = await confirmBookingAction(
      context,
      title: _bothConfirm
          // The question
          ? 'Did the session take place?'
          : 'Mark as completed?',
      message: _bothConfirm
          // Explain what happens, also with the credits
          ? 'The session is completed when both of you confirm it.'
                '${s.creditCost > 0 ? ' The teacher then gets the credits.' : ''}'
          : 'This records the session as completed for both of you.',
      confirmLabel: 'Mark completed',
      confirmKey: const Key('completeSession.confirm'),
    );
    // Back: stop here
    if (!ok || !mounted) return;
    // Confirm session button: send it
    await _run(
      // Send “complete” to the server
      () => ref.read(bookingActionsProvider).completeSession(s.id),
      // Both confirmed? Then the session is completed
      (session) => session.status == SessionStatus.completed
          ? 'Session marked as completed.'
          // Else tell who still has to confirm
          : 'Confirmed. Now ${s.other.displayName} has to confirm it too.',
    );
  }

  Future<void> _reportProblem() async {
    // Report a problem button: open the window
    // The window with a text field
    final reason = await askOptionalReason(
      context,
      title: 'Report a problem?',
      message:
          // Explain what happens now
          'An administrator will review it and decide what happens to the '
          'session${s.creditCost > 0 ? ' and its credits' : ''}. Until then, the session can’t be completed, '
          'also not automatically${s.creditCost > 0 ? ', and its credits stay held' : ''}. '
          'You can’t undo this.\n\n'
          // The other student does not see the reason
          '${s.other.displayName} will see that you reported a problem, but not your reason.',
      confirmLabel: 'Report problem',
      fieldKey: const Key('dispute.reason'),
      confirmKey: const Key('dispute.confirm'),
      label: 'What went wrong? (optional)',
      // At most 500 characters
      maxLength: 500,
    );
    // Back: stop here
    if (reason == null || !mounted) return;
    // Report a problem button: send it
    await _run(
      () =>
          // Send the report
          ref.read(bookingActionsProvider).reportProblem(s.id, reason: reason),
      // The small message
      (_) => 'Problem reported.',
    );
  }

  /// Since the launch of credits both participants confirm a session. The
  /// server then also lets them report a problem.
  bool get _bothConfirm => s.canReportProblem;

  /// The SkillSphere team's decision, shown once the session has ended
  /// (completed or cancelled) because of it.
  DisputeDecision? get _decision =>
      s.status == SessionStatus.scheduled ? null : s.dispute?.decision;

  /// A problem was reported and the session has ended, but no readable
  /// decision arrived: say so instead of guessing.
  bool get _decisionMissing =>
      s.dispute != null &&
      s.status != SessionStatus.scheduled &&
      _decision == null;

  /// The decision in plain words. For a free session no credits move, so it
  /// says whether the session took place.
  String _outcomeText(DisputeOutcome outcome) {
    final free = s.creditCost <= 0;
    return switch (outcome) {
      DisputeOutcome.learnerRefunded =>
        free ? 'The session didn’t take place' : 'Full refund to the learner',
      DisputeOutcome.split => 'Credits split half and half',
      DisputeOutcome.teacherPaid =>
        free ? 'The session took place' : 'Full payment to the teacher',
    };
  }

  /// Both amounts exactly as the server sent them, including 0.
  String get _decisionCredits {
    final split = s.settlement;
    if (s.creditCost <= 0) return 'No credits moved: this session was free.';
    if (split == null) {
      return 'The credit details aren’t available right now. Pull down to refresh.';
    }
    final (learner, teacher) = s.iAmTeacher
        ? (s.learner.displayName, 'you')
        : ('you', s.teacher.displayName);
    return 'Back to $learner: ${formatCredits(split.toLearner)}\n'
        'To $teacher: ${formatCredits(split.toTeacher)}';
  }

  /// What happens next with a session that has started, or null.
  String? get _nextStep {
    final other = s.other.displayName;
    final held = s.creditCost > 0 ? ' Its credits stay held until then.' : '';
    final dispute = s.dispute;
    if (dispute != null) {
      final reason = dispute.reason;
      return '${dispute.reportedByMe ? 'You' : other} reported a problem with this session. '
          'An administrator from the SkillSphere team will review it and decide.$held'
          '${reason == null ? '' : '\n\nYour reason (not visible to $other): $reason'}';
    }
    const automatic =
        'Otherwise it’s completed automatically 24 hours after its end.';
    if (s.confirmedByMe) {
      return 'You confirmed this session. Waiting for $other to confirm it too. $automatic';
    }
    if (s.needsCompletion) {
      if (!_bothConfirm) {
        return 'This session has ended. Mark it as completed so it appears in your history.';
      }
      return s.confirmedByOther
          ? '$other confirmed this session. Please confirm it too. $automatic'
          : 'This session has ended. It’s completed when both of you confirm it. $automatic';
    }
    return _bothConfirm
        ? 'This session has started, so it can’t be cancelled. Confirm it after its end, or report a problem.'
        : null;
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
              if (s.creditCost > 0 && s.status == SessionStatus.scheduled)
                InfoRow(
                  icon: Icons.toll_outlined,
                  label: 'Price · held until the session is completed',
                  value: formatCredits(s.creditCost),
                ),
              if (s.settlement != null && _decision == null)
                InfoRow(
                  icon: Icons.toll_outlined,
                  label:
                      'Credits · the price was ${formatCredits(s.creditCost)}',
                  value: _creditsText(s.settlement!),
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
              // Cancelled text on the session page
              // Show this line only for a cancelled session
              if (s.status == SessionStatus.cancelled && s.dispute == null)
                InfoRow(
                  icon: Icons.cancel_outlined,
                  // Who cancelled: “you” or the name
                  label: 'Cancelled by ${who(s.cancelledBy)}',
                  // The reason, or “No reason given”
                  value: s.cancellationReason ?? 'No reason given',
                ),
              // Completed text on the session page
              // Only for a completed session without a problem
              if (s.status == SessionStatus.completed &&
                  s.completedAt != null &&
                  s.dispute == null)
                InfoRow(
                  icon: Icons.check_circle_outline_rounded,
                  // Nobody confirmed? Then it was completed automatically
                  label: s.completedBy == null
                      ? 'Automatically completed'
                      : s.confirmedByMe && s.confirmedByOther
                      // The text when both confirmed
                      ? 'Completed · confirmed by both of you'
                      : 'Marked completed by ${who(s.completedBy)}',
                  value: BookingFormat.date(context, s.completedAt!),
                ),
              // Decision on the session page
              // Only if there is a decision
              if (_decision case final decision?) ...[
                const SectionHeader('Decision on the reported problem'),
                InfoRow(
                  key: const Key('sessionDetail.decision.outcome'),
                  icon: Icons.gavel_rounded,
                  label:
                      'Decided by the SkillSphere team · '
                      '${BookingFormat.date(context, decision.decidedAt)}, '
                      '${BookingFormat.time(context, decision.decidedAt)}',
                  // The outcome in simple words
                  value: _outcomeText(decision.outcome),
                ),
                // Decision on the session page: the note and the credits
                // The note of the admin, if there is one
                if (decision.note.isNotEmpty)
                  InfoRow(
                    key: const Key('sessionDetail.decision.note'),
                    icon: Icons.chat_bubble_outline_rounded,
                    label: 'Note from the SkillSphere team',
                    value: decision.note,
                  ),
                // Who got the credits
                InfoRow(
                  key: const Key('sessionDetail.decision.credits'),
                  icon: Icons.toll_outlined,
                  label: s.creditCost > 0
                      ? 'Credits · the price was ${formatCredits(s.creditCost)}'
                      : 'Credits',
                  // The exact amounts of the server
                  value: _decisionCredits,
                ),
              ],
              if (_decisionMissing) ...[
                const SizedBox(height: AppSpacing.md),
                const StatusBanner(
                  key: Key('sessionDetail.decisionMissing'),
                  tone: BannerTone.info,
                  message:
                      'A problem was reported for this session. The SkillSphere '
                      'team’s decision can’t be shown right now. Pull down to refresh.',
                ),
              ],
              if (s.proposal != null) ...[
                const SizedBox(height: AppSpacing.md),
                StatusBanner(
                  key: const Key('sessionDetail.proposal'),
                  tone: BannerTone.info,
                  message: s.proposal!.proposedByMe
                      ? 'You proposed a new time: '
                            '${BookingFormat.range(context, s.proposal!.startsAt, s.proposal!.endsAt)}. '
                            'Waiting for ${s.other.displayName} to confirm. The booking stays as it is until then.$_priceChange'
                      : '${s.other.displayName} proposed a new time: '
                            '${BookingFormat.range(context, s.proposal!.startsAt, s.proposal!.endsAt)}.$_priceChange',
                ),
                if (!s.iAmTeacher)
                  NotEnoughCreditsWarning(
                    amount: s.proposal!.creditCost - s.creditCost,
                  ),
              ],
              // Next step box on the session page
              // Is there a next step to explain?
              if (s.status == SessionStatus.scheduled && _nextStep != null) ...[
                const SizedBox(height: AppSpacing.md),
                StatusBanner(
                  key: const Key('sessionDetail.nextStep'),
                  // Red for a problem, else blue
                  tone: s.dispute == null ? BannerTone.info : BannerTone.error,
                  // The text of the box
                  message: _nextStep!,
                ),
              ],
              const SizedBox(height: AppSpacing.lg),
              JoinVideoClassButton(session: s),
              // Accept new time button
              // Only for the student who did not propose it
              if (s.canRespondToProposal) ...[
                FilledButton.icon(
                  key: const Key('sessionDetail.acceptProposal'),
                  // On tap: run _acceptProposal()
                  onPressed: _busy ? null : _acceptProposal,
                  icon: const Icon(Icons.check_rounded),
                  label: const Text('Accept new time'),
                ),
                const SizedBox(height: AppSpacing.sm),
                // Keep the current time button
                OutlinedButton(
                  key: const Key('sessionDetail.declineProposal'),
                  onPressed: _busy
                      ? null
                      // No extra question here, because nothing changes
                      : () => _run(
                          () => ref
                              .read(bookingActionsProvider)
                              // Send “decline”. The old time stays
                              .declineReschedule(s.id),
                          (_) => 'Kept the current time.',
                        ),
                  child: const Text('Keep the current time'),
                ),
                const SizedBox(height: AppSpacing.sm),
              ],
              // Withdraw my proposal button
              // Only if this is my own proposal
              if (s.canWithdrawProposal) ...[
                OutlinedButton(
                  key: const Key('sessionDetail.withdrawProposal'),
                  onPressed: _busy
                      ? null
                      : () => _run(
                          () => ref
                              .read(bookingActionsProvider)
                              // On tap: take the proposal back
                              .withdrawReschedule(s.id),
                          (_) => 'Proposal withdrawn.',
                        ),
                  child: const Text('Withdraw my proposal'),
                ),
                const SizedBox(height: AppSpacing.sm),
              ],
              // Confirm session button
              // Only after the end, and only if I did not confirm yet
              if (s.canComplete) ...[
                FilledButton.icon(
                  key: const Key('sessionDetail.complete'),
                  // On tap: run _complete(). While it runs, the button is off
                  onPressed: _busy ? null : _complete,
                  icon: const Icon(Icons.task_alt_rounded),
                  // The text on the button
                  label: Text(
                    _bothConfirm ? 'Confirm session' : 'Mark as completed',
                  ),
                ),
                const SizedBox(height: AppSpacing.sm),
              ],
              // Report a problem button
              // Only after the start, and only once
              if (s.canReportProblem)
                TextButton.icon(
                  key: const Key('sessionDetail.reportProblem'),
                  style: TextButton.styleFrom(
                    // Red text, because this is a serious action
                    foregroundColor: Theme.of(context).colorScheme.error,
                  ),
                  // On tap: run _reportProblem()
                  onPressed: _busy ? null : _reportProblem,
                  icon: const Icon(Icons.report_problem_outlined),
                  label: const Text('Report a problem'),
                ),
              // Review button
              // Only after a completed session, and only once
              if (s.canReview)
                FilledButton.icon(
                  key: const Key('sessionDetail.review'),
                  // On tap: open the review screen
                  onPressed: () => context.push(Routes.writeReview(s.id)),
                  icon: const Icon(Icons.star_outline_rounded),
                  // The name of the other student is in the text
                  label: Text('Review ${s.other.displayName}'),
                ),
              // Propose a new time button
              // Only before the start
              if (s.canProposeReschedule) ...[
                OutlinedButton.icon(
                  key: const Key('sessionDetail.reschedule'),
                  onPressed: _busy
                      ? null
                      // On tap: open the screen with the new time
                      : () => context.push(Routes.rescheduleSession(s.id)),
                  icon: const Icon(Icons.edit_calendar_rounded),
                  label: Text(
                    s.proposal == null
                        // The text changes if I already proposed a time
                        ? 'Propose a new time'
                        : 'Change my proposal',
                  ),
                ),
                const SizedBox(height: AppSpacing.sm),
              ],
              // Cancel session button
              // Only if cancelling is still allowed
              if (s.canCancel)
                TextButton.icon(
                  key: const Key('sessionDetail.cancel'),
                  style: TextButton.styleFrom(
                    foregroundColor: Theme.of(context).colorScheme.error,
                  ),
                  // On tap: run _cancel()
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
