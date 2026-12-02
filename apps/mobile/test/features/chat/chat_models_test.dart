import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/config/app_config.dart';
import 'package:skillsphere/features/chat/data/chat_models.dart';
import 'package:skillsphere/features/chat/data/chat_socket.dart';

import '../../helpers/chat_fixtures.dart';

void main() {
  group('ChatMessage', () {
    test('parses every field of a received message', () {
      final m = ChatMessage.fromJson(messageJson(seq: 7, body: 'Hi there'));
      expect(m.id, 'msg-7');
      expect(m.conversationId, conversationId);
      expect(m.seq, 7);
      expect(m.senderId, otherId);
      expect(m.body, 'Hi there');
      expect(m.clientMessageId, isNull); // only on my own messages
      expect(m.status, isNull);
      expect(m.isFrom(otherId), isTrue);
    });

    test('parses my own message with clientMessageId and status', () {
      final sent = ChatMessage.fromJson(
        messageJson(
          senderId: meId,
          clientMessageId: clientMessageId1,
          status: 'SENT',
        ),
      );
      expect(sent.clientMessageId, clientMessageId1);
      expect(sent.status, MessageStatus.sent);
      expect(
        ChatMessage.fromJson(messageJson(senderId: meId, status: 'SEEN'))
            .status,
        MessageStatus.seen,
      );
    });

    test(
      'keeps the server time as the exact UTC instant (no manual offset)',
      () {
        final m = ChatMessage.fromJson(
          messageJson(createdAt: '2026-12-02T10:15:30.123Z'),
        );
        expect(m.createdAt.isUtc, isTrue);
        expect(m.createdAt, DateTime.utc(2026, 12, 2, 10, 15, 30, 123));
        // Display code converts with toLocal(): same instant, local wall time.
        expect(m.createdAt.toLocal().isAtSameMomentAs(m.createdAt), isTrue);
      },
    );

    test('rejects malformed messages instead of guessing', () {
      expect(
        () => ChatMessage.fromJson({...messageJson(), 'seq': '1'}),
        throwsFormatException,
      );
      expect(
        () => ChatMessage.fromJson({...messageJson(), 'status': 'READ'}),
        throwsFormatException,
      );
      expect(
        () => ChatMessage.fromJson({...messageJson(), 'createdAt': 'soon'}),
        throwsFormatException,
      );
    });
  });

  group('Conversation', () {
    test('parses a conversation with its last message', () {
      final c = Conversation.fromJson(conversationJson());
      expect(c.id, conversationId);
      expect(c.participant.userId, otherId);
      expect(c.participant.displayName, 'Maya F.');
      expect(c.participant.university?.shortName, 'NBU');
      expect(c.lastSeq, 3);
      expect(c.lastMessage?.seq, 3);
      expect(c.lastMessageAt, DateTime.utc(2026, 12, 2, 10, 15, 30, 123));
      expect(c.unreadCount, 1);
      expect(c.myLastReadSeq, 2);
      expect(c.otherLastReadSeq, 2);
      expect(c.canSend, isTrue);
      expect(c.createdAt.isUtc, isTrue);
    });

    test('handles a new, empty, read-only conversation (nullable fields)', () {
      final c = Conversation.fromJson(
        conversationJson(
          lastSeq: 0,
          unreadCount: 0,
          myLastReadSeq: 0,
          otherLastReadSeq: 0,
          canSend: false,
          withLastMessage: false,
          lastMessageAt: null,
        ),
      );
      expect(c.lastMessage, isNull);
      expect(c.lastMessageAt, isNull);
      expect(c.participant.avatarUrl, isNull);
      expect(c.participant.headline, isNull);
      expect(c.canSend, isFalse);
    });

    test('parses the conversation list page', () {
      final page = conversationPageFromJson({
        'items': [conversationJson()],
        'page': 1,
        'pageSize': 20,
        'total': 1,
        'totalPages': 1,
      });
      expect(page.items.single.id, conversationId);
      expect(page.total, 1);
      expect(page.totalPages, 1);
    });
  });

  test('MessagePage, SendMessageResult, ReadState and UnreadSummary parse', () {
    final page = MessagePage.fromJson(messagePageJson(hasMore: true));
    expect(page.items.map((m) => m.seq), [1, 2]);
    expect(page.hasMore, isTrue);
    expect(page.lastSeq, 2);
    expect(page.otherLastReadSeq, 1);
    expect(page.canSend, isTrue);

    final sent = SendMessageResult.fromJson({
      'message': messageJson(senderId: meId, clientMessageId: clientMessageId1),
      'duplicate': true,
    });
    expect(sent.duplicate, isTrue);
    expect(sent.message.clientMessageId, clientMessageId1);

    final read = ReadState.fromJson({
      'conversationId': conversationId,
      'lastReadSeq': 5,
      'lastSeq': 6,
      'unreadCount': 1,
    });
    expect([read.lastReadSeq, read.lastSeq, read.unreadCount], [5, 6, 1]);

    final unread = UnreadSummary.fromJson({'conversations': 2, 'messages': 7});
    expect([unread.conversations, unread.messages], [2, 7]);
  });

  group('socket events', () {
    test('message:new carries the message and my per-conversation state', () {
      final event = parseChatServerEvent('message:new', messageNewJson());
      expect(event, isA<MessageNewEvent>());
      final e = event! as MessageNewEvent;
      expect(e.message.seq, 4);
      expect(e.conversationId, conversationId);
      expect(e.lastSeq, 4);
      expect(e.unreadCount, 2);
      expect(e.lastMessageAt.isUtc, isTrue);
    });

    test('conversation:read and chat:error parse', () {
      final read = parseChatServerEvent('conversation:read', {
        'conversationId': conversationId,
        'userId': otherId,
        'lastReadSeq': 3,
      });
      expect(read, isA<ReadUpdatedEvent>());
      expect((read! as ReadUpdatedEvent).lastReadSeq, 3);

      final error = parseChatServerEvent('chat:error', {
        'code': 'ACCESS_TOKEN_EXPIRED',
        'message': 'Your access token expired.',
      });
      expect((error! as ChatErrorEvent).code, 'ACCESS_TOKEN_EXPIRED');
    });

    test('unknown or malformed events are ignored, never thrown', () {
      expect(parseChatServerEvent('typing', {'a': 1}), isNull);
      expect(parseChatServerEvent('message:new', 'text'), isNull);
      expect(parseChatServerEvent('message:new', {'message': 1}), isNull);
      expect(parseChatServerEvent('conversation:read', null), isNull);
    });

    test('connect_error codes come from the handshake rejection data', () {
      expect(
        connectErrorCode({
          'message': 'Invalid access token.',
          'data': {'code': 'INVALID_ACCESS_TOKEN', 'message': 'x'},
        }),
        'INVALID_ACCESS_TOKEN',
      );
      expect(
        connectErrorCode({'code': 'TOO_MANY_CONNECTIONS'}),
        'TOO_MANY_CONNECTIONS',
      );
      expect(connectErrorCode('SocketException: Connection refused'), isNull);
      expect(connectErrorCode(null), isNull);
    });
  });

  group('socket address', () {
    test('is the server root + /chat, never under /api/v1', () {
      final config = AppConfig(apiBaseUrl: 'http://10.0.2.2:3000/api/v1');
      expect(config.serverOrigin, 'http://10.0.2.2:3000');
      expect(
        ChatSocketProtocol.url(config.serverOrigin),
        'http://10.0.2.2:3000/chat',
      );
    });

    test('keeps https and drops the default port, path and slashes', () {
      expect(
        AppConfig(apiBaseUrl: 'https://api.skillsphere.example/api/v1/')
            .serverOrigin,
        'https://api.skillsphere.example',
      );
      expect(
        AppConfig(apiBaseUrl: 'http://localhost:8080/api/v1').serverOrigin,
        'http://localhost:8080',
      );
    });
  });
}
