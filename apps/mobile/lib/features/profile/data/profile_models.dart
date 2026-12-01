/// Data returned by the backend's profile endpoints.
/// Field names match apps/backend/src/modules/profiles/dto/profiles.dto.ts.
library;

import '../../../core/utils/json.dart';
import '../../skills/data/skill_models.dart';

enum StudyLevel {
  undergraduate('UNDERGRADUATE', 'Undergraduate'),
  postgraduate('POSTGRADUATE', 'Postgraduate'),
  doctoral('DOCTORAL', 'Doctoral'),
  other('OTHER', 'Other');

  const StudyLevel(this.apiValue, this.label);

  final String apiValue;
  final String label;

  static StudyLevel? fromApi(String? value) {
    if (value == null) return null;
    return values.firstWhere(
      (l) => l.apiValue == value,
      orElse: () => throw FormatException('Unknown study level "$value"'),
    );
  }
}

class UniversityRef {
  const UniversityRef({required this.name, this.shortName});

  factory UniversityRef.fromJson(Map<String, dynamic> json) => UniversityRef(
    name: requireField<String>(json, 'name'),
    shortName: optionalField<String>(json, 'shortName'),
  );

  final String name;
  final String? shortName;
}

/// What every signed-in student may see (`GET /profiles/:userId`).
/// Never contains the email, legal names or account settings.
class PublicProfile {
  const PublicProfile({
    required this.userId,
    required this.displayName,
    required this.timezone,
    required this.languages,
    required this.memberSince,
    required this.skills,
    this.headline,
    this.bio,
    this.avatarUrl,
    this.fieldOfStudy,
    this.studyLevel,
    this.yearOfStudy,
    this.university,
  });

  factory PublicProfile.fromJson(Map<String, dynamic> json) => PublicProfile(
    userId: requireField<String>(json, 'userId'),
    displayName: requireField<String>(json, 'displayName'),
    headline: optionalField<String>(json, 'headline'),
    bio: optionalField<String>(json, 'bio'),
    avatarUrl: optionalField<String>(json, 'avatarUrl'),
    fieldOfStudy: optionalField<String>(json, 'fieldOfStudy'),
    studyLevel: StudyLevel.fromApi(optionalField<String>(json, 'studyLevel')),
    yearOfStudy: optionalField<num>(json, 'yearOfStudy')?.toInt(),
    timezone: requireField<String>(json, 'timezone'),
    languages: requireStringList(json, 'languages'),
    memberSince: requireDate(json, 'memberSince'),
    university: switch (optionalField<Map<String, dynamic>>(
      json,
      'university',
    )) {
      final Map<String, dynamic> u => UniversityRef.fromJson(u),
      null => null,
    },
    skills: MySkills.fromJson(json),
  );

  final String userId;
  final String displayName;
  final String? headline;
  final String? bio;
  final String? avatarUrl;
  final String? fieldOfStudy;
  final StudyLevel? studyLevel;
  final int? yearOfStudy;
  final String timezone;
  final List<String> languages;
  final DateTime memberSince;
  final UniversityRef? university;

  /// Teaching and learning listings.
  final MySkills skills;
}

/// The signed-in student's own profile (`GET /profiles/me`), with private fields.
class MyProfile extends PublicProfile {
  const MyProfile({
    required super.userId,
    required super.displayName,
    required super.timezone,
    required super.languages,
    required super.memberSince,
    required super.skills,
    required this.email,
    required this.fullName,
    required this.isDiscoverable,
    super.headline,
    super.bio,
    super.avatarUrl,
    super.fieldOfStudy,
    super.studyLevel,
    super.yearOfStudy,
    super.university,
    this.firstName,
    this.lastName,
  });

  factory MyProfile.fromJson(Map<String, dynamic> json) {
    final public = PublicProfile.fromJson(json);
    return MyProfile(
      userId: public.userId,
      displayName: public.displayName,
      headline: public.headline,
      bio: public.bio,
      avatarUrl: public.avatarUrl,
      fieldOfStudy: public.fieldOfStudy,
      studyLevel: public.studyLevel,
      yearOfStudy: public.yearOfStudy,
      timezone: public.timezone,
      languages: public.languages,
      memberSince: public.memberSince,
      university: public.university,
      skills: public.skills,
      email: requireField<String>(json, 'email'),
      fullName: requireField<String>(json, 'fullName'),
      firstName: optionalField<String>(json, 'firstName'),
      lastName: optionalField<String>(json, 'lastName'),
      isDiscoverable: requireField<bool>(json, 'isDiscoverable'),
    );
  }

  final String email;
  final String fullName;
  final String? firstName;
  final String? lastName;

  /// When false, other students can't open this profile.
  final bool isDiscoverable;
}
