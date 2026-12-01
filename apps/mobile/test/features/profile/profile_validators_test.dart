import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/features/profile/domain/profile_validators.dart';

void main() {
  group('displayName', () {
    test('accepts letters, numbers and simple punctuation', () {
      for (final name in [
        'Maya F.',
        'leo_k',
        'Ana-Maria 2',
        "O'Neil",
        'মায়া',
      ]) {
        expect(ProfileValidators.displayName(name), isNull, reason: name);
      }
    });

    test('rejects empty, too short, too long and odd characters', () {
      expect(ProfileValidators.displayName('  '), isNotNull);
      expect(ProfileValidators.displayName('A'), 'Use at least 2 characters.');
      expect(ProfileValidators.displayName('x' * 61), isNotNull);
      expect(ProfileValidators.displayName('_maya'), isNotNull);
      expect(ProfileValidators.displayName('maya <3'), isNotNull);
    });
  });

  test('optional names may be empty but must look like names', () {
    expect(ProfileValidators.optionalName(''), isNull);
    expect(ProfileValidators.optionalName('Fernandes'), isNull);
    expect(ProfileValidators.optionalName('R2D2'), isNotNull);
    expect(ProfileValidators.optionalName('x' * 61), isNotNull);
  });

  test('fullName reuses the registration rule', () {
    expect(ProfileValidators.fullName('Maya Fernandes'), isNull);
    expect(ProfileValidators.fullName(''), 'Enter your full name.');
  });

  test('maxLength counts trimmed text', () {
    final rule = ProfileValidators.maxLength(5);
    expect(rule('  12345  '), isNull);
    expect(rule('123456'), 'Use at most 5 characters.');
  });

  test('timeZone checks the IANA name shape', () {
    for (final zone in [
      'UTC',
      'Europe/London',
      'America/Argentina/Buenos_Aires',
      'Etc/GMT+5',
    ]) {
      expect(ProfileValidators.timeZone(zone), isNull, reason: zone);
    }
    expect(ProfileValidators.timeZone(''), isNotNull);
    expect(ProfileValidators.timeZone('+05:30'), isNotNull);
    expect(ProfileValidators.timeZone('Europe/London; DROP'), isNotNull);
  });

  group('languages', () {
    test('parses codes separated by commas or spaces, lower-cased, without duplicates', () {
      expect(ProfileValidators.parseLanguages(' EN, bn  es;en '), [
        'en',
        'bn',
        'es',
      ]);
      expect(ProfileValidators.parseLanguages(''), isEmpty);
    });

    test('rejects invalid codes and too many languages', () {
      expect(ProfileValidators.languages('en, bn'), isNull);
      expect(ProfileValidators.languages('english'), contains('"english"'));
      expect(
        ProfileValidators.languages('aa ab ac ad ae af ag ah ai aj ak'),
        'Add at most 10 languages.',
      );
    });
  });
}
