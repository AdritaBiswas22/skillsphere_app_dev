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
import '../application/auth_controller.dart';
import '../domain/auth_validators.dart';
import 'auth_error_text.dart';

/// Sign in with university email and password (`POST /auth/login`).
///
/// On success the auth state becomes Authenticated and the router moves to
/// home by itself; this screen never navigates after login, which avoids loops.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({this.initialEmail, super.key});

  final String? initialEmail;

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  late final _email = TextEditingController(text: widget.initialEmail);
  final _password = TextEditingController();
  bool _submitting = false;
  ApiException? _error;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_submitting) return; // ignore double taps
    if (!_formKey.currentState!.validate()) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await ref
          .read(authControllerProvider.notifier)
          .login(
            email: AuthValidators.normalizeEmail(_email.text),
            password: _password.text,
          );
      TextInput.finishAutofillContext(); // let password managers save it
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    final reason = auth is Unauthenticated ? auth.reason : null;
    // Read at tap time: typing doesn't rebuild this widget.
    String currentEmail() => AuthValidators.normalizeEmail(_email.text);

    return AuthScaffold(
      child: AutofillGroup(
        child: Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const BrandHeader(
                title: 'Welcome back',
                subtitle: 'Sign in with your university email to keep learning and teaching.',
              ),
              const SizedBox(height: AppSpacing.xl),
              if (_error == null &&
                  reason == UnauthenticatedReason.sessionExpired) ...[
                const StatusBanner(
                  key: Key('login.sessionExpired'),
                  tone: BannerTone.info,
                  message: 'Your session has ended. Please sign in again.',
                ),
                const SizedBox(height: AppSpacing.md),
              ],
              if (_error == null &&
                  reason == UnauthenticatedReason.offline) ...[
                StatusBanner(
                  key: const Key('login.offline'),
                  tone: BannerTone.info,
                  message:
                      "Couldn't reach SkillSphere to restore your session.",
                  action: TextButton(
                    onPressed: () => ref
                        .read(authControllerProvider.notifier)
                        .restoreSession(),
                    child: const Text('Try again'),
                  ),
                ),
                const SizedBox(height: AppSpacing.md),
              ],
              if (_error != null) ...[
                StatusBanner(
                  key: const Key('login.error'),
                  message: authErrorText(_error!),
                  action: _error!.code == AuthErrorCodes.emailNotVerified
                      ? TextButton(
                          key: const Key('login.verifyEmail'),
                          onPressed: () => context.push(
                            Routes.verifyEmailWith(email: currentEmail()),
                          ),
                          child: const Text('Verify email'),
                        )
                      : null,
                ),
                const SizedBox(height: AppSpacing.md),
              ],
              EmailField(
                controller: _email,
                fieldKey: const Key('login.email'),
                validator: AuthValidators.email,
                enabled: !_submitting,
              ),
              const SizedBox(height: AppSpacing.md),
              PasswordField(
                controller: _password,
                fieldKey: const Key('login.password'),
                validator: AuthValidators.loginPassword,
                onSubmitted: (_) => _submit(),
                enabled: !_submitting,
              ),
              Align(
                alignment: Alignment.centerRight,
                child: TextButton(
                  key: const Key('login.forgotPassword'),
                  onPressed: _submitting
                      ? null
                      : () {
                          final email = currentEmail();
                          context.push(
                            Uri(
                              path: Routes.forgotPassword,
                              queryParameters: email.isEmpty
                                  ? null
                                  : {'email': email},
                            ).toString(),
                          );
                        },
                  child: const Text('Forgot password?'),
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              PrimaryButton(
                key: const Key('login.submit'),
                label: 'Sign in',
                loading: _submitting,
                onPressed: _submit,
              ),
              const SizedBox(height: AppSpacing.lg),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  const Flexible(child: Text('New to SkillSphere?')),
                  TextButton(
                    key: const Key('login.register'),
                    onPressed: _submitting
                        ? null
                        : () => context.push(Routes.register),
                    child: const Text('Create an account'),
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
