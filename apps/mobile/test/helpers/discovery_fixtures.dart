import 'dart:async';

import 'package:skillsphere/core/constants/api_paths.dart';

import 'fakes.dart';
import 'profile_fixtures.dart';

/// Backend-shaped JSON for the discovery endpoints
/// (apps/backend/src/modules/discovery/dto/discovery.dto.ts).

const uniNorth = '01a2302e-0000-7000-8000-00000000u001';
const uniEast = '01a2302e-0000-7000-8000-00000000u002';
const studentLeo = '01a2302e-0000-7000-8000-00000000s001';
const studentSara = '01a2302e-0000-7000-8000-00000000s002';
const studentRahul = '01a2302e-0000-7000-8000-00000000s003';

Map<String, dynamic> cardSkillJson(
  String id,
  String name, {
  String level = 'ADVANCED',
  String cat = catTech,
}) => {
  'skillId': id,
  'name': name,
  'level': level,
  'category': {'id': cat, 'name': cat == catTech ? 'Programming' : 'Languages'},
};

Map<String, dynamic> studentCardJson(
  String id,
  String name, {
  List<Map<String, dynamic>>? teaching,
  List<Map<String, dynamic>>? learning,
  String? headline,
  String university = 'Eastlake Institute of Technology',
}) => {
  'userId': id,
  'displayName': name,
  'headline': headline,
  'avatarUrl': null,
  'fieldOfStudy': 'Artificial Intelligence',
  'studyLevel': 'POSTGRADUATE',
  'yearOfStudy': 1,
  'university': {'name': university, 'shortName': 'EIT'},
  'teaching':
      teaching ?? [cardSkillJson(skillPython, 'Python', level: 'EXPERT')],
  'learning':
      learning ??
      [cardSkillJson(skillSpanish, 'Spanish', level: 'BEGINNER', cat: catLang)],
};

final leoCard = studentCardJson(
  studentLeo,
  'Leo O.',
  headline: 'ML researcher',
);
final saraCard = studentCardJson(
  studentSara,
  'Sara L.',
  teaching: [cardSkillJson(skillDart, 'Dart')],
  learning: [cardSkillJson(skillPython, 'Python', level: 'BEGINNER')],
  university: 'Riverside College of Arts',
);
final rahulCard = studentCardJson(studentRahul, 'Rahul B.');

Map<String, dynamic> studentPageJson(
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

Map<String, dynamic> matchJson(
  Map<String, dynamic> student, {
  int score = 13,
  bool mutual = false,
  List<Map<String, dynamic>>? reasons,
}) => {
  'student': student,
  'score': score,
  'mutual': mutual,
  'reasons':
      reasons ??
      [
        {
          'kind': 'CAN_TEACH_YOU',
          'skill': {'id': skillPython, 'name': 'Python'},
          'theirLevel': 'EXPERT',
          'yourLevel': 'BEGINNER',
        },
      ],
};

final leoMatch = matchJson(leoCard, score: 13);
final saraMutual = matchJson(
  saraCard,
  score: 23,
  mutual: true,
  reasons: [
    {
      'kind': 'CAN_TEACH_YOU',
      'skill': {'id': skillDart, 'name': 'Dart'},
      'theirLevel': 'ADVANCED',
      'yourLevel': 'BEGINNER',
    },
    {
      'kind': 'WANTS_TO_LEARN_FROM_YOU',
      'skill': {'id': skillPython, 'name': 'Python'},
      'theirLevel': 'BEGINNER',
      'yourLevel': 'ADVANCED',
    },
    {
      'kind': 'RELATED_CATEGORY',
      'category': {'id': catTech, 'name': 'Programming'},
      'skills': ['Rust', 'Go'],
    },
    {'kind': 'SAME_UNIVERSITY', 'university': 'Northbridge University'},
    {'kind': 'SOMETHING_NEW_FROM_A_NEWER_SERVER'},
  ],
);

Map<String, dynamic> matchPageJson(
  List<Map<String, dynamic>> items, {
  int page = 1,
  int pageSize = 20,
  int? total,
  int learning = 2,
  int teaching = 1,
}) => {
  ...studentPageJson(items, page: page, pageSize: pageSize, total: total),
  'basis': {'learningSkills': learning, 'teachingSkills': teaching},
};

final universitiesJson = [
  {
    'id': uniEast,
    'name': 'Eastlake Institute of Technology',
    'shortName': 'EIT',
    'country': 'GB',
  },
  {
    'id': uniNorth,
    'name': 'Northbridge University',
    'shortName': 'NBU',
    'country': 'GB',
  },
];

/// The signed-in fake backend plus discovery endpoints. [routes] override.
FakeHttpAdapter discoveryApi([
  Map<String, FutureOr<FakeResponse> Function(RecordedRequest r)> routes =
      const {},
]) => profileApi({
  ApiPaths.discoveryStudents: (_) =>
      FakeResponse(200, studentPageJson([leoCard, rahulCard, saraCard])),
  ApiPaths.discoveryMatches: (_) =>
      FakeResponse(200, matchPageJson([saraMutual, leoMatch])),
  ApiPaths.universities: (_) => FakeResponse(200, universitiesJson),
  ApiPaths.publicProfile(studentLeo): (_) => FakeResponse(
    200,
    publicProfileJson(userId: studentLeo, displayName: 'Leo O.'),
  ),
  ...routes,
});
