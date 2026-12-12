/// Data returned by the backend's learning-request endpoints.
/// Field names match apps/backend/src/modules/learning-requests/dto.
library;

import '../../../core/utils/json.dart';
import '../../discovery/data/discovery_models.dart';
import '../../sessions/data/session_models.dart';

enum LearningRequestStatus {
  pending('PENDING', 'Pending'),
  accepted('ACCEPTED', 'Accepted'),
  rejected('REJECTED', 'Declined'),
  cancelled('CANCELLED', 'Cancelled');

  const LearningRequestStatus(this.apiValue, this.label);
  final String apiValue;
  final String label;

  static LearningRequestStatus fromApi(String value) => values.firstWhere(
    (s) => s.apiValue == value,
    orElse: () => throw FormatException('Unknown request status "$value"'),
  );
}

/// Which list: requests you received or sent.
enum RequestBox {
  received('Received'),
  sent('Sent');

  const RequestBox(this.label);
  final String label;
}

class LearningRequest {
  const LearningRequest({
    required this.id,
    required this.status,
    required this.iAmRecipient,
    required this.skill,
    required this.requester,
    required this.recipient,
    required this.proposedStartsAt,
    required this.proposedEndsAt,
    required this.durationMinutes,
    required this.timezone,
    required this.isExpired,
    required this.canAccept,
    required this.canReject,
    required this.canCancel,
    required this.createdAt,
    this.creditCost = 0,
    this.message,
    this.location,
    this.responseMessage,
    this.sessionId,
  });

  factory LearningRequest.fromJson(Map<String, dynamic> json) =>
      LearningRequest(
        id: requireField<String>(json, 'id'),
        status: LearningRequestStatus.fromApi(
          requireField<String>(json, 'status'),
        ),
        iAmRecipient: requireField<String>(json, 'myRole') == 'RECIPIENT',
        skill: BookingSkill.fromJson(requireMap(json, 'skill')),
        requester: BookingParticipant.fromJson(requireMap(json, 'requester')),
        recipient: BookingParticipant.fromJson(requireMap(json, 'recipient')),
        message: optionalField<String>(json, 'message'),
        proposedStartsAt: requireDate(json, 'proposedStartsAt'),
        proposedEndsAt: requireDate(json, 'proposedEndsAt'),
        durationMinutes: requireField<num>(json, 'durationMinutes').toInt(),
        creditCost: optionalField<num>(json, 'creditCost') ?? 0,
        timezone: requireField<String>(json, 'timezone'),
        location: optionalField<String>(json, 'location'),
        responseMessage: optionalField<String>(json, 'responseMessage'),
        sessionId: optionalField<String>(json, 'sessionId'),
        isExpired: requireField<bool>(json, 'isExpired'),
        canAccept: requireField<bool>(json, 'canAccept'),
        canReject: requireField<bool>(json, 'canReject'),
        canCancel: requireField<bool>(json, 'canCancel'),
        createdAt: requireDate(json, 'createdAt'),
      );

  final String id;
  final LearningRequestStatus status;
  final bool iAmRecipient;
  final BookingSkill skill;
  final BookingParticipant requester;
  final BookingParticipant recipient;
  final String? message;
  final DateTime proposedStartsAt;
  final DateTime proposedEndsAt;
  final int durationMinutes;

  /// Price in learning credits. 0 = free (also before credits are launched).
  final num creditCost;
  final String timezone;
  final String? location;
  final String? responseMessage;
  final String? sessionId;
  final bool isExpired;
  final bool canAccept;
  final bool canReject;
  final bool canCancel;
  final DateTime createdAt;

  /// The other student.
  BookingParticipant get other => iAmRecipient ? requester : recipient;
}

PageResult<LearningRequest> requestPageFromJson(Map<String, dynamic> json) =>
    PageResult(
      items: requireMapList(
        json,
        'items',
      ).map(LearningRequest.fromJson).toList(),
      page: requireField<num>(json, 'page').toInt(),
      totalPages: requireField<num>(json, 'totalPages').toInt(),
      total: requireField<num>(json, 'total').toInt(),
    );

/// What the student chose in the request form.
class SessionTimeChoice {
  const SessionTimeChoice({
    required this.start,
    required this.durationMinutes,
    required this.timezone,
  });

  /// Local date and time picked on the phone.
  final DateTime start;
  final int durationMinutes;

  /// IANA zone the student plans in (their profile time zone).
  final String timezone;

  DateTime get end => start.add(Duration(minutes: durationMinutes));

  /// The API wants an unambiguous instant: UTC ISO 8601, whole minutes.
  Map<String, Object> toJson() {
    final utc = DateTime.utc(
      start.toUtc().year,
      start.toUtc().month,
      start.toUtc().day,
      start.toUtc().hour,
      start.toUtc().minute,
    );
    return {
      'startsAt': utc.toIso8601String(),
      'durationMinutes': durationMinutes,
      'timezone': timezone,
    };
  }
}
