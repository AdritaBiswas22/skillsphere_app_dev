import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../../core/router/app_router.dart';
import '../../../../core/theme/app_theme.dart';
import '../../../../core/utils/date_time_format.dart';
import '../../../../shared/widgets/student_avatar.dart';
import '../../../learning_requests/data/learning_request_models.dart';
import '../../data/session_models.dart';

// ─────────────────────────── status chips ───────────────────────────

enum ChipTone { neutral, positive, warning, negative }

class BookingStatusChip extends StatelessWidget {
  const BookingStatusChip({required this.label, required this.tone, super.key});

  final String label;
  final ChipTone tone;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final (bg, fg) = switch (tone) {
      ChipTone.positive => (
        scheme.tertiaryContainer,
        scheme.onTertiaryContainer,
      ),
      ChipTone.warning => (
        scheme.secondaryContainer,
        scheme.onSecondaryContainer,
      ),
      ChipTone.negative => (scheme.errorContainer, scheme.onErrorContainer),
      ChipTone.neutral => (
        scheme.surfaceContainerHighest,
        scheme.onSurfaceVariant,
      ),
    };
    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.sm,
        vertical: 2,
      ),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(AppSpacing.sm),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelMedium?.copyWith(color: fg),
      ),
    );
  }
}

BookingStatusChip requestStatusChip(LearningRequest request) {
  if (request.status == LearningRequestStatus.pending && request.isExpired) {
    return const BookingStatusChip(
      label: 'Time passed',
      tone: ChipTone.negative,
    );
  }
  return BookingStatusChip(
    label: request.status.label,
    tone: switch (request.status) {
      LearningRequestStatus.pending => ChipTone.warning,
      LearningRequestStatus.accepted => ChipTone.positive,
      LearningRequestStatus.rejected => ChipTone.negative,
      LearningRequestStatus.cancelled => ChipTone.neutral,
    },
  );
}

BookingStatusChip sessionStatusChip(LearningSession session) {
  final waiting = session.waitingLabel;
  if (waiting != null) {
    return BookingStatusChip(
      label: waiting,
      tone: session.dispute == null ? ChipTone.warning : ChipTone.negative,
    );
  }
  if (session.needsCompletion) {
    return const BookingStatusChip(
      label: 'Ended – mark completed',
      tone: ChipTone.warning,
    );
  }
  if (session.proposal != null && session.status == SessionStatus.scheduled) {
    return const BookingStatusChip(
      label: 'New time proposed',
      tone: ChipTone.warning,
    );
  }
  return BookingStatusChip(
    label: session.status.label,
    tone: switch (session.status) {
      SessionStatus.scheduled => ChipTone.positive,
      SessionStatus.completed => ChipTone.neutral,
      SessionStatus.cancelled => ChipTone.negative,
    },
  );
}

// ─────────────────────────── participant ───────────────────────────

/// The other student; tapping opens their public profile.
class ParticipantTile extends StatelessWidget {
  const ParticipantTile({required this.participant, this.caption, super.key});

  final BookingParticipant participant;
  final String? caption;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final subtitle = [?caption, ?participant.university?.name].join(' · ');
    return Card(
      elevation: 0,
      color: scheme.surfaceContainerLow,
      margin: EdgeInsets.zero,
      child: ListTile(
        key: Key('participant.${participant.userId}'),
        leading: StudentAvatar(
          name: participant.displayName,
          imageUrl: participant.avatarUrl,
          radius: 20,
        ),
        title: Text(participant.displayName),
        subtitle: subtitle.isEmpty ? null : Text(subtitle),
        trailing: const Icon(Icons.chevron_right_rounded),
        onTap: () => context.push(Routes.student(participant.userId)),
      ),
    );
  }
}

// ─────────────────────────── scheduling fields ───────────────────────────

/// Allowed durations (the backend accepts 15-240 minutes in steps of 15).
final sessionDurations = [for (var m = 15; m <= 240; m += 15) m];

/// The client-side version of the backend rule (the server re-checks).
String? validateSessionStart(DateTime start, DateTime now) {
  if (start.isBefore(now.add(const Duration(minutes: 1)))) {
    return 'Choose a time in the future.';
  }
  if (start.isAfter(now.add(const Duration(days: 365)))) {
    return 'Sessions can be booked at most a year ahead.';
  }
  return null;
}

/// Date, start time and duration pickers. The parent keeps the values.
class SessionTimeFields extends StatelessWidget {
  const SessionTimeFields({
    required this.date,
    required this.time,
    required this.durationMinutes,
    required this.onDateChanged,
    required this.onTimeChanged,
    required this.onDurationChanged,
    required this.now,
    this.errorText,
    this.enabled = true,
    super.key,
  });

  final DateTime date;
  final TimeOfDay time;
  final int durationMinutes;
  final ValueChanged<DateTime> onDateChanged;
  final ValueChanged<TimeOfDay> onTimeChanged;
  final ValueChanged<int> onDurationChanged;
  final DateTime now;
  final String? errorText;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final localizations = MaterialLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              // Date button
              // The date button on the form
              child: OutlinedButton.icon(
                key: const Key('time.date'),
                onPressed: !enabled
                    ? null
                    // On tap: open the calendar of Flutter
                    : () async {
                        final today = DateUtils.dateOnly(now);
                        final picked = await showDatePicker(
                          context: context,
                          initialDate: date.isBefore(today) ? today : date,
                          // First possible day: today. Past days are grey
                          firstDate: today,
                          // Last possible day: one year from now
                          lastDate: today.add(const Duration(days: 365)),
                        );
                        // If the student tapped OK, give the new date back to the form
                        if (picked != null) onDateChanged(picked);
                      },
                icon: const Icon(Icons.event_rounded),
                // The button shows the chosen date
                label: Text(localizations.formatMediumDate(date)),
              ),
            ),
            const SizedBox(width: AppSpacing.sm),
            Expanded(
              // Time button
              // The time button on the form
              child: OutlinedButton.icon(
                key: const Key('time.start'),
                onPressed: !enabled
                    ? null
                    : () async {
                        // On tap: open the clock of Flutter
                        final picked = await showTimePicker(
                          context: context,
                          // The clock starts with the time that is chosen now
                          initialTime: time,
                        );
                        // If the student tapped OK, give the new time back to the form
                        if (picked != null) onTimeChanged(picked);
                      },
                icon: const Icon(Icons.schedule_rounded),
                label: Text(
                  localizations.formatTimeOfDay(
                    time,
                    alwaysUse24HourFormat: MediaQuery.alwaysUse24HourFormatOf(
                      context,
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: AppSpacing.md),
        // Duration list
        // A drop-down list
        DropdownButtonFormField<int>(
          key: const Key('time.duration'),
          // The value that is chosen now
          initialValue: durationMinutes,
          isExpanded: true,
          decoration: const InputDecoration(
            // The label above the field
            labelText: 'Duration',
            prefixIcon: Icon(Icons.timelapse_rounded),
          ),
          items: [
            // Make one line for every allowed duration
            for (final minutes in sessionDurations)
              DropdownMenuItem(
                value: minutes,
                // Show it in a readable way, for example “1 h 30 min”
                child: Text(BookingFormat.duration(minutes)),
              ),
          ],
          onChanged: enabled
              ? (v) => onDurationChanged(v ?? durationMinutes)
              : null,
        ),
        if (errorText != null) ...[
          const SizedBox(height: AppSpacing.sm),
          Text(
            errorText!,
            key: const Key('time.error'),
            style: TextStyle(color: scheme.error),
          ),
        ],
        const SizedBox(height: AppSpacing.xs),
        Text(
          BookingFormat.localTimeNote,
          style: Theme.of(context).textTheme.bodySmall
              ?.copyWith(color: scheme.onSurfaceVariant),
        ),
      ],
    );
  }
}

/// Combines a picked date and time into a local DateTime.
DateTime combineDateTime(DateTime date, TimeOfDay time) =>
    DateTime(date.year, date.month, date.day, time.hour, time.minute);

// ─────────────────────────── dialogs ───────────────────────────

/// Yes/no confirmation. Returns true if confirmed.
Future<bool> confirmBookingAction(
  BuildContext context, {
  required String title,
  required String message,
  required String confirmLabel,
  required Key confirmKey,
  bool destructive = false,
}) async {
  final scheme = Theme.of(context).colorScheme;
  // Confirm window: Back button and Confirm button
  // Show the window over the screen
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(title),
      content: Text(message),
      actions: [
        // Button Back: close the window with “no”
        TextButton(
          onPressed: () => Navigator.of(context).pop(false),
          child: const Text('Back'),
        ),
        // Filled button: close the window with “yes”
        FilledButton(
          key: confirmKey,
          style: destructive
              ? FilledButton.styleFrom(
                  backgroundColor: scheme.error,
                  foregroundColor: scheme.onError,
                )
              : null,
          onPressed: () => Navigator.of(context).pop(true),
          child: Text(confirmLabel),
        ),
      ],
    ),
  );
  // If the student taps outside the window, it means “no”
  return confirmed ?? false;
}

/// Confirmation with an optional short reason. Returns null if dismissed,
/// otherwise the (possibly empty) reason.
Future<String?> askOptionalReason(
  BuildContext context, {
  required String title,
  required String message,
  required String confirmLabel,
  required Key fieldKey,
  required Key confirmKey,
  String label = 'Reason (optional)',
  int maxLength = 300,
}) => showDialog<String>(
  context: context,
  builder: (context) => _ReasonDialog(
    title: title,
    message: message,
    confirmLabel: confirmLabel,
    fieldKey: fieldKey,
    confirmKey: confirmKey,
    label: label,
    maxLength: maxLength,
  ),
);

/// Owns its text controller, so it is disposed only after the dialog's
/// closing animation (disposing it right after `showDialog` returned crashed).
class _ReasonDialog extends StatefulWidget {
  const _ReasonDialog({
    required this.title,
    required this.message,
    required this.confirmLabel,
    required this.fieldKey,
    required this.confirmKey,
    required this.label,
    required this.maxLength,
  });

  final String title;
  final String message;
  final String confirmLabel;
  final Key fieldKey;
  final Key confirmKey;
  final String label;
  final int maxLength;

  @override
  State<_ReasonDialog> createState() => _ReasonDialogState();
}

class _ReasonDialogState extends State<_ReasonDialog> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return AlertDialog(
      title: Text(widget.title),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(widget.message),
            const SizedBox(height: AppSpacing.md),
            TextField(
              key: widget.fieldKey,
              controller: _controller,
              maxLength: widget.maxLength,
              minLines: 1,
              maxLines: 3,
              textCapitalization: TextCapitalization.sentences,
              decoration: InputDecoration(labelText: widget.label),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Back'),
        ),
        FilledButton(
          key: widget.confirmKey,
          style: FilledButton.styleFrom(
            backgroundColor: scheme.error,
            foregroundColor: scheme.onError,
          ),
          onPressed: () => Navigator.of(context).pop(_controller.text.trim()),
          child: Text(widget.confirmLabel),
        ),
      ],
    );
  }
}
