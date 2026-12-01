import '../../auth/domain/auth_validators.dart';

/// Form rules for the profile and skill screens.
///
/// They mirror the backend DTOs (apps/backend/src/modules/profiles/dto and
/// skills/dto) so students see problems before sending. The server remains
/// the authority, and its messages are shown when it rejects something.
abstract final class ProfileValidators {
  static const displayNameMax = 60;
  static const nameMax = 60;
  static const headlineMax = 120;
  static const fieldOfStudyMax = 120;
  static const bioMax = 1000;
  static const listingDescriptionMax = 500;
  static const maxLanguages = 10;

  static final _displayName = RegExp(
    r"^[\p{L}\p{N}][\p{L}\p{M}\p{N}' ._-]*$",
    unicode: true,
  );
  static final _name = RegExp(
    r"^[\p{L}\p{M}][\p{L}\p{M}' .-]*$",
    unicode: true,
  );
  static final _timeZone = RegExp(
    r'^[A-Za-z][A-Za-z0-9_+-]*(?:/[A-Za-z0-9_+-]+)*$',
  );
  static final _languageCode = RegExp(r'^[a-z]{2,3}$');
  static final _separators = RegExp(r'[\s,;]+');

  /// Trimmed, with all whitespace collapsed (as the backend does for one-line fields).
  static String singleLine(String value) =>
      value.trim().replaceAll(RegExp(r'\s+'), ' ');

  static String? fullName(String? value) => AuthValidators.fullName(value);

  static String? displayName(String? value) {
    final name = singleLine(value ?? '');
    if (name.isEmpty) return 'Enter the name other students will see.';
    if (name.length < 2) return 'Use at least 2 characters.';
    if (name.length > displayNameMax) {
      return 'Use at most $displayNameMax characters.';
    }
    if (!_displayName.hasMatch(name)) {
      return 'Use letters, numbers, spaces and . _ - \' only.';
    }
    return null;
  }

  /// First or last name: optional.
  static String? optionalName(String? value) {
    final name = singleLine(value ?? '');
    if (name.isEmpty) return null;
    if (name.length > nameMax) return 'Use at most $nameMax characters.';
    if (!_name.hasMatch(name)) {
      return 'Use letters, spaces, apostrophes, hyphens and dots only.';
    }
    return null;
  }

  static String? Function(String?) maxLength(int max) => (value) {
    final text = (value ?? '').trim();
    return text.length > max ? 'Use at most $max characters.' : null;
  };

  static String? timeZone(String? value) {
    final zone = (value ?? '').trim();
    if (zone.isEmpty) return 'Enter your time zone, e.g. Europe/London.';
    if (zone.length > 64 || !_timeZone.hasMatch(zone)) {
      return 'Use a time zone name like Europe/London or Asia/Dhaka.';
    }
    return null;
  }

  /// "EN, bn en" -> ["en", "bn"] (lower-case, duplicates removed).
  static List<String> parseLanguages(String? value) {
    final codes = <String>[];
    for (final part in (value ?? '').split(_separators)) {
      final code = part.trim().toLowerCase();
      if (code.isNotEmpty && !codes.contains(code)) codes.add(code);
    }
    return codes;
  }

  static String? languages(String? value) {
    final codes = parseLanguages(value);
    if (codes.length > maxLanguages) {
      return 'Add at most $maxLanguages languages.';
    }
    final invalid = codes.where((c) => !_languageCode.hasMatch(c)).toList();
    if (invalid.isNotEmpty) {
      return 'Use 2- or 3-letter language codes such as en, bn, es '
          '(not "${invalid.first}").';
    }
    return null;
  }
}
