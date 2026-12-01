import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';

import '../../helpers/fakes.dart';
import '../../helpers/test_container.dart';

void main() {
  late InMemoryTokenStorage storage;
  late FakeHttpAdapter adapter;
  late FakeResponse Function(RecordedRequest r) server;

  ProviderContainer container() {
    adapter = FakeHttpAdapter((r) => server(r));
    final c = ProviderContainer(
      overrides: fakeOverrides(storage: storage, adapter: adapter),
    );
    addTearDown(c.dispose);
    return c;
  }

  setUp(() {
    storage = InMemoryTokenStorage();
    server = (_) => const FakeResponse(404);
  });

  group('startup session check', () {
    test('starts in the loading state', () {
      final c = container();

      expect(c.read(authControllerProvider), isA<AuthLoading>());
    });

    test(
      'no stored tokens: unauthenticated, without calling the server',
      () async {
        final c = container();

        final state = await settledAuthState(c);

        expect(
          state,
          isA<Unauthenticated>().having(
            (s) => s.reason,
            'reason',
            UnauthenticatedReason.signedOut,
          ),
        );
        expect(adapter.requests, isEmpty);
      },
    );

    test('an access token alone is not trusted: unauthenticated and the leftover is cleared', () async {
      storage = InMemoryTokenStorage(accessToken: accessToken1);
      final c = container();

      final state = await settledAuthState(c);

      expect(state, isA<Unauthenticated>());
      expect(storage.accessToken, isNull);
      expect(adapter.requests, isEmpty);
    });

    test('stored tokens confirmed by the server: authenticated', () async {
      storage = InMemoryTokenStorage(
        accessToken: accessToken2,
        refreshToken: refreshToken1,
      );
      server = (r) =>
          r.path == ApiPaths.me && r.authorization == 'Bearer $accessToken2'
          ? FakeResponse(200, userJson())
          : const FakeResponse(404);
      final c = container();

      final state = await settledAuthState(c);

      expect(
        state,
        isA<Authenticated>().having(
          (s) => s.user.displayName,
          'name',
          'Maya F.',
        ),
      );
      expect(adapter.count(ApiPaths.me), 1);
    });

    test(
      'expired access token: refreshed automatically, then authenticated',
      () async {
        storage = InMemoryTokenStorage(
          accessToken: accessToken1,
          refreshToken: refreshToken1,
        );
        server = (r) {
          if (r.path == ApiPaths.refresh) {
            return FakeResponse(
              200,
              tokenPairJson(accessToken2, refreshToken2),
            );
          }
          if (r.path == ApiPaths.me &&
              r.authorization == 'Bearer $accessToken2') {
            return FakeResponse(200, userJson());
          }
          return FakeResponse(401, errorJson(401, 'ACCESS_TOKEN_EXPIRED'));
        };
        final c = container();

        final state = await settledAuthState(c);

        expect(state, isA<Authenticated>());
        expect(adapter.count(ApiPaths.refresh), 1);
        expect(storage.refreshToken, refreshToken2);
      },
    );

    test('session ended on the server (refresh rejected): session expired, tokens cleared', () async {
      storage = InMemoryTokenStorage(
        accessToken: accessToken1,
        refreshToken: refreshToken1,
      );
      server = (r) => r.path == ApiPaths.refresh
          ? FakeResponse(401, errorJson(401, 'REFRESH_TOKEN_REUSED'))
          : FakeResponse(401, errorJson(401, 'SESSION_REVOKED'));
      final c = container();

      final state = await settledAuthState(c);

      expect(
        state,
        isA<Unauthenticated>().having(
          (s) => s.reason,
          'reason',
          UnauthenticatedReason.sessionExpired,
        ),
      );
      expect(storage.accessToken, isNull);
      expect(storage.refreshToken, isNull);
    });

    test('server unreachable: offline (not signed in) but tokens kept; a retry restores the session', () async {
      storage = InMemoryTokenStorage(
        accessToken: accessToken2,
        refreshToken: refreshToken1,
      );
      var online = false;
      server = (r) =>
          online ? FakeResponse(200, userJson()) : const FakeResponse.offline();
      final c = container();

      final state = await settledAuthState(c);
      expect(
        state,
        isA<Unauthenticated>().having(
          (s) => s.reason,
          'reason',
          UnauthenticatedReason.offline,
        ),
      );
      expect(storage.refreshToken, refreshToken1);

      online = true;
      await c.read(authControllerProvider.notifier).restoreSession();
      expect(c.read(authControllerProvider), isA<Authenticated>());
    });
  });

  group('login and logout', () {
    test('login stores both tokens and becomes authenticated', () async {
      server = (r) => r.path == ApiPaths.login
          ? FakeResponse(200, {
              ...tokenPairJson(accessToken1, refreshToken1),
              'user': userJson(),
            })
          : const FakeResponse(404);
      final c = container();
      await settledAuthState(c);

      await c
          .read(authControllerProvider.notifier)
          .login(
            email: 'maya.fernandes@student.northbridge.example',
            password: 'blue-river-lantern-42',
          );

      expect(c.read(authControllerProvider), isA<Authenticated>());
      expect(storage.accessToken, accessToken1);
      expect(storage.refreshToken, refreshToken1);
      expect(adapter.requests.last.authorization, isNull); // login is public
    });

    test(
      'login errors reach the caller as ApiException with the backend code',
      () async {
        server = (r) => FakeResponse(
          403,
          errorJson(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email.'),
        );
        final c = container();
        await settledAuthState(c);

        await expectLater(
          c
              .read(authControllerProvider.notifier)
              .login(email: 'a@b.example', password: 'x'),
          throwsA(
            isA<ApiException>().having(
              (e) => e.code,
              'code',
              'EMAIL_NOT_VERIFIED',
            ),
          ),
        );
        expect(c.read(authControllerProvider), isA<Unauthenticated>());
        expect(storage.refreshToken, isNull);
      },
    );

    test('logout ends the server session with the refresh token and clears local tokens', () async {
      storage = InMemoryTokenStorage(
        accessToken: accessToken2,
        refreshToken: refreshToken1,
      );
      server = (r) => r.path == ApiPaths.me
          ? FakeResponse(200, userJson())
          : const FakeResponse(204);
      final c = container();
      await settledAuthState(c);

      await c.read(authControllerProvider.notifier).logout();

      final logout = adapter.requests.singleWhere(
        (r) => r.path == ApiPaths.logout,
      );
      expect((logout.data as Map)['refreshToken'], refreshToken1);
      expect(storage.accessToken, isNull);
      expect(storage.refreshToken, isNull);
      expect(c.read(authControllerProvider), isA<Unauthenticated>());
    });

    test(
      'logout still clears local tokens when the server is unreachable',
      () async {
        storage = InMemoryTokenStorage(
          accessToken: accessToken2,
          refreshToken: refreshToken1,
        );
        server = (r) => r.path == ApiPaths.me
            ? FakeResponse(200, userJson())
            : const FakeResponse.offline();
        final c = container();
        await settledAuthState(c);

        await c.read(authControllerProvider.notifier).logout();

        expect(storage.refreshToken, isNull);
        expect(c.read(authControllerProvider), isA<Unauthenticated>());
      },
    );
  });
}
