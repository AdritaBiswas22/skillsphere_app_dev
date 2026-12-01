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
import '../data/auth_repository.dart';
import '../domain/auth_validators.dart';
import 'auth_error_text.dart';

/// Choose a new password with the emailed token (`POST /auth/reset-password`).
/// Reached from the email link `/reset-password?token=...` or by pasting the code.
/// A successful reset ends every session on the server, including this device's.
class ResetPasswordScreen extends ConsumerStatefulWidget {
  const ResetPasswordScreen({this.token, this.email, super.key});

  final String? token;

  /// Known when coming from "Forgot password"; enables the "no email name" check.
  final String? email;

  @override
  ConsumerState<ResetPasswordScreen> createState() =>
      _ResetPasswordScreenState();
}

class _ResetPasswordScreenState extends ConsumerState<ResetPasswordScreen> {
  final _formKey = GlobalKey<FormState>();
  late final _code = TextEditingController(text: widget.token);
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _submitting = false;
  String? _successMessage;
  ApiException? _error;

  @override
  void dispose() {
    _code.dispose();
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_submitting) return;
    if (!_formKey.currentState!.validate()) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final message = await ref
          .read(authRepositoryProvider)
          .resetPassword(
            token: AuthValidators.extractToken(_code.text)!,
            newPassword: _password.text,
            confirmPassword: _confirm.text,
          );
      TextInput.finishAutofillContext();
      // The server has ended every session; drop this device's local one too.
      if (ref.read(authControllerProvider) is Authenticated) {
        await ref.read(authControllerProvider.notifier).logout();
      }
      if (mounted) {
        setState(
          () => _successMessage = message.isNotEmpty
              ? message
              : 'Your password has been changed. Please sign in again.',
        );
      }
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_successMessage != null) {
      return AuthScaffold(
        child: ResultView(
          key: const Key('reset.success'),
          icon: Icons.lock_reset_rounded,
          title: 'Password changed',
          message: _successMessage!,
          actions: [
            FilledButton(
              key: const Key('reset.goToSignIn'),
              onPressed: () =>
                  context.go(Routes.signInWith(email: widget.email)),
              child: const Text('Sign in'),
            ),
          ],
        ),
      );
    }

    final tokenExpired = _error?.code == AuthErrorCodes.invalidOrExpiredToken;
    final fromLink = widget.token != null;
    return AuthScaffold(
      title: 'Reset password',
      child: AutofillGroup(
        child: Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              BrandHeader(
                title: 'Choose a new password',
                subtitle: fromLink
                    ? 'Pick a strong password you haven’t used before.'
                    : 'Paste the code from your reset email, then pick a new password.',
              ),
              const SizedBox(height: AppSpacing.xl),
              if (_error != null) ...[
                StatusBanner(
                  key: const Key('reset.error'),
                  message: authErrorText(_error!),
                  action: tokenExpired
                      ? TextButton(
                          key: const Key('reset.requestNewLink'),
                          onPressed: () => context.go(
                            Uri(
                              path: Routes.forgotPassword,
                              queryParameters: widget.email == null
                                  ? null
                                  : {'email': widget.email!},
                            ).toString(),
                          ),
                          child: const Text('Request a new link'),
                        )
                      : null,
                ),
                const SizedBox(height: AppSpacing.md),
              ],
              AppTextField(
                controller: _code,
                fieldKey: const Key('reset.code'),
                label: 'Reset code',
                icon: Icons.key_rounded,
                keyboardType: TextInputType.visiblePassword,
                autocorrect: false,
                validator: AuthValidators.code,
                enabled: !_submitting,
              ),
              const SizedBox(height: AppSpacing.md),
              PasswordField(
                controller: _password,
                fieldKey: const Key('reset.password'),
                label: 'New password',
                isNewPassword: true,
                helperText: AuthValidators.passwordHint,
                textInputAction: TextInputAction.next,
                validator: (value) =>
                    AuthValidators.newPassword(value, email: widget.email),
                enabled: !_submitting,
              ),
              const SizedBox(height: AppSpacing.md),
              PasswordField(
                controller: _confirm,
                fieldKey: const Key('reset.confirm'),
                label: 'Confirm new password',
                isNewPassword: true,
                validator: (value) =>
                    AuthValidators.confirmPassword(value, _password.text),
                onSubmitted: (_) => _submit(),
                enabled: !_submitting,
              ),
              const SizedBox(height: AppSpacing.lg),
              PrimaryButton(
                key: const Key('reset.submit'),
                label: 'Change password',
                loading: _submitting,
                onPressed: _submit,
              ),
              const SizedBox(height: AppSpacing.md),
              TextButton(
                onPressed: () => context.go(Routes.signIn),
                child: const Text('Back to sign in'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
