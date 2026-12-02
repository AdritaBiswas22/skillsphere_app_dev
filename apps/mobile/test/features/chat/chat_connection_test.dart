import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart' show AppLifecycleState;
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';
import 'package:skillsphere/features/chat/application/chat_connection.dart';
import 'package:skillsphere/features/chat/application/chat_thread_controller.dart';
import 'package:skillsphere/features/chat/application/conversations_controller.dart';
import 'package:skillsphere/features/chat/data/chat_models.dart';
import 'package:skillsphere/features/chat/data/chat_socket.dart';

import '../../helpers/chat_fakes.dart';
import '../../helpers/chat_fixtures.dart';
import '../../helpers/chat_harness.dart';
import '../../helpers/fakes.dart';
import '../../helpers/test_container.dart';

void main() {
  group('with the real sign-in flow', () {
    late TransportRecorder transports;
    late ProviderContainer container;
    late InMemoryTokenStorage storage;

    setUp(() {
      transports = TransportRecorder();
      storage = InMemoryTokenStorage(
        accessToken: accessToken1,
        refreshToken: refreshToken1,
      );
      final adapter = FakeHttpAdapter((request) {
        if (request.path == '/auth/me') return FakeResponse(200, userJson());
        if (request.path == '/auth/logout') return const FakeResponse(204);
        return const FakeResponse(404);
      });
      container = ProviderContainer(
        overrides: fakeOverrides(
          storage: storage,
          adapter: adapter,
          chatTransportFactory: transports.create,
        ),
      );
      addTearDown(container.dispose);
      container.listen(chatConnectionProvider, (_, _) {}); // like app.dart
    });

    test(
      'connects once the session is confirmed, disconnects on sign-out',
      () async {
        expect(transports.created, isEmpty); // still checking the session
        expect(await settledAuthState(container), isA<Authenticated>());
        await until(() => transports.created.isNotEmpty);
        final transport = transports.last;
        expect(
          transport.url,
          'http://test.local/chat',
        ); // server root, not /api/v1
        expect(transport.connects, 1);
        await until(() => transport.handshakeTokens.isNotEmpty);
        expect(transport.handshakeTokens, [accessToken1]);

        await container.read(authControllerProvider.notifier).logout();
        await until(() => transport.disposed);
        expect(transport.disposed, isTrue);
        expect(
          transports.created,
          hasLength(1),
        ); // no new socket after sign-out
        expect(
          container.read(chatConnectionProvider),
          ChatConnectionState.disconnected,
        );
      },
    );

    test('a revoked session (from the socket) signs the user out', () async {
      await settledAuthState(container);
      await until(() => transports.created.isNotEmpty);
      transports.last.accept();
      transports.last.push('chat:error', {
        'code': 'SESSION_REVOKED',
        'message': 'This session has ended.',
      });
      await pump();
      final auth = container.read(authControllerProvider);
      expect(auth, isA<Unauthenticated>());
      expect(
        (auth as Unauthenticated).reason,
        UnauthenticatedReason.sessionExpired,
      );
      await until(() => transports.last.disposed);
      expect(transports.last.disposed, isTrue);
    });
  });

  group('lifecycle', () {
    late ChatHarness h;
    setUp(() => h = ChatHarness(repo: FakeChatRepository(existing: 2)));
    tearDown(() => h.dispose());

    test('exactly one socket, however many screens use chat', () async {
      await h.goOnline();
      h.container.listen(conversationsProvider, (_, _) {});
      h.container.listen(unreadSummaryProvider, (_, _) {});
      h.container.listen(chatThreadProvider(conversationId), (_, _) {});
      h.container.listen(chatThreadProvider('another-conversation'), (_, _) {});
      for (var i = 0; i < 3; i++) {
        h.container.read(chatConnectionProvider);
        await h.connection.reconnect(); // already connected: no-op
      }
      await pump();
      expect(h.transports.created, hasLength(1));
      expect(h.transport.connects, 1);
    });

    test(
      'background disconnects, resume reconnects (inactive is ignored)',
      () async {
        await h.goOnline();
        h.lifecycle.add(AppLifecycleState.inactive);
        await pump();
        expect(h.transport.disconnects, 0);

        h.lifecycle
          ..add(AppLifecycleState.hidden)
          ..add(AppLifecycleState.paused);
        await pump();
        expect(h.transport.disconnects, 1); // once, not per event
        expect(
          h.container.read(chatConnectionProvider).status,
          ChatConnectionStatus.disconnected,
        );

        await h.connection.reconnect(); // ignored while in the background
        expect(h.transport.connects, 1);

        h.lifecycle.add(AppLifecycleState.resumed);
        await pump();
        expect(h.transport.connects, 2);
        expect(
          h.container.read(chatConnectionProvider).status,
          ChatConnectionStatus.connecting,
        );
        h.transport.accept();
        await pump();
        expect(h.container.read(chatConnectionProvider).isConnected, isTrue);
        expect(h.transports.created, hasLength(1)); // same socket object
      },
    );

    test(
      '"connected" fires on the first connect and after every reconnect',
      () async {
        var signals = 0;
        h.connection.connected.listen((_) => signals++);
        await h.goOnline();
        expect(signals, 1);
        h.transport.drop('transport close');
        await pump();
        expect(
          h.container.read(chatConnectionProvider).errorCode,
          ChatConnectionState.networkError,
        );
        h.transport.accept();
        await pump();
        expect(signals, 2);
      },
    );

    test('an expired token is refreshed through the app refresher and the socket reconnects', () async {
      await until(() => h.transports.created.isNotEmpty);
      h.transport.reject('ACCESS_TOKEN_EXPIRED');
      await until(() => h.transport.handshakeTokens.length == 2);
      expect(h.adapter.count('/auth/refresh'), 1);
      expect(h.storage.accessToken, accessToken2);
      expect(h.transport.handshakeTokens.last, accessToken2);
      expect(h.transports.created, hasLength(1));
    });

    test(
      'switching account replaces the socket; disposing closes it',
      () async {
        await h.goOnline();
        final first = h.transport;
        h.container.read(testUserProvider.notifier).set(otherId);
        await until(() => h.transports.created.length == 2);
        expect(first.disposed, isTrue);
        h.container.read(testUserProvider.notifier).set(null);
        await until(() => h.transport.disposed);
        expect(h.transports.created, hasLength(2));
      },
    );

    test('sending without a connection fails with CHAT_NOT_CONNECTED; local events reach listeners', () async {
      await expectLater(
        h.connection.sendMessage(
          conversationId: conversationId,
          body: 'x',
          clientMessageId: 'c',
        ),
        throwsA(
          isA<ApiException>().having(
            (e) => e.code,
            'code',
            ChatSocketErrorCode.notConnected,
          ),
        ),
      );
      final events = <ChatServerEvent>[];
      h.connection.events.listen(events.add);
      h.connection.publishLocal(
        const ReadUpdatedEvent(
          conversationId: conversationId,
          userId: meId,
          lastReadSeq: 2,
        ),
      );
      await pump();
      expect(events.single, isA<ReadUpdatedEvent>());
    });
  });
}
