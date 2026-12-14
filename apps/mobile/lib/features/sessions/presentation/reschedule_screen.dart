import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/clock.dart';
import '../../../core/utils/date_time_format.dart';
import '../../../shared/widgets/async_views.dart';
import '../../../shared/widgets/feedback.dart';
import '../../credits/data/credit_models.dart';
import '../../credits/presentation/widgets/credit_widgets.dart';
import '../../learning_requests/application/booking_providers.dart';
import '../../learning_requests/data/learning_request_models.dart';
import '../../profile/presentation/widgets/profile_widgets.dart';
import '../data/session_models.dart';
import 'widgets/booking_widgets.dart';

/// Propose a new time. Nothing changes for the other participant until they
/// accept; the current booking stays valid meanwhile.
class RescheduleScreen extends ConsumerWidget {
  const RescheduleScreen({required this.sessionId, super.key});

  final String sessionId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionDetailProvider(sessionId));
    return Scaffold(
      appBar: AppBar(title: const Text('Propose a new time')),
      body: SafeArea(
        child: session.when(
          // A failed background refresh must not discard the chosen time.
          skipError: true,
          data: (value) => value.canProposeReschedule
              ? _RescheduleForm(session: value)
              : const Center(
                  child: Padding(
                    padding: EdgeInsets.all(AppSpacing.lg),
                    child: Text(
                      'This session can’t be rescheduled right now.',
                      key: Key('reschedule.unavailable'),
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

class _RescheduleForm extends ConsumerStatefulWidget {
  const _RescheduleForm({required this.session});

  final LearningSession session;

  @override
  ConsumerState<_RescheduleForm> createState() => _RescheduleFormState();
}

class _RescheduleFormState extends ConsumerState<_RescheduleForm> {
  late DateTime _date;
  late TimeOfDay _time;
  late int _duration;
  bool _sending = false;
  String? _timeError;
  String? _error;

  @override
  void initState() {
    super.initState();
    final current = (widget.session.proposal?.proposedByMe ?? false)
        ? widget.session.proposal!.startsAt.toLocal()
        : widget.session.startsAt.toLocal();
    _date = DateTime(current.year, current.month, current.day);
    _time = TimeOfDay.fromDateTime(current);
    _duration = widget.session.proposal?.proposedByMe ?? false
        ? widget.session.proposal!.durationMinutes
        : widget.session.durationMinutes;
  }

  Future<void> _submit() async {
    final now = ref.read(clockProvider)();
    // Send proposal button: check the new time
    // Put date and time together
    final start = combineDateTime(_date, _time);
    final end = start.add(Duration(minutes: _duration));
    // Is the time allowed?
    var problem = validateSessionStart(start, now);
    // Is it really a different time?
    if (problem == null &&
        start.isAtSameMomentAs(widget.session.startsAt) &&
        _duration == widget.session.durationMinutes) {
      problem = 'That is the current time of the session.';
    }
    setState(() {
      _timeError = problem;
      _error = null;
    });
    // Something is wrong: stop and show it
    if (problem != null) return;

    // Send proposal button: open the confirm window
    // The same confirm window again
    final ok = await confirmBookingAction(
      context,
      title: 'Propose this time?',
      message:
          // Say clearly: the old time stays until the other one accepts
          '${widget.session.other.displayName} will be asked to accept '
          '${BookingFormat.range(context, start, end)}. Until they do, the session stays at its current time.',
      confirmLabel: 'Send proposal',
      confirmKey: const Key('reschedule.confirm'),
    );
    // Back: stop here
    if (!ok || !mounted) return;

    setState(() => _sending = true);
    final messenger = ScaffoldMessenger.of(context);
    final timezone = await plannerTimezone(
      ref,
      fallback: widget.session.timezone,
    );
    try {
      // Send proposal button: send it
      // Send the new time to the server
      await ref
          .read(bookingActionsProvider)
          .proposeReschedule(
            widget.session.id,
            SessionTimeChoice(
              start: start,
              durationMinutes: _duration,
              timezone: timezone,
            ),
          );
      if (!mounted) return;
      // Show the small message
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            'Proposal sent. ${widget.session.other.displayName} has to confirm it.',
          ),
        ),
      );
      // Go back to the session page
      popOrGo(context, Routes.session(widget.session.id));
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _sending = false;
        _error = friendlyErrorText(
          error,
          fieldLabels: const {'startsAt': 'Start time'},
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
              Text('Current booking', style: text.titleSmall),
              const SizedBox(height: AppSpacing.xs),
              Text(
                '${s.skill.name} with ${s.other.displayName}\n'
                '${BookingFormat.range(context, s.startsAt, s.endsAt)}',
                key: const Key('reschedule.current'),
              ),
              const SizedBox(height: AppSpacing.lg),
              Text('New time', style: text.titleSmall),
              const SizedBox(height: AppSpacing.sm),
              SessionTimeFields(
                date: _date,
                time: _time,
                durationMinutes: _duration,
                now: ref.read(clockProvider)(),
                enabled: !_sending,
                errorText: _timeError,
                // Propose a new time: date, time and duration
                // The same date and time fields as in the request form
                onDateChanged: (d) => setState(() {
                  _date = d;
                  _timeError = null;
                }),
                onTimeChanged: (t) => setState(() {
                  _time = t;
                  _timeError = null;
                }),
                // A longer lesson changes the price below
                onDurationChanged: (m) => setState(() => _duration = m),
              ),
              if (s.creditCost > 0)
                CreditsGate(
                  builder: (context, credits) {
                    final price = credits.priceOf(_duration);
                    return Column(
                      children: [
                        const SizedBox(height: AppSpacing.md),
                        InfoRow(
                          icon: Icons.toll_outlined,
                          label:
                              'Price at the new time (now ${formatCredits(s.creditCost)})',
                          value: formatCredits(price),
                        ),
                        if (!s.iAmTeacher)
                          NotEnoughCreditsWarning(amount: price - s.creditCost),
                      ],
                    );
                  },
                ),
              if (_error != null) ...[
                const SizedBox(height: AppSpacing.md),
                StatusBanner(
                  key: const Key('reschedule.error'),
                  message: _error!,
                ),
              ],
              const SizedBox(height: AppSpacing.lg),
              // Send proposal button
              PrimaryButton(
                key: const Key('reschedule.submit'),
                label: 'Send proposal',
                loading: _sending,
                // On tap: run _submit()
                onPressed: _submit,
              ),
            ],
          ),
        ),
      ],
    );
  }
}
