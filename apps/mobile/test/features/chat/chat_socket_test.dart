import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/config/app_config.dart';
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/core/network/dio_client.dart';
import 'package:skillsphere/core/network/token_refresher.dart';
import 'package:skillsphere/features/chat/data/chat_models.dart';
import 'package:skillsphere/features/chat/data/chat_socket.dart';

import '../../helpers/chat_fakes.dart';
import '../../helpers/chat_fixtures.dart';
import '../../helpers/fakes.dart';

void main() {
  late InMemoryTokenStorage storage;
  late FakeHttpAdapter refreshApi;
  late FakeResponse Function(RecordedRequest) refreshResponse;
  late int signOuts;
  late ChatSocket socket;
  FakeTransport? transport;

  ChatSocket build({Duration ackTimeout = const Duration(seconds: 10)}) {
    final refresher = TokenRefresher(
      storage: storage,
      refreshDio: createBaseDio(
        AppConfig(apiBaseUrl: 'http://test.local/api/v1'),
        adapter: refreshApi,
        enableLogging: false,
      ),
      onSessionExpired: () => signOuts++,
    );
    return ChatSocket(
      url: 'http://test.local/chat',
      storage: storage,
      refresher: refresher,
      onSessionEnded: () => signOuts++,
      ackTimeout: ackTimeout,
      transportFactory:
          ({required url, required readToken, required callbacks}) =>
              transport = FakeTransport(
                url: url,
                readToken: readToken,
                callbacks: callbacks,
              ),
    );
  }

  Future<void> settle() =>
      Future<void>.delayed(const Duration(milliseconds: 20));

  /// Waits (up to 2 s) until [condition] holds: async token reads and the
  /// refresh request finish at their own pace.
  Future<void> until(bool Function() condition) async {
    for (var i = 0; i < 200 && !condition(); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 10));
    }
  }

  setUp(() {
    storage = InMemoryTokenStorage(
      accessToken: accessToken1,
      refreshToken: refreshToken1,
    );
    refreshResponse = (_) =>
        FakeResponse(200, tokenPairJson(accessToken2, refreshToken2));
    refreshApi = FakeHttpAdapter((r) => refreshResponse(r));
    signOuts = 0;
    transport = null;
    socket = build();
  });

  tearDown(() => socket.dispose());

  Future<FakeTransport> connected() async {
    await socket.connect();
    transport!.accept();
    return transport!;
  }

  group('connecting', () {
    test('does nothing while signed out (no token)', () async {
      storage.accessToken = null;
      await socket.connect();
      expect(transport, isNull);
      expect(socket.state, ChatConnectionState.disconnected);
    });

    test(
      'connects to the given /chat URL and sends the stored token',
      () async {
        final states = <ChatConnectionState>[];
        socket.states.listen(states.add);
        await socket.connect();
        await settle();
        expect(transport!.url, 'http://test.local/chat');
        expect(transport!.handshakeTokens, [accessToken1]);
        transport!.accept();
        await settle();
        expect(socket.isConnected, isTrue);
        expect(states.map((s) => s.status), [
          ChatConnectionStatus.connecting,
          ChatConnectionStatus.connected,
        ]);
      },
    );

    test(
      'a second connect() while connecting or connected creates nothing new',
      () async {
        await socket.connect();
        await socket.connect();
        transport!.accept();
        await socket.connect();
        expect(transport!.connects, 1);
      },
    );

    test(
      'network drops report "connecting" (the client reconnects itself)',
      () async {
        final t = await connected();
        t.drop('transport close');
        expect(socket.state.status, ChatConnectionStatus.connecting);
        expect(socket.state.errorCode, ChatConnectionState.networkError);
        t.networkError();
        expect(socket.state.status, ChatConnectionStatus.connecting);
        t.accept();
        expect(socket.state.isConnected, isTrue);
      },
    );

    test('disconnect() and dispose() close the transport', () async {
      final t = await connected();
      socket.disconnect();
      expect(t.disconnects, 1);
      expect(socket.state, ChatConnectionState.disconnected);
      await socket.dispose();
      expect(t.disposed, isTrue);
      await expectLater(
        socket.sendMessage(
          conversationId: conversationId,
          body: 'x',
          clientMessageId: clientMessageId1,
        ),
        throwsA(
          isA<ApiException>().having(
            (e) => e.code,
            'code',
            'CHAT_NOT_CONNECTED',
          ),
        ),
      );
    });

    test(
      'a refused connection (e.g. 5 already open) is reported and not retried',
      () async {
        await socket.connect();
        transport!.reject('TOO_MANY_CONNECTIONS');
        expect(socket.state.status, ChatConnectionStatus.disconnected);
        expect(socket.state.errorCode, 'TOO_MANY_CONNECTIONS');
        await settle();
        expect(transport!.connects, 1);
        expect(refreshApi.requests, isEmpty);
      },
    );
  });

  group('server events', () {
    test(
      'message:new, conversation:read and chat:error reach listeners',
      () async {
        final t = await connected();
        final events = <ChatServerEvent>[];
        socket.events.listen(events.add);
        t.push('message:new', messageNewJson(seq: 5));
        t.push('conversation:read', {
          'conversationId': conversationId,
          'userId': otherId,
          'lastReadSeq': 5,
        });
        t.push('typing', {'x': 1}); // unknown: ignored
        t.push('message:new', {'broken': true}); // malformed: ignored
        await settle();
        expect(events, hasLength(2));
        expect((events[0] as MessageNewEvent).message.seq, 5);
        expect((events[1] as ReadUpdatedEvent).userId, otherId);
      },
    );
  });

  group('acknowledgements', () {
    test('message:send resolves with the stored message', () async {
      final t = await connected();
      final future = socket.sendMessage(
        conversationId: conversationId,
        body: 'Hi',
        clientMessageId: clientMessageId1,
      );
      final sent = t.emitted.single;
      expect(sent.event, 'message:send');
      expect(sent.payload, {
        'conversationId': conversationId,
        'body': 'Hi',
        'clientMessageId': clientMessageId1,
      });
      sent.ack({
        'ok': true,
        'message': messageJson(
          seq: 3,
          senderId: meId,
          clientMessageId: clientMessageId1,
          status: 'SENT',
        ),
        'duplicate': false,
      });
      final result = await future;
      expect(result.message.seq, 3);
      expect(result.duplicate, isFalse);
    });

    test('conversation:read resolves with my read position', () async {
      final t = await connected();
      final future = socket.markRead(conversationId, 7);
      expect(t.emitted.single.event, 'conversation:read');
      expect(t.emitted.single.payload, {
        'conversationId': conversationId,
        'seq': 7,
      });
      t.emitted.single.ack({
        'ok': true,
        'read': {
          'conversationId': conversationId,
          'lastReadSeq': 7,
          'lastSeq': 8,
          'unreadCount': 1,
        },
      });
      expect((await future).unreadCount, 1);
    });

    test(
      'a failed acknowledgement is an ApiException with the server code',
      () async {
        final t = await connected();
        final cases = {
          403: 'CONVERSATION_READ_ONLY',
          404: 'CONVERSATION_NOT_FOUND',
          429: 'RATE_LIMITED',
          500: 'INTERNAL_ERROR',
        };
        for (final MapEntry(key: status, value: code) in cases.entries) {
          final future = socket.sendMessage(
            conversationId: conversationId,
            body: 'x',
            clientMessageId: clientMessageId1,
          );
          t.emitted.last.ack({
            'ok': false,
            'error': {
              'statusCode': status,
              'code': code,
              'message': 'msg $code',
              if (status == 429) 'retryAfterMs': 4000,
            },
          });
          await expectLater(
            future,
            throwsA(
              isA<ApiException>()
                  .having((e) => e.code, 'code', code)
                  .having((e) => e.statusCode, 'status', status),
            ),
          );
        }
        final validation = socket.sendMessage(
          conversationId: conversationId,
          body: '',
          clientMessageId: 'x',
        );
        t.emitted.last.ack({
          'ok': false,
          'error': {
            'statusCode': 400,
            'code': 'VALIDATION_FAILED',
            'message': [
              'body must not be blank',
              'clientMessageId must be a UUID',
            ],
          },
        });
        await expectLater(
          validation,
          throwsA(
            isA<ApiException>().having(
              (e) => e.details,
              'details',
              hasLength(2),
            ),
          ),
        );
      },
    );

    test(
      'a missing acknowledgement times out; a late one is ignored',
      () async {
        await socket.dispose();
        socket = build(ackTimeout: const Duration(milliseconds: 50));
        final t = await connected();
        final future = socket.sendMessage(
          conversationId: conversationId,
          body: 'x',
          clientMessageId: clientMessageId1,
        );
        await expectLater(
          future,
          throwsA(
            isA<ApiException>()
                .having((e) => e.code, 'code', 'CHAT_ACK_TIMEOUT')
                .having((e) => e.type, 'type', ApiErrorType.timeout),
          ),
        );
        t.emitted.single.ack({
          'ok': true,
          'message': messageJson(),
          'duplicate': false,
        }); // no crash
      },
    );

    test(
      'sending while not connected fails at once (caller can use HTTP)',
      () async {
        await socket.connect(); // still connecting
        await expectLater(
          socket.markRead(conversationId, 1),
          throwsA(
            isA<ApiException>().having(
              (e) => e.code,
              'code',
              'CHAT_NOT_CONNECTED',
            ),
          ),
        );
        expect(transport!.emitted, isEmpty);
      },
    );

    test(
      'an unreadable acknowledgement is an "unexpected response" error',
      () async {
        final t = await connected();
        final future = socket.sendMessage(
          conversationId: conversationId,
          body: 'x',
          clientMessageId: clientMessageId1,
        );
        t.emitted.single.ack('nonsense');
        await expectLater(
          future,
          throwsA(
            isA<ApiException>().having(
              (e) => e.type,
              'type',
              ApiErrorType.unknown,
            ),
          ),
        );
      },
    );
  });

  group('tokens', () {
    test('an expired token is refreshed once and the socket reconnects with the new one', () async {
      await socket.connect();
      await settle();
      transport!.reject('ACCESS_TOKEN_EXPIRED');
      await until(() => transport!.handshakeTokens.length == 2);
      expect(
        refreshApi.requests.where((r) => r.path == '/auth/refresh'),
        hasLength(1),
      );
      expect(storage.accessToken, accessToken2);
      expect(transport!.connects, 2);
      expect(transport!.handshakeTokens, [accessToken1, accessToken2]);
      transport!.accept();
      expect(socket.isConnected, isTrue);
      expect(signOuts, 0);
    });

    test('the server closing at token expiry (chat:error) also refreshes and reconnects', () async {
      final t = await connected();
      t.push('chat:error', {
        'code': 'ACCESS_TOKEN_EXPIRED',
        'message': 'expired',
      });
      t.drop('io server disconnect');
      expect(
        socket.state.status,
        ChatConnectionStatus.connecting,
      ); // not "disconnected"
      await until(() => t.handshakeTokens.length == 2);
      expect(refreshApi.requests, hasLength(1));
      expect(t.connects, 2);
      expect(t.handshakeTokens.last, accessToken2);
    });

    test('several expiry signals at once cause ONE refresh request', () async {
      final t = await connected();
      t.push('chat:error', {
        'code': 'ACCESS_TOKEN_EXPIRED',
        'message': 'expired',
      });
      t.reject('ACCESS_TOKEN_EXPIRED');
      t.reject('INVALID_ACCESS_TOKEN');
      await until(() => t.handshakeTokens.length == 2);
      await settle();
      expect(refreshApi.requests, hasLength(1));
      expect(t.connects, 2);
    });

    test(
      'a token rejected again after refreshing stops (no reconnect loop)',
      () async {
        await socket.connect();
        transport!.reject('ACCESS_TOKEN_EXPIRED');
        await until(() => transport!.handshakeTokens.length == 2);
        transport!.reject('INVALID_ACCESS_TOKEN');
        await settle();
        expect(refreshApi.requests, hasLength(1));
        expect(transport!.connects, 2);
        expect(socket.state.status, ChatConnectionStatus.disconnected);
        expect(socket.state.errorCode, 'INVALID_ACCESS_TOKEN');
      },
    );

    test(
      'a rejected refresh signs out through the existing refresher',
      () async {
        refreshResponse = (_) =>
            const FakeResponse(401, {'code': 'INVALID_REFRESH_TOKEN'});
        await socket.connect();
        transport!.reject('ACCESS_TOKEN_EXPIRED');
        await until(() => signOuts == 1);
        expect(signOuts, 1); // TokenRefresher.onSessionExpired
        expect(storage.accessToken, isNull);
        expect(socket.state.errorCode, 'SESSION_REVOKED');
        expect(transport!.connects, 1);
      },
    );

    test('offline during the refresh keeps the tokens and waits for the next connect()', () async {
      refreshResponse = (_) => const FakeResponse.offline();
      await socket.connect();
      transport!.reject('ACCESS_TOKEN_EXPIRED');
      await until(
        () => socket.state.errorCode == ChatConnectionState.networkError,
      );
      expect(signOuts, 0);
      expect(storage.accessToken, accessToken1);
      expect(socket.state.errorCode, ChatConnectionState.networkError);
      expect(socket.state.status, ChatConnectionStatus.disconnected);
    });

    test(
      'a revoked session (handshake or chat:error) signs the user out',
      () async {
        await socket.connect();
        transport!.reject('SESSION_REVOKED');
        expect(signOuts, 1);
        expect(socket.state.errorCode, 'SESSION_REVOKED');
        expect(refreshApi.requests, isEmpty);

        await socket.connect();
        transport!.accept();
        transport!.push('chat:error', {
          'code': 'SESSION_REVOKED',
          'message': 'ended',
        });
        expect(signOuts, 2);
        expect(socket.state.status, ChatConnectionStatus.disconnected);
      },
    );
  });

  group('real socket_io_client configuration (no network)', () {
    test(
      'server-root /chat namespace, /socket.io path, websocket, manual connect',
      () async {
        String? sentToken;
        final real = SocketIoChatTransport(
          url: ChatSocketProtocol.url(
            AppConfig(apiBaseUrl: 'http://10.0.2.2:3000/api/v1').serverOrigin,
          ),
          readToken: () async => accessToken1,
          callbacks: ChatTransportCallbacks(
            onConnect: () {},
            onDisconnect: (_) {},
            onConnectError: (_) {},
            onEvent: (_, _) {},
          ),
        );
        addTearDown(real.dispose);
        final options = real.socket.io.options!;
        expect(real.socket.io.uri, 'http://10.0.2.2:3000/chat');
        expect(real.socket.nsp, '/chat');
        expect(options['path'], '/socket.io');
        expect(options['transports'], ['websocket']);
        expect(options['autoConnect'], isFalse);
        expect(options['forceNew'], isTrue);
        // enableReconnection() removes the key: reconnecting is the default.
        expect(real.socket.io.reconnection, isTrue);
        expect(real.isConnected, isFalse);

        // The handshake auth is computed per connection attempt.
        final auth = real.socket.auth as Function;
        final sent = Completer<Map<dynamic, dynamic>>();
        auth((Map data) => sent.complete(data));
        sentToken = (await sent.future)['token'] as String?;
        expect(sentToken, accessToken1);
      },
    );
  });
}
