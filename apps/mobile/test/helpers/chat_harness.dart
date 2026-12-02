import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart' show AppLifecycleState;
import 'package:skillsphere/core/utils/clock.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';
import 'package:skillsphere/features/chat/application/chat_connection.dart';
import 'package:skillsphere/features/chat/application/client_message_id.dart';
import 'package:skillsphere/features/chat/data/chat_repository.dart';

import 'chat_fakes.dart';
import 'chat_fixtures.dart';
import 'fakes.dart';
import 'test_container.dart';

/// The signed-in user id, switchable from a test (null = signed out).
class TestUser extends Notifier<String?> {
  @override
  String? build() => meId;

  void set(String? userId) => state = userId;
}

final testUserProvider = NotifierProvider<TestUser, String?>(TestUser.new);

/// A signed-in app container for the chat state layer: fake chat server
/// ([repo]), fake socket transport ([transport]), lifecycle the test drives,
/// predictable clientMessageIds (`cmid-1`, `cmid-2` ...) and the single chat
/// connection kept alive like `app.dart` does.
class ChatHarness {
  ChatHarness({FakeChatRepository? repo})
    : repo = repo ?? FakeChatRepository() {
    adapter = FakeHttpAdapter((request) {
      if (request.path == '/auth/refresh') {
        return FakeResponse(200, tokenPairJson(accessToken2, refreshToken2));
      }
      return const FakeResponse(404);
    });
    container = ProviderContainer(
      overrides: [
        ...fakeOverrides(
          storage: storage,
          adapter: adapter,
          chatTransportFactory: transports.create,
          lifecycle: lifecycle.stream,
        ),
        chatRepositoryProvider.overrideWithValue(this.repo),
        currentUserIdProvider.overrideWith(
          (ref) => ref.watch(testUserProvider),
        ),
        clientMessageIdProvider.overrideWithValue(() => 'cmid-${++_ids}'),
        clockProvider.overrideWithValue(() => DateTime.utc(2026, 12, 2, 10)),
      ],
    );
    container.listen(chatConnectionProvider, (_, _) {});
  }

  final FakeChatRepository repo;
  final storage = InMemoryTokenStorage(
    accessToken: accessToken1,
    refreshToken: refreshToken1,
  );
  final transports = TransportRecorder();
  final lifecycle = StreamController<AppLifecycleState>.broadcast();
  late final FakeHttpAdapter adapter;
  late final ProviderContainer container;
  int _ids = 0;

  FakeTransport get transport => transports.last;
  ChatConnection get connection =>
      container.read(chatConnectionProvider.notifier);

  /// The server accepts the socket handshake.
  Future<void> goOnline() async {
    await until(() => transports.created.isNotEmpty);
    transport.accept();
    await pump();
  }

  void dispose() {
    container.dispose();
    unawaited(lifecycle.close());
  }
}

/// Lets fake async work (fake server, streams, microtasks) finish.
Future<void> pump([int milliseconds = 20]) =>
    Future<void>.delayed(Duration(milliseconds: milliseconds));

/// Waits (up to 2 s) until [condition] holds.
Future<void> until(bool Function() condition) async {
  for (var i = 0; i < 200 && !condition(); i++) {
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
}

/// Longer than every debounce in the chat state layer (300 ms).
const afterDebounce = Duration(milliseconds: 450);
