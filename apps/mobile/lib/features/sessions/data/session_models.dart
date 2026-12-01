/// Data returned by the backend's session endpoints (and shared booking types).
/// Field names match apps/backend/src/modules/sessions/dto.
library;

import '../../../core/utils/json.dart';
import '../../discovery/data/discovery_models.dart';
import '../../profile/data/profile_models.dart';

DateTime? _optionalDate(Map<String, dynamic> json, String key) =>
    json[key] == null ? null : requireDate(json, key);

/// The other person in a request or session (public card fields only).
class BookingParticipant {
  const BookingParticipant({
    required this.userId,
    required this.displayName,
    this.avatarUrl,
    this.headline,
    this.university,
  });

  factory BookingParticipant.fromJson(Map<String, dynamic> json) =>
      BookingParticipant(
        userId: requireField<String>(json, 'userId'),
        displayName: requireField<String>(json, 'displayName'),
        avatarUrl: optionalField<String>(json, 'avatarUrl'),
        headline: optionalField<String>(json, 'headline'),
        university: switch (optionalField<Map<String, dynamic>>(
          json,
          'university',
        )) {
          final Map<String, dynamic> u => UniversityRef.fromJson(u),
          null => null,
        },
      );

  final String userId;
  final String displayName;
  final String? avatarUrl;
  final String? headline;
  final UniversityRef? university;
}

class BookingSkill {
  const BookingSkill({
    required this.id,
    required this.name,
    required this.category,
  });

  factory BookingSkill.fromJson(Map<String, dynamic> json) => BookingSkill(
    id: requireField<String>(json, 'id'),
    name: requireField<String>(json, 'name'),
    category: NamedRef.fromJson(requireMap(json, 'category')),
  );

  final String id;
  final String name;
  final NamedRef category;
}

enum SessionStatus {
  scheduled('SCHEDULED', 'Scheduled'),
  completed('COMPLETED', 'Completed'),
  cancelled('CANCELLED', 'Cancelled');

  const SessionStatus(this.apiValue, this.label);
  final String apiValue;
  final String label;

  static SessionStatus fromApi(String value) => values.firstWhere(
    (s) => s.apiValue == value,
    orElse: () => throw FormatException('Unknown session status "$value"'),
  );
}

/// Tabs of "My sessions".
enum SessionView {
  upcoming('upcoming', 'Upcoming'),
  completed('completed', 'Completed'),
  cancelled('cancelled', 'Cancelled');

  const SessionView(this.apiValue, this.label);
  final String apiValue;
  final String label;
}

/// An open "move the session to ..." proposal.
class RescheduleProposal {
  const RescheduleProposal({
    required this.startsAt,
    required this.endsAt,
    required this.durationMinutes,
    required this.timezone,
    required this.proposedByMe,
    required this.proposedAt,
  });

  factory RescheduleProposal.fromJson(Map<String, dynamic> json) =>
      RescheduleProposal(
        startsAt: requireDate(json, 'startsAt'),
        endsAt: requireDate(json, 'endsAt'),
        durationMinutes: requireField<num>(json, 'durationMinutes').toInt(),
        timezone: requireField<String>(json, 'timezone'),
        proposedByMe: requireField<bool>(json, 'proposedByMe'),
        proposedAt: requireDate(json, 'proposedAt'),
      );

  final DateTime startsAt;
  final DateTime endsAt;
  final int durationMinutes;
  final String timezone;
  final bool proposedByMe;
  final DateTime proposedAt;
}

class LearningSession {
  const LearningSession({
    required this.id,
    required this.requestId,
    required this.status,
    required this.skill,
    required this.teacher,
    required this.learner,
    required this.iAmTeacher,
    required this.startsAt,
    required this.endsAt,
    required this.durationMinutes,
    required this.timezone,
    required this.hasStarted,
    required this.hasEnded,
    required this.canCancel,
    required this.canComplete,
    required this.canProposeReschedule,
    required this.canRespondToProposal,
    required this.canWithdrawProposal,
    this.location,
    this.proposal,
    this.cancelledBy,
    this.cancelledAt,
    this.cancellationReason,
    this.completedBy,
    this.completedAt,
  });

  factory LearningSession.fromJson(Map<String, dynamic> json) =>
      LearningSession(
        id: requireField<String>(json, 'id'),
        requestId: requireField<String>(json, 'requestId'),
        status: SessionStatus.fromApi(requireField<String>(json, 'status')),
        skill: BookingSkill.fromJson(requireMap(json, 'skill')),
        teacher: BookingParticipant.fromJson(requireMap(json, 'teacher')),
        learner: BookingParticipant.fromJson(requireMap(json, 'learner')),
        iAmTeacher: requireField<String>(json, 'myRole') == 'TEACHER',
        startsAt: requireDate(json, 'startsAt'),
        endsAt: requireDate(json, 'endsAt'),
        durationMinutes: requireField<num>(json, 'durationMinutes').toInt(),
        timezone: requireField<String>(json, 'timezone'),
        location: optionalField<String>(json, 'location'),
        proposal: switch (optionalField<Map<String, dynamic>>(
          json,
          'proposal',
        )) {
          final Map<String, dynamic> p => RescheduleProposal.fromJson(p),
          null => null,
        },
        cancelledBy: optionalField<String>(json, 'cancelledBy'),
        cancelledAt: _optionalDate(json, 'cancelledAt'),
        cancellationReason: optionalField<String>(json, 'cancellationReason'),
        completedBy: optionalField<String>(json, 'completedBy'),
        completedAt: _optionalDate(json, 'completedAt'),
        hasStarted: requireField<bool>(json, 'hasStarted'),
        hasEnded: requireField<bool>(json, 'hasEnded'),
        canCancel: requireField<bool>(json, 'canCancel'),
        canComplete: requireField<bool>(json, 'canComplete'),
        canProposeReschedule: requireField<bool>(json, 'canProposeReschedule'),
        canRespondToProposal: requireField<bool>(json, 'canRespondToProposal'),
        canWithdrawProposal: requireField<bool>(json, 'canWithdrawProposal'),
      );

  final String id;
  final String requestId;
  final SessionStatus status;
  final BookingSkill skill;
  final BookingParticipant teacher;
  final BookingParticipant learner;
  final bool iAmTeacher;
  final DateTime startsAt;
  final DateTime endsAt;
  final int durationMinutes;
  final String timezone;
  final String? location;
  final RescheduleProposal? proposal;
  final String? cancelledBy;
  final DateTime? cancelledAt;
  final String? cancellationReason;
  final String? completedBy;
  final DateTime? completedAt;
  final bool hasStarted;
  final bool hasEnded;
  final bool canCancel;
  final bool canComplete;
  final bool canProposeReschedule;
  final bool canRespondToProposal;
  final bool canWithdrawProposal;

  /// The person you meet.
  BookingParticipant get other => iAmTeacher ? learner : teacher;

  /// Scheduled, ended, but nobody marked it completed yet.
  bool get needsCompletion => status == SessionStatus.scheduled && hasEnded;
}

PageResult<LearningSession> sessionPageFromJson(Map<String, dynamic> json) =>
    PageResult(
      items: requireMapList(
        json,
        'items',
      ).map(LearningSession.fromJson).toList(),
      page: requireField<num>(json, 'page').toInt(),
      totalPages: requireField<num>(json, 'totalPages').toInt(),
      total: requireField<num>(json, 'total').toInt(),
    );
