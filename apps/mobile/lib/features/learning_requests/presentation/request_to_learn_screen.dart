import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/clock.dart';
import '../../../core/utils/date_time_format.dart';
import '../../../shared/widgets/async_views.dart';
import '../../../shared/widgets/feedback.dart';
import '../../../shared/widgets/form_fields.dart';
import '../../auth/application/auth_controller.dart';
import '../../credits/data/credit_models.dart';
import '../../credits/presentation/widgets/credit_widgets.dart';
import '../../profile/application/profile_providers.dart';
import '../../profile/data/profile_models.dart';
import '../../profile/presentation/widgets/profile_widgets.dart';
import '../../sessions/presentation/widgets/booking_widgets.dart';
import '../application/booking_providers.dart';
import '../data/learning_request_models.dart';

const _fieldLabels = {
  'startsAt': 'Start time',
  'durationMinutes': 'Duration',
  'timezone': 'Time zone',
  'location': 'Place',
  'message': 'Message',
};

/// "Request to learn": pick one of the student's teaching skills, propose a
/// time, add an optional place and message, confirm and send.
class RequestToLearnScreen extends ConsumerWidget {
  const RequestToLearnScreen({
    required this.userId,
    this.initialSkillId,
    super.key,
  });

  final String userId;
  final String? initialSkillId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Request form: load the teacher profile
    // Load the profile of the teacher
    final profile = ref.watch(publicProfileProvider(userId));
    return Scaffold(
      appBar: AppBar(title: const Text('Request to learn')),
      body: SafeArea(
        child: profile.when(
          data: (value) => ref.watch(currentUserIdProvider) == userId
              ? const _Message('You can’t send a learning request to yourself.')
              : value.skills.teaching.isEmpty
              ? const _Message(
                  'This student isn’t teaching any skills right now.',
                )
              // When it is loaded, show the form
              : _RequestForm(profile: value, initialSkillId: initialSkillId),
          error: (error, _) => ErrorRetryView(
            message: friendlyErrorText(error),
            onRetry: () => ref.invalidate(publicProfileProvider(userId)),
          ),
          loading: () => const LoadingView(),
        ),
      ),
    );
  }
}

class _Message extends StatelessWidget {
  const _Message(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(AppSpacing.lg),
      child: Text(
        text,
        key: const Key('request.unavailable'),
        textAlign: TextAlign.center,
      ),
    ),
  );
}

class _RequestForm extends ConsumerStatefulWidget {
  const _RequestForm({required this.profile, this.initialSkillId});

  final PublicProfile profile;
  final String? initialSkillId;

  @override
  ConsumerState<_RequestForm> createState() => _RequestFormState();
}

class _RequestFormState extends ConsumerState<_RequestForm> {
  late String? _skillId = _initialSkill();
  late DateTime _date;
  TimeOfDay _time = const TimeOfDay(hour: 18, minute: 0);
  int _duration = 60;
  final _location = TextEditingController();
  final _message = TextEditingController();
  bool _sending = false;
  String? _timeError;
  String? _skillError;
  String? _error;

  String? _initialSkill() {
    final teaching = widget.profile.skills.teaching;
    if (widget.initialSkillId != null &&
        teaching.any((l) => l.skill.id == widget.initialSkillId)) {
      return widget.initialSkillId;
    }
    return teaching.length == 1 ? teaching.single.skill.id : null;
  }

  @override
  void initState() {
    super.initState();
    final tomorrow = ref.read(clockProvider)().add(const Duration(days: 1));
    _date = DateTime(tomorrow.year, tomorrow.month, tomorrow.day);
  }

  @override
  void dispose() {
    _location.dispose();
    _message.dispose();
    super.dispose();
  }

  // Send request button: check the form
  Future<void> _send() async {
    // Close the keyboard
    FocusScope.of(context).unfocus();
    final now = ref.read(clockProvider)();
    // Put the date and the time together
    final start = combineDateTime(_date, _time);
    setState(() {
      _error = null;
      // No skill chosen? Show an error under the chips
      _skillError = _skillId == null
          ? 'Choose the skill you want to learn.'
          : null;
      // Is the time in the past? Show an error under the time
      _timeError = validateSessionStart(start, now);
    });
    // If something is wrong, stop here. Nothing is sent
    if (_skillError != null || _timeError != null) return;
    // Also stop if a text is too long
    if (_message.text.trim().length > 500 ||
        _location.text.trim().length > 200) {
      return;
    }

    // Send request button: open the confirm window
    // Find the chosen skill
    final skill = widget.profile.skills.teaching
        .firstWhere((l) => l.skill.id == _skillId)
        .skill;
    // Calculate the end time
    final end = start.add(Duration(minutes: _duration));
    // Open the confirm window and wait for the answer
    final confirmed = await confirmBookingAction(
      context,
      // The title and the text in the window
      title: 'Send request?',
      message:
          'Ask ${widget.profile.displayName} to teach you ${skill.name} on '
          '${BookingFormat.range(context, start, end)} (${BookingFormat.duration(_duration)}). '
          'The session is booked only if they accept.',
      confirmLabel: 'Send request',
      confirmKey: const Key('request.confirm'),
    );
    // If the student tapped Back, stop here
    if (!confirmed || !mounted) return;

    // Send request button: send it and open the request page
    // Show the loading circle
    setState(() => _sending = true);
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    // Take the time zone from my profile
    final timezone = await plannerTimezone(ref);
    try {
      // Send the request and wait for the answer
      final request = await ref
          .read(bookingActionsProvider)
          .sendRequest(
            // The teacher and the skill
            recipientId: widget.profile.userId,
            skillId: skill.id,
            // Start, duration and time zone
            time: SessionTimeChoice(
              start: start,
              durationMinutes: _duration,
              timezone: timezone,
            ),
            // Place and message are optional
            location: _location.text,
            message: _message.text,
          );
      // It worked: show the small message at the bottom
      messenger.showSnackBar(
        SnackBar(
          content: Text('Request sent to ${widget.profile.displayName}'),
        ),
      );
      // Open the request page. The form is replaced, so Back does not open it again
      router.pushReplacement(Routes.learningRequest(request.id));
    } on ApiException catch (error) {
      // It did not work: stay on the form and show the error
      if (!mounted) return;
      setState(() {
        _sending = false;
        _error = friendlyErrorText(error, fieldLabels: _fieldLabels);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final teaching = widget.profile.skills.teaching;
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        ReadableWidth(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Ask ${widget.profile.displayName} to teach you',
                key: const Key('request.title'),
                style: text.titleLarge,
              ),
              const SizedBox(height: AppSpacing.md),
              Text('Skill', style: text.titleSmall),
              const SizedBox(height: AppSpacing.sm),
              Wrap(
                spacing: AppSpacing.sm,
                runSpacing: AppSpacing.sm,
                children: [
                  // Skill buttons
                  // Make one chip for every skill that this student teaches
                  for (final listing in teaching)
                    ChoiceChip(
                      key: Key('request.skill.${listing.skill.id}'),
                      // The text on the chip: skill and level
                      label: Text(
                        '${listing.skill.name} · ${listing.level.label}',
                      ),
                      // Is this chip the chosen one?
                      selected: _skillId == listing.skill.id,
                      // While sending, the chip is off
                      onSelected: _sending
                          ? null
                          // On tap: remember this skill and remove the old error text
                          : (_) => setState(() {
                              _skillId = listing.skill.id;
                              _skillError = null;
                            }),
                    ),
                ],
              ),
              if (_skillError != null) ...[
                const SizedBox(height: AppSpacing.xs),
                Text(
                  _skillError!,
                  key: const Key('request.skillError'),
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ],
              const SizedBox(height: AppSpacing.lg),
              Text('When', style: text.titleSmall),
              const SizedBox(height: AppSpacing.sm),
              SessionTimeFields(
                date: _date,
                time: _time,
                durationMinutes: _duration,
                now: ref.read(clockProvider)(),
                enabled: !_sending,
                errorText: _timeError,
                // Date button, Time button and Duration list: save the choice
                // New date: save it and draw the form again
                onDateChanged: (d) => setState(() {
                  _date = d;
                  _timeError = null;
                }),
                // New time: the same
                onTimeChanged: (t) => setState(() {
                  _time = t;
                  _timeError = null;
                }),
                // New duration: the same
                onDurationChanged: (m) => setState(() => _duration = m),
              ),
              _Price(
                minutes: _duration,
                teacherName: widget.profile.displayName,
              ),
              const SizedBox(height: AppSpacing.lg),
              AppTextField(
                controller: _location,
                fieldKey: const Key('request.location'),
                label: 'Place (optional)',
                hint: 'e.g. Online (Zoom) or Library, room 2',
                icon: Icons.place_outlined,
                maxLength: 200,
                enabled: !_sending,
              ),
              const SizedBox(height: AppSpacing.md),
              AppTextField(
                controller: _message,
                fieldKey: const Key('request.message'),
                label: 'Message (optional)',
                hint: 'Introduce yourself and say what you’d like to learn.',
                keyboardType: TextInputType.multiline,
                textInputAction: TextInputAction.newline,
                textCapitalization: TextCapitalization.sentences,
                minLines: 3,
                maxLines: 6,
                maxLength: 500,
                enabled: !_sending,
              ),
              if (_error != null) ...[
                const SizedBox(height: AppSpacing.md),
                StatusBanner(key: const Key('request.error'), message: _error!),
              ],
              const SizedBox(height: AppSpacing.lg),
              // Send request button
              // The button at the end of the form
              PrimaryButton(
                key: const Key('request.send'),
                label: 'Send request',
                // While sending, it shows a small loading circle
                loading: _sending,
                // On tap: run the function _send()
                onPressed: _send,
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// What the session will cost, once credits are launched.
class _Price extends StatelessWidget {
  const _Price({required this.minutes, required this.teacherName});

  final int minutes;
  final String teacherName;

  @override
  Widget build(BuildContext context) => CreditsGate(
    builder: (context, credits) {
      final price = credits.priceOf(minutes);
      return Padding(
        padding: const EdgeInsets.only(top: AppSpacing.lg),
        child: Column(
          key: const Key('request.price'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InfoRow(
              icon: Icons.toll_outlined,
              label: 'Price (${formatCredits(credits.pricePerHour)} per hour)',
              value: formatCredits(price),
            ),
            Text(
              'You have ${formatCredits(credits.available)} available. '
              'Sending the request is free: the price is reserved only when '
              '$teacherName accepts.',
            ),
            NotEnoughCreditsWarning(amount: price),
          ],
        ),
      );
    },
  );
}
