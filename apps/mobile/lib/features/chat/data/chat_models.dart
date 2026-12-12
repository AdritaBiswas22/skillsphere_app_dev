/// Data returned by the backend's chat endpoints and Socket.IO events.
/// Field names match apps/backend/src/modules/chat/dto/chat.dto.ts and the
/// event payloads in chat.service.ts / docs/CHAT_API.md.
///
/// Timestamps arrive as UTC ISO 8601 strings ("...Z") and are kept as UTC
/// instants here. Screens convert them with `.toLocal()` only for display.
library;

import '../../../core/utils/json.dart';
import '../../discovery/data/discovery_models.dart';
import '../../sessions/data/session_models.dart';

DateTime? _optionalDate(Map<String, dynamic> json, String key) =>
    json[key] == null ? null : requireDate(json, key);

/// SENT until the other student's read watermark reaches the message, then SEEN.
/// Only present on your own messages.
enum MessageStatus {
  sent('SENT'),
  seen('SEEN');

  const MessageStatus(this.apiValue);
  final String apiValue;

  static MessageStatus? fromApi(String? value) => switch (value) {
    'SENT' => MessageStatus.sent,
    'SEEN' => MessageStatus.seen,
    null => null,
    _ => throw FormatException('Unexpected message status "$value"'),
  };
}

/// One chat message (`MessageDto`).
class ChatMessage {
  const ChatMessage({
    required this.id,
    required this.conversationId,
    required this.seq,
    required this.senderId,
    required this.body,
    required this.createdAt,
    this.clientMessageId,
    this.status,
  });

  factory ChatMessage.fromJson(Map<String, dynamic> json) => ChatMessage(
    id: requireField<String>(json, 'id'),
    conversationId: requireField<String>(json, 'conversationId'),
    seq: requireField<int>(json, 'seq'),
    senderId: requireField<String>(json, 'senderId'),
    body: requireField<String>(json, 'body'),
    createdAt: requireDate(json, 'createdAt'),
    clientMessageId: optionalField<String>(json, 'clientMessageId'),
    status: MessageStatus.fromApi(optionalField<String>(json, 'status')),
  );

  final String id;
  final String conversationId;

  /// Position in the conversation: 1, 2, 3 ... (gap-free, defines the order).
  final int seq;
  final String senderId;
  final String body;

  /// Server time when the message was stored (UTC instant).
  final DateTime createdAt;

  /// Only on your own messages.
  final String? clientMessageId;

  /// Only on your own messages (computed by the server when it was returned).
  final MessageStatus? status;

  bool isFrom(String userId) => senderId == userId;
}

/// A conversation as the signed-in student sees it (`ConversationDto`).
class Conversation {
  const Conversation({
    required this.id,
    required this.participant,
    required this.lastSeq,
    required this.unreadCount,
    required this.myLastReadSeq,
    required this.otherLastReadSeq,
    required this.canSend,
    required this.createdAt,
    this.lastMessage,
    this.lastMessageAt,
  });

  factory Conversation.fromJson(Map<String, dynamic> json) => Conversation(
    id: requireField<String>(json, 'id'),
    participant: BookingParticipant.fromJson(requireMap(json, 'participant')),
    lastSeq: requireField<int>(json, 'lastSeq'),
    lastMessage: switch (optionalField<Map<String, dynamic>>(
      json,
      'lastMessage',
    )) {
      final Map<String, dynamic> m => ChatMessage.fromJson(m),
      null => null,
    },
    lastMessageAt: _optionalDate(json, 'lastMessageAt'),
    unreadCount: requireField<int>(json, 'unreadCount'),
    myLastReadSeq: requireField<int>(json, 'myLastReadSeq'),
    otherLastReadSeq: requireField<int>(json, 'otherLastReadSeq'),
    canSend: requireField<bool>(json, 'canSend'),
    createdAt: requireDate(json, 'createdAt'),
  );

  final String id;

  /// The other student (public card only).
  final BookingParticipant participant;

  /// Sequence number of the latest message (0 = none yet).
  final int lastSeq;
  final ChatMessage? lastMessage;
  final DateTime? lastMessageAt;

  /// Messages from the other student you have not read yet.
  final int unreadCount;
  final int myLastReadSeq;

  /// Your messages up to this seq have been seen by the other student.
  final int otherLastReadSeq;

  /// False when you are no longer linked by a request or session (the
  /// backend decides; history stays readable).
  final bool canSend;
  final DateTime createdAt;
}

/// `GET /conversations` (`ConversationPageDto`).
PageResult<Conversation> conversationPageFromJson(Map<String, dynamic> json) =>
    PageResult(
      items: requireMapList(json, 'items').map(Conversation.fromJson).toList(),
      page: requireField<int>(json, 'page'),
      totalPages: requireField<int>(json, 'totalPages'),
      total: requireField<int>(json, 'total'),
    );

/// `GET /conversations/:id/messages` (`MessagePageDto`). Items are always
/// oldest first; [hasMore] refers to the direction that was asked for.
class MessagePage {
  const MessagePage({
    required this.items,
    required this.hasMore,
    required this.lastSeq,
    required this.myLastReadSeq,
    required this.otherLastReadSeq,
    required this.canSend,
  });

  factory MessagePage.fromJson(Map<String, dynamic> json) => MessagePage(
    items: requireMapList(json, 'items').map(ChatMessage.fromJson).toList(),
    hasMore: requireField<bool>(json, 'hasMore'),
    lastSeq: requireField<int>(json, 'lastSeq'),
    myLastReadSeq: requireField<int>(json, 'myLastReadSeq'),
    otherLastReadSeq: requireField<int>(json, 'otherLastReadSeq'),
    canSend: requireField<bool>(json, 'canSend'),
  );

  final List<ChatMessage> items;
  final bool hasMore;
  final int lastSeq;
  final int myLastReadSeq;
  final int otherLastReadSeq;
  final bool canSend;
}

/// Result of sending (HTTP 201 body and the `message:send` acknowledgement).
class SendMessageResult {
  const SendMessageResult({required this.message, required this.duplicate});

  factory SendMessageResult.fromJson(Map<String, dynamic> json) =>
      SendMessageResult(
        message: ChatMessage.fromJson(requireMap(json, 'message')),
        duplicate: requireField<bool>(json, 'duplicate'),
      );

  final ChatMessage message;

  /// True when this clientMessageId was already stored: [message] is the
  /// original and nothing new was created.
  final bool duplicate;
}

/// My read position after marking as read (`ReadStateDto`; also inside the
/// `conversation:read` acknowledgement as `read`).
class ReadState {
  const ReadState({
    required this.conversationId,
    required this.lastReadSeq,
    required this.lastSeq,
    required this.unreadCount,
  });

  factory ReadState.fromJson(Map<String, dynamic> json) => ReadState(
    conversationId: requireField<String>(json, 'conversationId'),
    lastReadSeq: requireField<int>(json, 'lastReadSeq'),
    lastSeq: requireField<int>(json, 'lastSeq'),
    unreadCount: requireField<int>(json, 'unreadCount'),
  );

  final String conversationId;
  final int lastReadSeq;
  final int lastSeq;
  final int unreadCount;
}

/// `GET /conversations/unread-count` (`UnreadSummaryDto`).
class UnreadSummary {
  const UnreadSummary({required this.conversations, required this.messages});

  factory UnreadSummary.fromJson(Map<String, dynamic> json) => UnreadSummary(
    conversations: requireField<int>(json, 'conversations'),
    messages: requireField<int>(json, 'messages'),
  );

  /// Conversations with at least one unread message.
  final int conversations;

  /// Unread messages across all conversations.
  final int messages;

  static const zero = UnreadSummary(conversations: 0, messages: 0);
}

// ─────────────────────────────── socket events ───────────────────────────────

/// A server -> client event on the `/chat` namespace.
sealed class ChatServerEvent {
  const ChatServerEvent();
}

/// `message:new`: a message in one of my conversations (including my own,
/// sent from another device). [unreadCount] is computed for me.
final class MessageNewEvent extends ChatServerEvent {
  const MessageNewEvent({
    required this.message,
    required this.conversationId,
    required this.lastSeq,
    required this.lastMessageAt,
    required this.unreadCount,
  });

  factory MessageNewEvent.fromJson(Map<String, dynamic> json) {
    final conversation = requireMap(json, 'conversation');
    return MessageNewEvent(
      message: ChatMessage.fromJson(requireMap(json, 'message')),
      conversationId: requireField<String>(conversation, 'id'),
      lastSeq: requireField<int>(conversation, 'lastSeq'),
      lastMessageAt: requireDate(conversation, 'lastMessageAt'),
      unreadCount: requireField<int>(conversation, 'unreadCount'),
    );
  }

  final ChatMessage message;
  final String conversationId;
  final int lastSeq;
  final DateTime lastMessageAt;
  final int unreadCount;
}

/// `conversation:read`: [userId]'s read watermark moved forward to
/// [lastReadSeq]. When it is the other student, my messages up to it are SEEN;
/// when it is me (another device), my unread count went down.
final class ReadUpdatedEvent extends ChatServerEvent {
  const ReadUpdatedEvent({
    required this.conversationId,
    required this.userId,
    required this.lastReadSeq,
  });

  factory ReadUpdatedEvent.fromJson(Map<String, dynamic> json) =>
      ReadUpdatedEvent(
        conversationId: requireField<String>(json, 'conversationId'),
        userId: requireField<String>(json, 'userId'),
        lastReadSeq: requireField<int>(json, 'lastReadSeq'),
      );

  final String conversationId;
  final String userId;
  final int lastReadSeq;
}

/// `notification:new`, or this device changed its notifications itself: the
/// notification centre and its badge load the latest state from the server.
final class NotificationsChangedEvent extends ChatServerEvent {
  const NotificationsChangedEvent();
}

/// `bookings:changed`: another student changed one of my learning requests or
/// sessions (sent, withdrew, answered, moved, cancelled or completed it).
final class BookingsChangedEvent extends ChatServerEvent {
  const BookingsChangedEvent();
}

/// `chat:error`: sent just before the server closes the socket
/// (ACCESS_TOKEN_EXPIRED or SESSION_REVOKED).
final class ChatErrorEvent extends ChatServerEvent {
  const ChatErrorEvent({required this.code, required this.message});

  factory ChatErrorEvent.fromJson(Map<String, dynamic> json) => ChatErrorEvent(
    code: requireField<String>(json, 'code'),
    message: requireField<String>(json, 'message'),
  );

  final String code;
  final String message;
}
