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

/// Request a password-reset email (`POST /auth/forgot-password`).
///
/// The server answers the same way whether or not the email has an account,
/// and so does this screen: it never says "no account found".
class ForgotPasswordScreen extends ConsumerStatefulWidget {
  const ForgotPasswordScreen({this.initialEmail, super.key});

  final String? initialEmail;

  @override
  ConsumerState<ForgotPasswordScreen> createState() =>
      _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends ConsumerState<ForgotPasswordScreen> {
  final _formKey = GlobalKey<FormState>();
  late final _email = TextEditingController(text: widget.initialEmail);
  bool _submitting = false;
  String? _sentMessage;
  String _sentTo = '';
  ApiException? _error;

  @override
  void dispose() {
    _email.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_submitting) return;
    if (!_formKey.currentState!.validate()) return;
    FocusScope.of(context).unfocus();
    final email = AuthValidators.normalizeEmail(_email.text);
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final message = await ref
          .read(authRepositoryProvider)
          .requestPasswordReset(email);
      if (mounted) {
        setState(() {
          _sentTo = email;
          _sentMessage = message.isNotEmpty ? message : 'If an account exists for this email, a password reset link has been sent.';
        });
      }
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_sentMessage != null) {
      return AuthScaffold(
        title: 'Reset password',
        child: ResultView(
          key: const Key('forgot.sent'),
          icon: Icons.mark_email_read_outlined,
          title: 'Check your email',
          message:
              '$_sentMessage\n\nThe link works once and expires after 30 minutes.',
          actions: [
            FilledButton(
              key: const Key('forgot.haveCode'),
              onPressed: () =>
                  context.push(Routes.resetPasswordWith(email: _sentTo)),
              child: const Text('I have a reset code'),
            ),
            TextButton(
              key: const Key('forgot.backToSignIn'),
              onPressed: () => context.go(Routes.signInWith(email: _sentTo)),
              child: const Text('Back to sign in'),
            ),
          ],
        ),
      );
    }

    return AuthScaffold(
      title: 'Reset password',
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const BrandHeader(
              title: 'Forgot your password?',
              subtitle: "Enter your university email and we'll send you a link to choose a new one.",
            ),
            const SizedBox(height: AppSpacing.xl),
            if (_error != null) ...[
              StatusBanner(
                key: const Key('forgot.error'),
                message: authErrorText(_error!),
              ),
              const SizedBox(height: AppSpacing.md),
            ],
            EmailField(
              controller: _email,
              fieldKey: const Key('forgot.email'),
              validator: AuthValidators.email,
              textInputAction: TextInputAction.send,
              onSubmitted: (_) => _submit(),
              enabled: !_submitting,
            ),
            const SizedBox(height: AppSpacing.lg),
            PrimaryButton(
              key: const Key('forgot.submit'),
              label: 'Send reset link',
              loading: _submitting,
              onPressed: _submit,
            ),
            const SizedBox(height: AppSpacing.md),
            TextButton(
              onPressed: () => context.push(
                Routes.resetPasswordWith(
                  email: AuthValidators.normalizeEmail(_email.text),
                ),
              ),
              child: const Text('I already have a reset code'),
            ),
          ],
        ),
      ),
    );
  }
}
