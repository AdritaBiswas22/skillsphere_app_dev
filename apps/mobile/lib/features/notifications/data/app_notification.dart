import '../../../core/utils/json.dart';

/// What happened (`NotificationType` in the backend). [entity] is what its
/// `entityId` refers to, so it decides which screen a tap opens.
enum NotificationType {
  learningRequestReceived(
    'LEARNING_REQUEST_RECEIVED',
    NotificationEntity.learningRequest,
  ),
  learningRequestAccepted(
    'LEARNING_REQUEST_ACCEPTED',
    NotificationEntity.learningRequest,
  ),
  learningRequestDeclined(
    'LEARNING_REQUEST_DECLINED',
    NotificationEntity.learningRequest,
  ),
  sessionBooked('SESSION_BOOKED', NotificationEntity.session),
  sessionCancelled('SESSION_CANCELLED', NotificationEntity.session),
  sessionReminder('SESSION_REMINDER', NotificationEntity.session),
  sessionReschedule('SESSION_RESCHEDULE', NotificationEntity.session),
  sessionCompletion('SESSION_COMPLETION', NotificationEntity.session),
  sessionDispute('SESSION_DISPUTE', NotificationEntity.session),
  sessionDisputeResolved(
    'SESSION_DISPUTE_RESOLVED',
    NotificationEntity.session,
  ),
  chatMessage('CHAT_MESSAGE', NotificationEntity.conversation),

  /// A type this version of the app doesn't know yet: shown, opens nothing.
  other('', null);

  const NotificationType(this.apiValue, this.entity);

  final String apiValue;
  final NotificationEntity? entity;

  static NotificationType parse(String? value) => values.firstWhere(
    (type) => type.apiValue == value,
    orElse: () => NotificationType.other,
  );
}

enum NotificationEntity { learningRequest, session, conversation }

/// One entry in the notification centre (`NotificationDto`).
class AppNotification {
  const AppNotification({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    required this.entityId,
    required this.isRead,
    required this.createdAt,
  });

  factory AppNotification.fromJson(Map<String, dynamic> json) =>
      AppNotification(
        id: requireField<String>(json, 'id'),
        type: NotificationType.parse(requireField<String>(json, 'type')),
        title: requireField<String>(json, 'title'),
        body: requireField<String>(json, 'body'),
        entityId: requireField<String>(json, 'entityId'),
        isRead: requireField<bool>(json, 'isRead'),
        createdAt: requireDate(json, 'createdAt'),
      );

  final String id;
  final NotificationType type;
  final String title;
  final String body;
  final String entityId;
  final bool isRead;
  final DateTime createdAt;

  AppNotification asRead() => AppNotification(
    id: id,
    type: type,
    title: title,
    body: body,
    entityId: entityId,
    isRead: true,
    createdAt: createdAt,
  );
}
