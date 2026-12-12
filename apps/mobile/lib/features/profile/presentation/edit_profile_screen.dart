import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../shared/widgets/async_views.dart';
import '../../../shared/widgets/feedback.dart';
import '../../../shared/widgets/form_fields.dart';
import '../application/profile_providers.dart';
import '../data/profile_models.dart';
import '../domain/profile_validators.dart';
import 'widgets/avatar_editor.dart';

/// Field names in server messages -> labels on this screen.
const _fieldLabels = {
  'fullName': 'Full name',
  'displayName': 'Display name',
  'firstName': 'First name',
  'lastName': 'Last name',
  'headline': 'Headline',
  'bio': 'Bio',
  'fieldOfStudy': 'Field of study',
  'studyLevel': 'Study level',
  'yearOfStudy': 'Year of study',
  'timezone': 'Time zone',
  'languages': 'Languages',
  'each language': 'Each language',
};

/// Edit the signed-in student's profile. Only changed fields are sent.
class EditProfileScreen extends ConsumerWidget {
  const EditProfileScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(myProfileProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Edit profile')),
      body: SafeArea(
        child: profile.when(
          // A failed reload must not throw away what was typed.
          skipError: true,
          data: (value) => _EditProfileForm(profile: value),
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

class _EditProfileForm extends ConsumerStatefulWidget {
  const _EditProfileForm({required this.profile});

  final MyProfile profile;

  @override
  ConsumerState<_EditProfileForm> createState() => _EditProfileFormState();
}

class _EditProfileFormState extends ConsumerState<_EditProfileForm> {
  final _formKey = GlobalKey<FormState>();
  late final MyProfile _original = widget.profile;

  late final _fullName = TextEditingController(text: _original.fullName);
  late final _displayName = TextEditingController(text: _original.displayName);
  late final _firstName = TextEditingController(text: _original.firstName);
  late final _lastName = TextEditingController(text: _original.lastName);
  late final _headline = TextEditingController(text: _original.headline);
  late final _bio = TextEditingController(text: _original.bio);
  late final _fieldOfStudy = TextEditingController(
    text: _original.fieldOfStudy,
  );
  late final _timezone = TextEditingController(text: _original.timezone);
  late final _languages = TextEditingController(
    text: _original.languages.join(', '),
  );
  late StudyLevel? _studyLevel = _original.studyLevel;
  late int? _yearOfStudy = _original.yearOfStudy;
  late bool _discoverable = _original.isDiscoverable;

  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    for (final c in [
      _fullName,
      _displayName,
      _firstName,
      _lastName,
      _headline,
      _bio,
      _fieldOfStudy,
      _timezone,
      _languages,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  /// Only what differs from the loaded profile. Empty optional text -> null (clears it).
  Map<String, Object?> _changes() {
    final changes = <String, Object?>{};
    void put(String key, Object? value, Object? original) {
      if (value != original) changes[key] = value;
    }

    String? optional(String text) => text.isEmpty ? null : text;
    final single = ProfileValidators.singleLine;

    put('fullName', single(_fullName.text), _original.fullName);
    put('displayName', single(_displayName.text), _original.displayName);
    put('firstName', optional(single(_firstName.text)), _original.firstName);
    put('lastName', optional(single(_lastName.text)), _original.lastName);
    put('headline', optional(single(_headline.text)), _original.headline);
    put('bio', optional(_bio.text.trim()), _original.bio);
    put(
      'fieldOfStudy',
      optional(single(_fieldOfStudy.text)),
      _original.fieldOfStudy,
    );
    put('studyLevel', _studyLevel?.apiValue, _original.studyLevel?.apiValue);
    put('yearOfStudy', _yearOfStudy, _original.yearOfStudy);
    put('timezone', _timezone.text.trim(), _original.timezone);
    final languages = ProfileValidators.parseLanguages(_languages.text);
    if (!listEquals(languages, _original.languages)) {
      changes['languages'] = languages;
    }
    put('isDiscoverable', _discoverable, _original.isDiscoverable);
    return changes;
  }

  Future<void> _save() async {
    FocusScope.of(context).unfocus();
    setState(() => _error = null);
    if (!(_formKey.currentState?.validate() ?? false)) return;

    final changes = _changes();
    final messenger = ScaffoldMessenger.of(context);
    if (changes.isEmpty) {
      messenger.showSnackBar(
        const SnackBar(content: Text('No changes to save.')),
      );
      popOrGo(context, Routes.myProfile);
      return;
    }

    setState(() => _saving = true);
    try {
      await ref.read(profileActionsProvider).update(changes);
      if (!mounted) return;
      messenger.showSnackBar(const SnackBar(content: Text('Profile updated.')));
      popOrGo(context, Routes.myProfile);
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = friendlyErrorText(error, fieldLabels: _fieldLabels);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final enabled = !_saving;
    const gap = SizedBox(height: AppSpacing.md);
    return Form(
      key: _formKey,
      child: ListView(
        padding: const EdgeInsets.all(AppSpacing.lg),
        children: [
          ReadableWidth(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Center(child: AvatarEditor(profile: widget.profile)),
                const SizedBox(height: AppSpacing.lg),
                Text('Names', style: text.titleMedium),
                gap,
                AppTextField(
                  controller: _displayName,
                  fieldKey: const Key('editProfile.displayName'),
                  label: 'Display name',
                  helperText: 'The name other students see.',
                  icon: Icons.badge_outlined,
                  textCapitalization: TextCapitalization.words,
                  validator: ProfileValidators.displayName,
                  enabled: enabled,
                ),
                gap,
                AppTextField(
                  controller: _fullName,
                  fieldKey: const Key('editProfile.fullName'),
                  label: 'Full name',
                  helperText: 'Only you can see this.',
                  icon: Icons.person_outline_rounded,
                  textCapitalization: TextCapitalization.words,
                  autofillHints: const [AutofillHints.name],
                  validator: ProfileValidators.fullName,
                  enabled: enabled,
                ),
                gap,
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: AppTextField(
                        controller: _firstName,
                        fieldKey: const Key('editProfile.firstName'),
                        label: 'First name',
                        textCapitalization: TextCapitalization.words,
                        autofillHints: const [AutofillHints.givenName],
                        validator: ProfileValidators.optionalName,
                        enabled: enabled,
                      ),
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      child: AppTextField(
                        controller: _lastName,
                        fieldKey: const Key('editProfile.lastName'),
                        label: 'Last name',
                        textCapitalization: TextCapitalization.words,
                        autofillHints: const [AutofillHints.familyName],
                        validator: ProfileValidators.optionalName,
                        enabled: enabled,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpacing.lg),
                Text('About you', style: text.titleMedium),
                gap,
                AppTextField(
                  controller: _headline,
                  fieldKey: const Key('editProfile.headline'),
                  label: 'Headline',
                  hint: 'e.g. CS student who loves teaching Python',
                  icon: Icons.short_text_rounded,
                  maxLength: ProfileValidators.headlineMax,
                  textCapitalization: TextCapitalization.sentences,
                  validator: ProfileValidators.maxLength(
                    ProfileValidators.headlineMax,
                  ),
                  enabled: enabled,
                ),
                gap,
                AppTextField(
                  controller: _bio,
                  fieldKey: const Key('editProfile.bio'),
                  label: 'Bio',
                  hint:
                      'What you study, what you enjoy, how you like to learn…',
                  keyboardType: TextInputType.multiline,
                  textInputAction: TextInputAction.newline,
                  textCapitalization: TextCapitalization.sentences,
                  minLines: 3,
                  maxLines: 8,
                  maxLength: ProfileValidators.bioMax,
                  validator: ProfileValidators.maxLength(
                    ProfileValidators.bioMax,
                  ),
                  enabled: enabled,
                ),
                const SizedBox(height: AppSpacing.lg),
                Text('Studies', style: text.titleMedium),
                gap,
                AppTextField(
                  controller: _fieldOfStudy,
                  fieldKey: const Key('editProfile.fieldOfStudy'),
                  label: 'Field of study',
                  hint: 'e.g. Computer Science',
                  icon: Icons.menu_book_outlined,
                  textCapitalization: TextCapitalization.words,
                  validator: ProfileValidators.maxLength(
                    ProfileValidators.fieldOfStudyMax,
                  ),
                  enabled: enabled,
                ),
                gap,
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      flex: 3,
                      child: DropdownButtonFormField<StudyLevel?>(
                        key: const Key('editProfile.studyLevel'),
                        initialValue: _studyLevel,
                        isExpanded: true,
                        decoration: const InputDecoration(
                          labelText: 'Study level',
                        ),
                        items: [
                          const DropdownMenuItem(child: Text('Not set')),
                          for (final level in StudyLevel.values)
                            DropdownMenuItem(
                              value: level,
                              child: Text(level.label),
                            ),
                        ],
                        onChanged: enabled
                            ? (value) => setState(() => _studyLevel = value)
                            : null,
                      ),
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      flex: 2,
                      child: DropdownButtonFormField<int?>(
                        key: const Key('editProfile.yearOfStudy'),
                        initialValue: _yearOfStudy,
                        isExpanded: true,
                        decoration: const InputDecoration(labelText: 'Year'),
                        items: [
                          const DropdownMenuItem(child: Text('Not set')),
                          for (var year = 1; year <= 10; year++)
                            DropdownMenuItem(
                              value: year,
                              child: Text('Year $year'),
                            ),
                        ],
                        onChanged: enabled
                            ? (value) => setState(() => _yearOfStudy = value)
                            : null,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpacing.lg),
                Text('Languages and time zone', style: text.titleMedium),
                gap,
                AppTextField(
                  controller: _languages,
                  fieldKey: const Key('editProfile.languages'),
                  label: 'Languages',
                  hint: 'e.g. en, bn',
                  helperText: 'Language codes, separated by commas.',
                  icon: Icons.translate_rounded,
                  autocorrect: false,
                  validator: ProfileValidators.languages,
                  enabled: enabled,
                ),
                gap,
                AppTextField(
                  controller: _timezone,
                  fieldKey: const Key('editProfile.timezone'),
                  label: 'Time zone',
                  hint: 'e.g. Europe/London',
                  helperText: 'Helps schedule sessions across universities.',
                  icon: Icons.schedule_rounded,
                  autocorrect: false,
                  textInputAction: TextInputAction.done,
                  validator: ProfileValidators.timeZone,
                  enabled: enabled,
                ),
                const SizedBox(height: AppSpacing.lg),
                Text('Privacy', style: text.titleMedium),
                SwitchListTile(
                  key: const Key('editProfile.discoverable'),
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Show my profile to other students'),
                  subtitle: const Text(
                    'When off, other students cannot open your profile.',
                  ),
                  value: _discoverable,
                  onChanged: enabled
                      ? (value) => setState(() => _discoverable = value)
                      : null,
                ),
                if (_error != null) ...[
                  gap,
                  StatusBanner(
                    key: const Key('editProfile.error'),
                    message: _error!,
                  ),
                ],
                const SizedBox(height: AppSpacing.lg),
                PrimaryButton(
                  key: const Key('editProfile.save'),
                  label: 'Save changes',
                  loading: _saving,
                  onPressed: _save,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
