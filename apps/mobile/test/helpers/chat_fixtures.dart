/// JSON shaped exactly like the backend chat DTOs (apps/backend/src/modules/
/// chat/dto/chat.dto.ts) and Socket.IO event payloads (chat.service.ts).
library;

/// Same id as `userJson()` (the signed-in user of the app-level tests).
const meId = '01a2302e-0000-7000-8000-000000000001';
const otherId = '01900000-0000-7000-8000-000000000002';
const conversationId = '01900000-0000-7000-8000-0000000000c1';
const clientMessageId1 = '8f1c0000-0000-4000-8000-000000000001';

Map<String, dynamic> participantJson({
  String userId = otherId,
  String displayName = 'Maya F.',
  String? avatarUrl,
}) => {
  'userId': userId,
  'displayName': displayName,
  'avatarUrl': avatarUrl,
  'headline': null,
  'university': {'name': 'Northbridge University', 'shortName': 'NBU'},
};

Map<String, dynamic> messageJson({
  int seq = 1,
  String senderId = otherId,
  String body = 'Hello!',
  String createdAt = '2026-12-02T10:15:30.123Z',
  String? clientMessageId,
  String? status,
  String id = '',
}) => {
  'id': id.isEmpty ? 'msg-$seq' : id,
  'conversationId': conversationId,
  'seq': seq,
  'senderId': senderId,
  'body': body,
  'clientMessageId': clientMessageId,
  'createdAt': createdAt,
  'status': status,
};

Map<String, dynamic> conversationJson({
  int lastSeq = 3,
  int unreadCount = 1,
  int myLastReadSeq = 2,
  int otherLastReadSeq = 2,
  bool canSend = true,
  Map<String, dynamic>? lastMessage,
  bool withLastMessage = true,
  String? lastMessageAt = '2026-12-02T10:15:30.123Z',
}) => {
  'id': conversationId,
  'participant': participantJson(),
  'lastSeq': lastSeq,
  'lastMessage': withLastMessage
      ? (lastMessage ?? messageJson(seq: lastSeq))
      : null,
  'lastMessageAt': lastMessageAt,
  'unreadCount': unreadCount,
  'myLastReadSeq': myLastReadSeq,
  'otherLastReadSeq': otherLastReadSeq,
  'canSend': canSend,
  'createdAt': '2026-12-01T09:00:00.000Z',
};

Map<String, dynamic> messagePageJson({
  List<Map<String, dynamic>>? items,
  bool hasMore = false,
  int lastSeq = 2,
}) => {
  'items': items ?? [messageJson(seq: 1), messageJson(seq: 2)],
  'hasMore': hasMore,
  'lastSeq': lastSeq,
  'myLastReadSeq': 2,
  'otherLastReadSeq': 1,
  'canSend': true,
};

Map<String, dynamic> messageNewJson({int seq = 4, int unreadCount = 2}) => {
  'message': messageJson(seq: seq),
  'conversation': {
    'id': conversationId,
    'lastSeq': seq,
    'lastMessageAt': '2026-12-02T10:15:30.123Z',
    'unreadCount': unreadCount,
  },
};
