import 'dart:async';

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

/// Verifies a university email (`POST /auth/verify-email`).
///
/// Reached three ways:
///  - from an email link `/verify-email?token=...` → verifies automatically
///  - after registering `/verify-email?email=...` → explains where the email went
///  - from sign-in when the account isn't verified yet
/// The code from the email (or the whole pasted link) can always be entered by hand.
class VerifyEmailScreen extends ConsumerStatefulWidget {
  const VerifyEmailScreen({this.token, this.email, super.key});

  final String? token;
  final String? email;

  /// Matches the backend's AUTH_EMAIL_COOLDOWN_SECONDS default.
  static const resendCooldown = Duration(seconds: 60);

  @override
  ConsumerState<VerifyEmailScreen> createState() => _VerifyEmailScreenState();
}

class _VerifyEmailScreenState extends ConsumerState<VerifyEmailScreen> {
  final _formKey = GlobalKey<FormState>();
  final _resendFormKey = GlobalKey<FormState>();
  late final _code = TextEditingController(text: widget.token);
  late final _email = TextEditingController(text: widget.email);
  bool _verifying = false;
  bool _resending = false;
  String? _successMessage;
  ApiException? _error;
  String? _resendMessage;
  ApiException? _resendError;
  Timer? _cooldownTimer;

  @override
  void initState() {
    super.initState();
    // Opened from a link: verify straight away (exactly once).
    if (AuthValidators.extractToken(widget.token) != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _verify());
    }
  }

  @override
  void dispose() {
    _cooldownTimer?.cancel();
    _code.dispose();
    _email.dispose();
    super.dispose();
  }

  Future<void> _verify() async {
    if (_verifying) return;
    final token = AuthValidators.extractToken(_code.text);
    if (token == null) {
      _formKey.currentState?.validate();
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _verifying = true;
      _error = null;
    });
    try {
      final message = await ref.read(authRepositoryProvider).verifyEmail(token);
      if (mounted) {
        setState(
          () => _successMessage = message.isNotEmpty
              ? message
              : 'Your email address is verified. You can now sign in.',
        );
      }
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error);
    } finally {
      if (mounted) setState(() => _verifying = false);
    }
  }

  Future<void> _resend() async {
    if (_resending || _cooldownTimer != null) return;
    if (!(_resendFormKey.currentState?.validate() ?? false)) return;
    setState(() {
      _resending = true;
      _resendError = null;
      _resendMessage = null;
    });
    try {
      final message = await ref
          .read(authRepositoryProvider)
          .resendVerification(AuthValidators.normalizeEmail(_email.text));
      if (!mounted) return;
      setState(() => _resendMessage = message);
      _cooldownTimer = Timer(VerifyEmailScreen.resendCooldown, () {
        if (mounted) setState(() => _cooldownTimer = null);
      });
    } on ApiException catch (error) {
      if (mounted) setState(() => _resendError = error);
    } finally {
      if (mounted) setState(() => _resending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_successMessage != null) {
      return AuthScaffold(
        child: ResultView(
          key: const Key('verify.success'),
          icon: Icons.verified_rounded,
          title: 'Email verified',
          message: _successMessage!,
          actions: [
            FilledButton(
              key: const Key('verify.goToSignIn'),
              onPressed: () =>
                  context.go(Routes.signInWith(email: widget.email)),
              child: const Text('Sign in'),
            ),
          ],
        ),
      );
    }

    final email = widget.email;
    final linkExpired = _error?.code == AuthErrorCodes.invalidOrExpiredToken;
    return AuthScaffold(
      title: 'Verify email',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          BrandHeader(
            title: 'Check your inbox',
            subtitle: email != null
                ? 'If $email can be used, we sent it a verification link. Open it on this phone, or paste the code from the email below.'
                : 'Open the link in your SkillSphere verification email, or paste the code from it below.',
          ),
          const SizedBox(height: AppSpacing.xl),
          if (_error != null) ...[
            StatusBanner(
              key: const Key('verify.error'),
              message: linkExpired
                  ? '${authErrorText(_error!)} Request a new link below.'
                  : authErrorText(_error!),
            ),
            const SizedBox(height: AppSpacing.md),
          ],
          Form(
            key: _formKey,
            child: AppTextField(
              controller: _code,
              fieldKey: const Key('verify.code'),
              label: 'Verification code',
              icon: Icons.key_rounded,
              keyboardType: TextInputType.visiblePassword,
              autocorrect: false,
              textInputAction: TextInputAction.done,
              validator: AuthValidators.code,
              onSubmitted: (_) => _verify(),
              enabled: !_verifying,
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          PrimaryButton(
            key: const Key('verify.submit'),
            label: 'Verify email',
            loading: _verifying,
            onPressed: _verify,
          ),
          const SizedBox(height: AppSpacing.xl),
          const Divider(),
          const SizedBox(height: AppSpacing.md),
          Text(
            "Didn't get the email?",
            style: Theme.of(context).textTheme.titleMedium,
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            'Check your spam folder, or request a new link. Older links stop working when a new one is sent.',
            style: TextStyle(
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          Form(
            key: _resendFormKey,
            child: EmailField(
              controller: _email,
              fieldKey: const Key('verify.email'),
              validator: AuthValidators.email,
              textInputAction: TextInputAction.send,
              onSubmitted: (_) => _resend(),
              enabled: !_resending,
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          if (_resendMessage != null) ...[
            StatusBanner(
              key: const Key('verify.resent'),
              tone: BannerTone.success,
              message: _resendMessage!,
            ),
            const SizedBox(height: AppSpacing.sm),
          ],
          if (_resendError != null) ...[
            StatusBanner(
              key: const Key('verify.resendError'),
              message: authErrorText(_resendError!),
            ),
            const SizedBox(height: AppSpacing.sm),
          ],
          OutlinedButton(
            key: const Key('verify.resend'),
            onPressed: _resending || _cooldownTimer != null ? null : _resend,
            child: Text(
              _cooldownTimer != null
                  ? 'New link sent. You can resend in a minute'
                  : 'Send a new link',
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          TextButton(
            key: const Key('verify.backToSignIn'),
            onPressed: () => context.go(Routes.signInWith(email: email)),
            child: const Text('Back to sign in'),
          ),
        ],
      ),
    );
  }
}
