import '../../../core/errors/api_exception.dart';

/// Backend error codes the auth screens react to (apps/backend/.../auth.types.ts).
abstract final class AuthErrorCodes {
  static const invalidCredentials = 'INVALID_CREDENTIALS';
  static const emailNotVerified = 'EMAIL_NOT_VERIFIED';
  static const accountSuspended = 'ACCOUNT_SUSPENDED';
  static const accountDeactivated = 'ACCOUNT_DEACTIVATED';
  static const domainNotAllowed = 'UNIVERSITY_DOMAIN_NOT_ALLOWED';
  static const invalidOrExpiredToken = 'INVALID_OR_EXPIRED_TOKEN';
  static const weakPassword = 'WEAK_PASSWORD';
  static const rateLimited = 'RATE_LIMITED';
}

/// A friendly, safe message for an auth API error.
String authErrorText(ApiException error) {
  switch (error.code) {
    case AuthErrorCodes.invalidCredentials:
      return 'Incorrect email or password.';
    case AuthErrorCodes.emailNotVerified:
      return 'Please verify your university email before signing in.';
    case AuthErrorCodes.accountSuspended:
      return 'This account has been suspended. Please contact SkillSphere support.';
    case AuthErrorCodes.accountDeactivated:
      return 'This account has been deactivated.';
    case AuthErrorCodes.domainNotAllowed:
      return "Use your university email. This email domain isn't part of SkillSphere yet.";
    case AuthErrorCodes.invalidOrExpiredToken:
      return 'This link or code is invalid, has expired or was already used.';
    case AuthErrorCodes.weakPassword:
      return _joined(error) ?? 'Choose a stronger password.';
    case AuthErrorCodes.rateLimited:
      return 'Too many attempts. Please wait a few minutes and try again.';
  }
  return switch (error.type) {
    ApiErrorType.rateLimited =>
      'Too many attempts. Please wait a few minutes and try again.',
    ApiErrorType.validation => _joined(error) ?? error.message,
    ApiErrorType.network || ApiErrorType.timeout =>
      "Can't reach SkillSphere. Check your connection and try again.",
    _ => error.message,
  };
}

/// Server validation messages ("newPassword is too common - ...") made readable.
String? _joined(ApiException error) {
  if (error.details.isEmpty) return null;
  return error.details
      .map(
        (m) => m.replaceFirst(RegExp(r'^(newPassword|password) '), 'Password '),
      )
      .map((m) => m.isEmpty ? m : m[0].toUpperCase() + m.substring(1))
      .join('\n');
}
