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
    this.creditCost = 0,
  });

  factory RescheduleProposal.fromJson(Map<String, dynamic> json) =>
      RescheduleProposal(
        startsAt: requireDate(json, 'startsAt'),
        endsAt: requireDate(json, 'endsAt'),
        durationMinutes: requireField<num>(json, 'durationMinutes').toInt(),
        creditCost: optionalField<num>(json, 'creditCost') ?? 0,
        timezone: requireField<String>(json, 'timezone'),
        proposedByMe: requireField<bool>(json, 'proposedByMe'),
        proposedAt: requireDate(json, 'proposedAt'),
      );

  final DateTime startsAt;
  final DateTime endsAt;
  final int durationMinutes;

  /// Price in learning credits. 0 = free (also before credits are launched).
  final num creditCost;
  final String timezone;
  final bool proposedByMe;
  final DateTime proposedAt;
}

/// Where the credits of a session go.
class CreditSplit {
  const CreditSplit({required this.toLearner, required this.toTeacher});

  static CreditSplit? read(Map<String, dynamic> json, String key) =>
      switch (optionalField<Map<String, dynamic>>(json, key)) {
        final Map<String, dynamic> split => CreditSplit(
          toLearner: requireField<num>(split, 'toLearner'),
          toTeacher: requireField<num>(split, 'toTeacher'),
        ),
        null => null,
      };

  final num toLearner;
  final num toTeacher;
}

/// How the SkillSphere team decided a reported problem
/// (`dispute.decision.outcome` in the API).
enum DisputeOutcome {
  learnerRefunded('LEARNER_REFUNDED'),
  split('SPLIT'),
  teacherPaid('TEACHER_PAID');

  const DisputeOutcome(this.apiValue);

  final String apiValue;

  /// Null for a value this version of the app doesn't know.
  static DisputeOutcome? tryParse(Object? value) {
    for (final outcome in values) {
      if (outcome.apiValue == value) return outcome;
    }
    return null;
  }
}

/// The SkillSphere team's decision, as both participants see it. The API
/// never says which administrator decided, and nothing private is in it.
class DisputeDecision {
  const DisputeDecision({
    required this.outcome,
    required this.decidedAt,
    required this.note,
  });

  /// Null when the decision is missing or can't be read: the screen then
  /// shows no decision rather than a wrong one.
  static DisputeDecision? tryRead(Object? json) {
    if (json is! Map<String, dynamic>) return null;
    final outcome = DisputeOutcome.tryParse(json['outcome']);
    final decidedAt = switch (json['decidedAt']) {
      final String text => DateTime.tryParse(text),
      _ => null,
    };
    final note = json['note'];
    if (outcome == null || decidedAt == null || note is! String) return null;
    return DisputeDecision(
      outcome: outcome,
      decidedAt: decidedAt,
      note: note.trim(),
    );
  }

  final DisputeOutcome outcome;
  final DateTime decidedAt;

  /// The explanation written for both participants (may be empty).
  final String note;
}

/// A reported problem: the session waits for the SkillSphere team's decision.
class SessionDispute {
  const SessionDispute({
    required this.reportedByMe,
    this.reason,
    this.decision,
  });

  final bool reportedByMe;

  /// The server only sends it to the student who wrote it.
  final String? reason;

  /// Null until the SkillSphere team decides, or if the decision can't be
  /// read.
  final DisputeDecision? decision;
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
    this.creditCost = 0,
    this.location,
    this.proposal,
    this.cancelledBy,
    this.cancelledAt,
    this.cancellationReason,
    this.completedBy,
    this.completedAt,
    this.confirmedByMe = false,
    this.confirmedByOther = false,
    this.dispute,
    this.canReportProblem = false,
    this.canReview = false,
    this.settlement,
    this.ifCancelledNow,
  });

  factory LearningSession.fromJson(
    Map<String, dynamic> json,
  ) => LearningSession(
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
    creditCost: optionalField<num>(json, 'creditCost') ?? 0,
    timezone: requireField<String>(json, 'timezone'),
    location: optionalField<String>(json, 'location'),
    proposal: switch (optionalField<Map<String, dynamic>>(json, 'proposal')) {
      final Map<String, dynamic> p => RescheduleProposal.fromJson(p),
      null => null,
    },
    cancelledBy: optionalField<String>(json, 'cancelledBy'),
    cancelledAt: _optionalDate(json, 'cancelledAt'),
    cancellationReason: optionalField<String>(json, 'cancellationReason'),
    completedBy: optionalField<String>(json, 'completedBy'),
    completedAt: _optionalDate(json, 'completedAt'),
    confirmedByMe: optionalField<bool>(json, 'confirmedByMe') ?? false,
    confirmedByOther: optionalField<bool>(json, 'confirmedByOther') ?? false,
    dispute: switch (optionalField<Map<String, dynamic>>(json, 'dispute')) {
      final Map<String, dynamic> d => SessionDispute(
        reportedByMe: requireField<bool>(d, 'reportedByMe'),
        reason: optionalField<String>(d, 'reason'),
        decision: DisputeDecision.tryRead(d['decision']),
      ),
      null => null,
    },
    canReportProblem: optionalField<bool>(json, 'canReportProblem') ?? false,
    canReview: optionalField<bool>(json, 'canReview') ?? false,
    settlement: CreditSplit.read(json, 'settlement'),
    ifCancelledNow: CreditSplit.read(json, 'ifCancelledNow'),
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

  /// Price in learning credits. 0 = free (also before credits are launched).
  final num creditCost;
  final String timezone;
  final String? location;
  final RescheduleProposal? proposal;
  final String? cancelledBy;
  final DateTime? cancelledAt;
  final String? cancellationReason;

  /// Null when the session was completed automatically.
  final String? completedBy;
  final DateTime? completedAt;
  final bool confirmedByMe;
  final bool confirmedByOther;
  final SessionDispute? dispute;

  /// Only since the launch of credits, from the start until it's completed.
  final bool canReportProblem;
  final bool canReview;

  /// Who got the credits (completed and cancelled sessions).
  final CreditSplit? settlement;

  /// Who would get the credits if I cancelled now.
  final CreditSplit? ifCancelledNow;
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

  /// What the session waits for, when I can't do anything myself.
  String? get waitingLabel {
    if (status != SessionStatus.scheduled) return null;
    if (dispute != null) return 'Problem reported';
    return confirmedByMe ? 'Waiting for confirmation' : null;
  }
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
