/// Form rules for the auth screens.
///
/// They mirror the backend (apps/backend/src/modules/auth/dto/auth-requests.dto.ts
/// and password-policy.ts) so students see problems before sending. The server
/// remains the authority: it also rejects common passwords and checks the
/// university domain, and its messages are shown when it does.
///
/// Each validator returns an error message, or null when the value is fine
/// (the convention Flutter's form fields expect).
abstract final class AuthValidators {
  static const passwordMinLength = 12;
  static const passwordMaxLength = 128;

  /// Shown under new-password fields.
  static const passwordHint =
      'At least 12 characters, with a letter and a number or symbol.';

  static final _email = RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]{2,}$');
  static final _name = RegExp(
    r"^[\p{L}\p{M}][\p{L}\p{M}' .-]*$",
    unicode: true,
  );
  static final _letter = RegExp(r'\p{L}', unicode: true);
  static final _nonLetter = RegExp(r'[^\p{L}]', unicode: true);
  static final _token = RegExp(r'^[A-Za-z0-9_-]{20,200}$');

  /// The email the backend will store: trimmed and lower-case.
  static String normalizeEmail(String value) => value.trim().toLowerCase();

  /// Trimmed, with repeated spaces collapsed (as the backend does).
  static String normalizeName(String value) =>
      value.trim().replaceAll(RegExp(r'\s+'), ' ');

  static String? email(String? value) {
    final email = normalizeEmail(value ?? '');
    if (email.isEmpty) return 'Enter your university email.';
    if (email.length > 254 || !_email.hasMatch(email)) {
      return 'Enter a valid email address.';
    }
    return null;
  }

  static String? fullName(String? value) {
    final name = normalizeName(value ?? '');
    if (name.isEmpty) return 'Enter your full name.';
    if (name.length < 2) return 'Your name is too short.';
    if (name.length > 100) return 'Use at most 100 characters.';
    if (!_name.hasMatch(name)) {
      return 'Use letters, spaces, apostrophes, hyphens and dots only.';
    }
    return null;
  }

  /// Login only checks that something was typed (the policy applies to new passwords).
  static String? loginPassword(String? value) =>
      (value ?? '').isEmpty ? 'Enter your password.' : null;

  /// Rules for a new password. [email] enables the "no email name" rule.
  static String? newPassword(String? value, {String? email}) {
    final problems = passwordProblems(value ?? '', email: email);
    return problems.isEmpty ? null : problems.first;
  }

  /// Every rule the password breaks, in the backend's order (minus the
  /// common-password list, which only the server checks).
  static List<String> passwordProblems(String password, {String? email}) {
    final problems = <String>[];
    final length = password.runes.length;
    if (length == 0) return ['Enter a password.'];
    if (length < passwordMinLength) {
      problems.add('Use at least $passwordMinLength characters.');
    }
    if (length > passwordMaxLength) {
      problems.add('Use at most $passwordMaxLength characters.');
    }
    if (!_letter.hasMatch(password)) {
      problems.add('Include at least one letter.');
    }
    if (!_nonLetter.hasMatch(password)) {
      problems.add('Include at least one number or symbol.');
    }
    if (length > 1 && password.runes.toSet().length == 1) {
      problems.add("Don't use a single repeated character.");
    }
    final localPart = (email ?? '').split('@').first.trim().toLowerCase();
    if (localPart.length >= 3 && password.toLowerCase().contains(localPart)) {
      problems.add("Don't include your email name.");
    }
    return problems;
  }

  static String? confirmPassword(String? value, String password) {
    if ((value ?? '').isEmpty) return 'Repeat your password.';
    return value == password ? null : "Passwords don't match.";
  }

  /// Accepts the code from the email, or the whole link pasted by the user,
  /// and returns the token (or null if it doesn't look like one).
  static String? extractToken(String? input) {
    var text = (input ?? '').trim();
    if (text.contains('token=')) {
      final uri = Uri.tryParse(text);
      text =
          uri?.queryParameters['token'] ??
          RegExp(r'token=([A-Za-z0-9_-]+)').firstMatch(text)?.group(1) ??
          text;
    }
    return _token.hasMatch(text) ? text : null;
  }

  static String? code(String? value) {
    if ((value ?? '').trim().isEmpty) return 'Paste the code from the email.';
    return extractToken(value) == null
        ? "That code doesn't look right. Copy it again from the email."
        : null;
  }
}
