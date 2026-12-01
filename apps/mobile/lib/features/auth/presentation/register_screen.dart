import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../shared/widgets/auth_scaffold.dart';
import '../../../shared/widgets/feedback.dart';
import '../../../shared/widgets/form_fields.dart';
import '../data/auth_repository.dart';
import '../domain/auth_validators.dart';
import 'auth_error_text.dart';

/// Create a student account (`POST /auth/register`).
///
/// The server decides whether the email domain belongs to a participating
/// university (nothing is hard-coded in the app). Registration never signs the
/// user in: the email must be verified first. The server answers the same way
/// for new and already-registered emails, so the app does too.
class RegisterScreen extends ConsumerStatefulWidget {
  const RegisterScreen({super.key});

  @override
  ConsumerState<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends ConsumerState<RegisterScreen> {
  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _submitting = false;
  ApiException? _error;

  /// Server-side rejection of the email domain, shown on the email field
  /// until the email is edited.
  String? _emailServerError;
  String _rejectedEmail = '';

  @override
  void initState() {
    super.initState();
    _email.addListener(() {
      if (_emailServerError != null && _email.text != _rejectedEmail) {
        setState(() => _emailServerError = null);
      }
    });
  }

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_submitting) return; // ignore double taps
    setState(() => _emailServerError = null);
    if (!_formKey.currentState!.validate()) return;
    FocusScope.of(context).unfocus();
    final email = AuthValidators.normalizeEmail(_email.text);
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await ref
          .read(authRepositoryProvider)
          .register(
            fullName: AuthValidators.normalizeName(_name.text),
            email: email,
            password: _password.text,
            confirmPassword: _confirm.text,
          );
      TextInput.finishAutofillContext();
      if (mounted) context.go(Routes.verifyEmailWith(email: email));
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        if (error.code == AuthErrorCodes.domainNotAllowed) {
          _emailServerError = authErrorText(error);
          _rejectedEmail = _email.text;
        } else {
          _error = error;
        }
      });
      _formKey.currentState!.validate();
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AuthScaffold(
      title: 'Create account',
      child: AutofillGroup(
        child: Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const BrandHeader(
                title: 'Join SkillSphere',
                subtitle: 'Teach what you know, learn what you love, with students from your university and beyond.',
              ),
              const SizedBox(height: AppSpacing.xl),
              if (_error != null) ...[
                StatusBanner(
                  key: const Key('register.error'),
                  message: authErrorText(_error!),
                ),
                const SizedBox(height: AppSpacing.md),
              ],
              AppTextField(
                controller: _name,
                fieldKey: const Key('register.name'),
                label: 'Full name',
                icon: Icons.person_outline_rounded,
                keyboardType: TextInputType.name,
                textCapitalization: TextCapitalization.words,
                autofillHints: const [AutofillHints.name],
                autocorrect: false,
                validator: AuthValidators.fullName,
                enabled: !_submitting,
              ),
              const SizedBox(height: AppSpacing.md),
              EmailField(
                controller: _email,
                fieldKey: const Key('register.email'),
                validator: (value) =>
                    AuthValidators.email(value) ?? _emailServerError,
                enabled: !_submitting,
              ),
              const SizedBox(height: AppSpacing.md),
              PasswordField(
                controller: _password,
                fieldKey: const Key('register.password'),
                isNewPassword: true,
                helperText: AuthValidators.passwordHint,
                textInputAction: TextInputAction.next,
                validator: (value) =>
                    AuthValidators.newPassword(value, email: _email.text),
                enabled: !_submitting,
              ),
              const SizedBox(height: AppSpacing.md),
              PasswordField(
                controller: _confirm,
                fieldKey: const Key('register.confirm'),
                label: 'Confirm password',
                isNewPassword: true,
                validator: (value) =>
                    AuthValidators.confirmPassword(value, _password.text),
                onSubmitted: (_) => _submit(),
                enabled: !_submitting,
              ),
              const SizedBox(height: AppSpacing.lg),
              PrimaryButton(
                key: const Key('register.submit'),
                label: 'Create account',
                loading: _submitting,
                onPressed: _submit,
              ),
              const SizedBox(height: AppSpacing.md),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  const Flexible(child: Text('Already have an account?')),
                  TextButton(
                    key: const Key('register.signIn'),
                    onPressed: _submitting
                        ? null
                        : () => context.go(Routes.signIn),
                    child: const Text('Sign in'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
