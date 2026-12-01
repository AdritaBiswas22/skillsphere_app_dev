import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/features/auth/domain/auth_validators.dart';

void main() {
  group('email', () {
    test('accepts university addresses and normalises them', () {
      expect(AuthValidators.email('maya@student.northbridge.example'), isNull);
      expect(
        AuthValidators.normalizeEmail('  Maya@Student.NorthBridge.Example '),
        'maya@student.northbridge.example',
      );
    });

    test('rejects empty and malformed addresses', () {
      expect(AuthValidators.email(''), 'Enter your university email.');
      for (final bad in [
        'maya',
        'maya@',
        '@uni.example',
        'maya@uni',
        'ma ya@uni.example',
      ]) {
        expect(
          AuthValidators.email(bad),
          'Enter a valid email address.',
          reason: bad,
        );
      }
    });
  });

  group('full name', () {
    test('accepts names from many cultures', () {
      for (final name in [
        'Maya Fernandes',
        "Seán O'Neill",
        'Anne-Marie Dupont',
        'রাহুল বন্দ্যোপাধ্যায়',
        'Lindqvist',
      ]) {
        expect(AuthValidators.fullName(name), isNull, reason: name);
      }
      expect(AuthValidators.normalizeName('  Ana   Maria  '), 'Ana Maria');
    });

    test('rejects empty, too short and invalid names', () {
      expect(AuthValidators.fullName(''), 'Enter your full name.');
      expect(AuthValidators.fullName('A'), 'Your name is too short.');
      expect(AuthValidators.fullName('Maya 2'), isNotNull);
      expect(AuthValidators.fullName('<script>'), isNotNull);
    });
  });

  group('new password (mirrors the backend policy)', () {
    test('accepts a long password with a letter and a number or symbol', () {
      expect(AuthValidators.newPassword('blue-river-lantern'), isNull);
      expect(AuthValidators.newPassword('correct horse 42 battery'), isNull);
    });

    test('lists every broken rule', () {
      expect(AuthValidators.passwordProblems('abc'), [
        'Use at least 12 characters.',
        'Include at least one number or symbol.',
      ]);
      expect(
        AuthValidators.passwordProblems('123456789012'),
        contains('Include at least one letter.'),
      );
      expect(
        AuthValidators.passwordProblems('aaaaaaaaaaaaa'),
        contains("Don't use a single repeated character."),
      );
      expect(
        AuthValidators.passwordProblems('x' * 129 + '1'),
        contains('Use at most 128 characters.'),
      );
    });

    test('rejects a password containing the email name', () {
      expect(
        AuthValidators.newPassword(
          'maya.fernandes-2026!',
          email: 'maya.fernandes@student.northbridge.example',
        ),
        "Don't include your email name.",
      );
    });
  });

  test('confirm password must match', () {
    expect(AuthValidators.confirmPassword('', 'abc'), 'Repeat your password.');
    expect(
      AuthValidators.confirmPassword('abd', 'abc'),
      "Passwords don't match.",
    );
    expect(AuthValidators.confirmPassword('abc', 'abc'), isNull);
  });

  group('verification / reset code', () {
    const token = 'q9Vd0f2kLmNoPqRsTuVwXyZ0123456789abcdefABCD';

    test('accepts the code, or the whole pasted link', () {
      expect(AuthValidators.extractToken(token), token);
      expect(AuthValidators.extractToken('  $token  '), token);
      expect(
        AuthValidators.extractToken(
          'https://app.skillsphere.example/verify-email?token=$token',
        ),
        token,
      );
    });

    test('rejects text that is not a token', () {
      expect(AuthValidators.extractToken('short'), isNull);
      expect(
        AuthValidators.extractToken('has spaces in it but is long enough'),
        isNull,
      );
      expect(AuthValidators.code(''), 'Paste the code from the email.');
      expect(AuthValidators.code('nope'), isNotNull);
    });
  });
}
