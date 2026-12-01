import 'dart:async';

import 'package:skillsphere/core/constants/api_paths.dart';

import 'fakes.dart';

/// Backend-shaped JSON for the profile and skills endpoints
/// (apps/backend/src/modules/profiles and skills DTOs).

const myUserId = '01a2302e-0000-7000-8000-000000000001'; // = userJson()['id']
const otherUserId = '01a2302e-0000-7000-8000-000000000002';
const catTech = '01a2302e-0000-7000-8000-00000000c001';
const catLang = '01a2302e-0000-7000-8000-00000000c002';
const skillPython = '01a2302e-0000-7000-8000-00000000a001';
const skillDart = '01a2302e-0000-7000-8000-00000000a002';
const skillSpanish = '01a2302e-0000-7000-8000-00000000a003';

Map<String, dynamic> categoryJson(String id, String name, {int count = 2}) => {
  'id': id,
  'name': name,
  'slug': name.toLowerCase(),
  'description': null,
  'icon': 'code',
  'sortOrder': 10,
  'skillCount': count,
};

final categoriesJson = [
  categoryJson(catTech, 'Programming'),
  categoryJson(catLang, 'Languages', count: 1),
];

Map<String, dynamic> skillJson(String id, String name, {String cat = catTech}) {
  final category = cat == catTech ? 'Programming' : 'Languages';
  return {
    'id': id,
    'name': name,
    'slug': name.toLowerCase(),
    'description': null,
    'category': {'id': cat, 'name': category, 'slug': category.toLowerCase()},
  };
}

final pythonJson = skillJson(skillPython, 'Python');
final dartJson = skillJson(skillDart, 'Dart');
final spanishJson = skillJson(skillSpanish, 'Spanish', cat: catLang);

Map<String, dynamic> skillPageJson(
  List<Map<String, dynamic>> items, {
  int page = 1,
  int pageSize = 20,
  int? total,
}) {
  final count = total ?? items.length;
  return {
    'items': items,
    'page': page,
    'pageSize': pageSize,
    'total': count,
    'totalPages': (count / pageSize).ceil(),
  };
}

Map<String, dynamic> listingJson(
  String id,
  Map<String, dynamic> skill, {
  String type = 'TEACH',
  String level = 'ADVANCED',
  String? description,
}) => {
  'id': id,
  'type': type,
  'level': level,
  'description': description,
  'skill': skill,
  'createdAt': '2026-12-01T00:00:00.000Z',
  'updatedAt': '2026-12-01T00:00:00.000Z',
};

final teachPython = listingJson(
  'listing-teach-python',
  pythonJson,
  description: 'Pandas and data analysis',
);
final learnSpanish = listingJson(
  'listing-learn-spanish',
  spanishJson,
  type: 'LEARN',
  level: 'BEGINNER',
);

Map<String, dynamic> mySkillsJson({
  List<Map<String, dynamic>>? teaching,
  List<Map<String, dynamic>>? learning,
}) => {
  'teaching': teaching ?? [teachPython],
  'learning': learning ?? [learnSpanish],
};

Map<String, dynamic> publicProfileJson({
  String userId = otherUserId,
  String displayName = 'Leo K.',
  Map<String, dynamic>? skills,
}) => {
  'userId': userId,
  'displayName': displayName,
  'headline': 'Physics student who tutors maths',
  'bio': 'I like explaining things.\nAsk me anything.',
  'avatarUrl': null,
  'fieldOfStudy': 'Physics',
  'studyLevel': 'UNDERGRADUATE',
  'yearOfStudy': 3,
  'timezone': 'Europe/London',
  'languages': ['en', 'es'],
  'memberSince': '2026-12-01T00:00:00.000Z',
  'university': {'name': 'Northbridge University', 'shortName': 'NBU'},
  ...(skills ?? mySkillsJson()),
};

Map<String, dynamic> myProfileJson({
  String displayName = 'Maya F.',
  bool isDiscoverable = true,
  Map<String, dynamic>? skills,
  Map<String, dynamic> overrides = const {},
}) => {
  ...publicProfileJson(
    userId: myUserId,
    displayName: displayName,
    skills: skills,
  ),
  'headline': 'CS student who loves teaching Python',
  'bio': null,
  'fieldOfStudy': 'Computer Science',
  'yearOfStudy': 2,
  'languages': ['en', 'bn'],
  'email': 'maya.fernandes@student.northbridge.example',
  'fullName': 'Maya Fernandes',
  'firstName': null,
  'lastName': null,
  'isDiscoverable': isDiscoverable,
  'university': {
    'id': '01a2302e-0000-7000-8000-0000000000aa',
    'name': 'Northbridge University',
    'shortName': 'NBU',
  },
  'updatedAt': '2026-12-01T00:00:00.000Z',
  ...overrides,
};

/// A signed-in session: stored tokens and a server that confirms them.
InMemoryTokenStorage signedInStorage() => InMemoryTokenStorage(
  accessToken: accessToken1,
  refreshToken: refreshToken1,
);

/// A fake backend for the signed-in screens. Handlers in [routes] win over the
/// defaults (`/auth/me`, categories, my profile, my skills, search).
FakeHttpAdapter profileApi([
  Map<String, FutureOr<FakeResponse> Function(RecordedRequest r)> routes =
      const {},
]) {
  final defaults = <String, FutureOr<FakeResponse> Function(RecordedRequest r)>{
    ApiPaths.me: (_) => FakeResponse(200, userJson()),
    ApiPaths.myProfile: (_) => FakeResponse(200, myProfileJson()),
    ApiPaths.mySkills: (_) => FakeResponse(200, mySkillsJson()),
    ApiPaths.skillCategories: (_) => FakeResponse(200, categoriesJson),
    ApiPaths.skills: (_) =>
        FakeResponse(200, skillPageJson([dartJson, pythonJson, spanishJson])),
  };
  final all = {...defaults, ...routes};
  return FakeHttpAdapter(
    (r) => all[r.path]?.call(r) ?? const FakeResponse(404),
  );
}
