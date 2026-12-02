import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/features/chat/data/chat_repository.dart';

import '../../helpers/chat_fixtures.dart';
import '../../helpers/fakes.dart';
import '../../helpers/test_container.dart';

void main() {
  late FakeHttpAdapter api;
  late ChatRepository repository;
  FakeResponse Function(RecordedRequest request) respond = (_) =>
      const FakeResponse(500);

  setUp(() {
    api = FakeHttpAdapter((request) => respond(request));
    final container = ProviderContainer(
      overrides: fakeOverrides(
        storage: InMemoryTokenStorage(
          accessToken: accessToken1,
          refreshToken: refreshToken1,
        ),
        adapter: api,
      ),
    );
    addTearDown(container.dispose);
    repository = container.read(chatRepositoryProvider);
  });

  RecordedRequest only() => api.requests.single;

  group('paths, parameters and parsing', () {
    test(
      'lists conversations (page + page size) with the access token',
      () async {
        respond = (_) => FakeResponse(200, {
          'items': [conversationJson()],
          'page': 2,
          'pageSize': 20,
          'total': 21,
          'totalPages': 2,
        });
        final page = await repository.listConversations(page: 2);
        expect(only().method, 'GET');
        expect(only().path, '/conversations');
        expect(only().query, {'page': 2, 'pageSize': 20});
        expect(only().authorization, 'Bearer $accessToken1');
        expect(page.items.single.participant.displayName, 'Maya F.');
        expect(page.totalPages, 2);
      },
    );

    test('reads the unread totals', () async {
      respond = (_) =>
          const FakeResponse(200, {'conversations': 2, 'messages': 5});
      final unread = await repository.unreadCount();
      expect(only().path, '/conversations/unread-count');
      expect([unread.conversations, unread.messages], [2, 5]);
    });

    test('opens a conversation with participantId', () async {
      respond = (_) => FakeResponse(200, conversationJson());
      final c = await repository.openConversation(otherId);
      expect(only().method, 'POST');
      expect(only().path, '/conversations');
      expect(only().data, {'participantId': otherId});
      expect(c.id, conversationId);
    });

    test('gets one conversation', () async {
      respond = (_) => FakeResponse(200, conversationJson());
      await repository.getConversation(conversationId);
      expect(only().path, '/conversations/$conversationId');
    });

    test(
      'pages history: latest, older (beforeSeq) and newer (afterSeq)',
      () async {
        respond = (_) => FakeResponse(200, messagePageJson());
        final latest = await repository.messages(conversationId);
        await repository.messages(conversationId, beforeSeq: 31);
        await repository.messages(conversationId, afterSeq: 12, limit: 10);
        expect(api.requests.map((r) => r.path).toSet(), {
          '/conversations/$conversationId/messages',
        });
        expect(api.requests[0].query, {'limit': 30});
        expect(api.requests[1].query, {'beforeSeq': 31, 'limit': 30});
        expect(api.requests[2].query, {'afterSeq': 12, 'limit': 10});
        expect(latest.items.map((m) => m.seq), [1, 2]);
      },
    );

    test('sends a message with body and clientMessageId', () async {
      respond = (_) => FakeResponse(201, {
        'message': messageJson(
          seq: 9,
          senderId: meId,
          clientMessageId: clientMessageId1,
          status: 'SENT',
        ),
        'duplicate': false,
      });
      final result = await repository.sendMessage(
        conversationId,
        body: 'Hello',
        clientMessageId: clientMessageId1,
      );
      expect(only().method, 'POST');
      expect(only().path, '/conversations/$conversationId/messages');
      expect(only().data, {
        'body': 'Hello',
        'clientMessageId': clientMessageId1,
      });
      expect(result.message.seq, 9);
      expect(result.duplicate, isFalse);
    });

    test('marks read with seq', () async {
      respond = (_) => const FakeResponse(200, {
        'conversationId': conversationId,
        'lastReadSeq': 9,
        'lastSeq': 9,
        'unreadCount': 0,
      });
      final read = await repository.markRead(conversationId, 9);
      expect(only().method, 'POST');
      expect(only().path, '/conversations/$conversationId/read');
      expect(only().data, {'seq': 9});
      expect(read.unreadCount, 0);
    });
  });

  group('errors become ApiException with the backend code', () {
    Future<ApiException> failure(Future<Object?> Function() call) async {
      try {
        await call();
      } on ApiException catch (e) {
        return e;
      }
      fail('expected an ApiException');
    }

    test(
      '403 CHAT_NOT_ALLOWED when opening a chat with an unrelated student',
      () async {
        respond = (_) => const FakeResponse(403, {
          'statusCode': 403,
          'error': 'Forbidden',
          'code': 'CHAT_NOT_ALLOWED',
          'message': 'You can chat with a student once you share a request.',
        });
        final e = await failure(() => repository.openConversation(otherId));
        expect(e.type, ApiErrorType.forbidden);
        expect(e.code, 'CHAT_NOT_ALLOWED');
        expect(e.message, startsWith('You can chat'));
      },
    );

    test(
      '403 CONVERSATION_READ_ONLY, 404, 409 and 429 keep their codes',
      () async {
        final cases = <int, String>{
          403: 'CONVERSATION_READ_ONLY',
          404: 'CONVERSATION_NOT_FOUND',
          409: 'CLIENT_MESSAGE_ID_CONFLICT',
          429: 'RATE_LIMITED',
        };
        for (final MapEntry(key: status, value: code) in cases.entries) {
          respond = (_) => FakeResponse(status, {
            'statusCode': status,
            'code': code,
            'message': 'msg $code',
          });
          final e = await failure(
            () => repository.sendMessage(
              conversationId,
              body: 'x',
              clientMessageId: clientMessageId1,
            ),
          );
          expect(e.code, code);
          expect(e.statusCode, status);
        }
      },
    );

    test('validation errors keep every message', () async {
      respond = (_) => const FakeResponse(400, {
        'statusCode': 400,
        'message': ['body must not be blank', 'clientMessageId must be a UUID'],
      });
      final e = await failure(
        () => repository.sendMessage(
          conversationId,
          body: ' ',
          clientMessageId: 'x',
        ),
      );
      expect(e.type, ApiErrorType.validation);
      expect(e.details, hasLength(2));
    });

    test('offline and unexpected responses', () async {
      respond = (_) => const FakeResponse.offline();
      expect(
        (await failure(repository.unreadCount)).type,
        ApiErrorType.network,
      );

      respond = (_) => const FakeResponse(200, {'conversations': 'two'});
      expect(
        (await failure(repository.unreadCount)).type,
        ApiErrorType.unknown,
      );
    });
  });
}
