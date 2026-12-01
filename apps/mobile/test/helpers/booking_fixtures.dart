import 'dart:async';

import 'package:skillsphere/core/constants/api_paths.dart';

import 'discovery_fixtures.dart';
import 'fakes.dart';
import 'profile_fixtures.dart';

/// Backend-shaped JSON for learning requests and sessions
/// (apps/backend/src/modules/learning-requests and sessions DTOs).

const requestId = '01a2302e-0000-7000-8000-0000000000r1';
const sessionId = '01a2302e-0000-7000-8000-0000000000s1';

/// A whole-hour time about a month from now (inside the 1-year booking window).
final futureStart = () {
  final d = DateTime.now().toUtc().add(const Duration(days: 30));
  return DateTime.utc(d.year, d.month, d.day, 15);
}();

Map<String, dynamic> participantJson(String id, String name) => {
  'userId': id,
  'displayName': name,
  'avatarUrl': null,
  'headline': null,
  'university': {'name': 'Northbridge University', 'shortName': 'NBU'},
};

final mayaParticipant = participantJson(myUserId, 'Maya F.');
final leoParticipant = participantJson(otherUserId, 'Leo K.');

final pythonSkillJson = {
  'id': skillPython,
  'name': 'Python',
  'category': {'id': catTech, 'name': 'Programming'},
};

/// A request Leo sent to me (I'm the recipient) unless [iAmRecipient] is false.
Map<String, dynamic> requestJson({
  String id = requestId,
  String status = 'PENDING',
  bool iAmRecipient = true,
  bool isExpired = false,
  String? sessionId,
  String? message = 'Hi! I would love help with pandas.',
  String? responseMessage,
}) {
  final pending = status == 'PENDING';
  return {
    'id': id,
    'status': status,
    'myRole': iAmRecipient ? 'RECIPIENT' : 'REQUESTER',
    'skill': pythonSkillJson,
    'requester': iAmRecipient ? leoParticipant : mayaParticipant,
    'recipient': iAmRecipient ? mayaParticipant : leoParticipant,
    'message': message,
    'proposedStartsAt': futureStart.toIso8601String(),
    'proposedEndsAt': futureStart
        .add(const Duration(hours: 1))
        .toIso8601String(),
    'durationMinutes': 60,
    'timezone': 'Europe/London',
    'location': 'Library, room 2',
    'responseMessage': responseMessage,
    'respondedAt': null,
    'cancelledAt': null,
    'sessionId': sessionId,
    'isExpired': isExpired,
    'canAccept': iAmRecipient && pending && !isExpired,
    'canReject': iAmRecipient && pending,
    'canCancel': !iAmRecipient && pending,
    'createdAt': '2030-03-01T10:00:00.000Z',
  };
}

Map<String, dynamic> sessionJson({
  String id = sessionId,
  String status = 'SCHEDULED',
  bool iAmTeacher = true,
  bool hasEnded = false,
  Map<String, dynamic>? proposal,
  String? cancelledBy,
  String? completedBy,
}) {
  final scheduled = status == 'SCHEDULED';
  final proposedByMe = proposal?['proposedByMe'] == true;
  return {
    'id': id,
    'requestId': requestId,
    'status': status,
    'skill': pythonSkillJson,
    'teacher': iAmTeacher ? mayaParticipant : leoParticipant,
    'learner': iAmTeacher ? leoParticipant : mayaParticipant,
    'myRole': iAmTeacher ? 'TEACHER' : 'LEARNER',
    'startsAt': futureStart.toIso8601String(),
    'endsAt': futureStart.add(const Duration(hours: 1)).toIso8601String(),
    'durationMinutes': 60,
    'timezone': 'Europe/London',
    'location': 'Library, room 2',
    'proposal': proposal,
    'cancelledBy': cancelledBy,
    'cancelledAt': cancelledBy == null ? null : '2030-03-02T10:00:00.000Z',
    'cancellationReason': cancelledBy == null ? null : 'Exam that day',
    'completedBy': completedBy,
    'completedAt': completedBy == null ? null : '2030-03-04T17:00:00.000Z',
    'hasStarted': hasEnded,
    'hasEnded': hasEnded,
    'canCancel': scheduled,
    'canComplete': scheduled && hasEnded,
    'canProposeReschedule':
        scheduled && !hasEnded && (proposal == null || proposedByMe),
    'canRespondToProposal':
        scheduled && !hasEnded && proposal != null && !proposedByMe,
    'canWithdrawProposal': scheduled && proposal != null && proposedByMe,
    'createdAt': '2030-03-01T10:00:00.000Z',
  };
}

Map<String, dynamic> proposalJson({required bool byMe}) => {
  'startsAt': futureStart.add(const Duration(days: 1)).toIso8601String(),
  'endsAt': futureStart
      .add(const Duration(days: 1, minutes: 90))
      .toIso8601String(),
  'durationMinutes': 90,
  'timezone': 'UTC',
  'proposedBy': byMe ? myUserId : otherUserId,
  'proposedByMe': byMe,
  'proposedAt': '2030-03-02T09:00:00.000Z',
};

Map<String, dynamic> pageJson(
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

/// Signed-in fake backend with booking endpoints (empty by default).
FakeHttpAdapter bookingApi([
  Map<String, FutureOr<FakeResponse> Function(RecordedRequest r)> routes =
      const {},
]) => discoveryApi({
  ApiPaths.receivedRequests: (_) => FakeResponse(200, pageJson([])),
  ApiPaths.sentRequests: (_) => FakeResponse(200, pageJson([])),
  ApiPaths.sessions: (_) => FakeResponse(200, pageJson([])),
  ApiPaths.publicProfile(otherUserId): (_) =>
      FakeResponse(200, publicProfileJson()),
  ...routes,
});
