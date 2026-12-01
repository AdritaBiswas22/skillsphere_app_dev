import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/config/app_config.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/network/dio_client.dart';
import 'package:skillsphere/core/network/token_refresher.dart';

import '../../helpers/fakes.dart';

/// A fake backend that behaves like the real one: access token A2 is valid,
/// A1 is expired; refresh token R1 can be exchanged exactly once (rotation),
/// and presenting it again is "reuse".
class FakeBackend {
  FakeBackend({this.refreshDelay = const Duration(milliseconds: 30)});

  final Duration refreshDelay;
  String validAccessToken = accessToken2;
  final Set<String> usedRefreshTokens = {};
  bool refreshRejects = false;
  bool refreshOffline = false;
  bool meAlways401 = false;

  FakeResponse handle(RecordedRequest r) {
    if (r.path == ApiPaths.refresh) {
      if (refreshOffline) return FakeResponse.offline(refreshDelay);
      final token = (r.data as Map)['refreshToken'] as String;
      if (refreshRejects) {
        return FakeResponse(
          401,
          errorJson(401, 'INVALID_REFRESH_TOKEN'),
          refreshDelay,
        );
      }
      if (!usedRefreshTokens.add(token)) {
        return FakeResponse(
          401,
          errorJson(401, 'REFRESH_TOKEN_REUSED'),
          refreshDelay,
        );
      }
      return FakeResponse(
        200,
        tokenPairJson(accessToken2, refreshToken2),
        refreshDelay,
      );
    }
    if (r.path == ApiPaths.me) {
      if (!meAlways401 && r.authorization == 'Bearer $validAccessToken') {
        return FakeResponse(200, userJson());
      }
      return FakeResponse(401, errorJson(401, 'ACCESS_TOKEN_EXPIRED'));
    }
    return const FakeResponse(404);
  }
}

void main() {
  final config = AppConfig(apiBaseUrl: 'http://test.local/api/v1');

  late FakeBackend backend;
  late FakeHttpAdapter adapter;
  late InMemoryTokenStorage storage;
  late TokenRefresher refresher;
  late Dio dio;
  late int sessionExpiredCalls;

  void setUpClient({
    String? access = accessToken1,
    String? refresh = refreshToken1,
  }) {
    adapter = FakeHttpAdapter(backend.handle);
    storage = InMemoryTokenStorage(accessToken: access, refreshToken: refresh);
    sessionExpiredCalls = 0;
    refresher = TokenRefresher(
      storage: storage,
      refreshDio: createBaseDio(config, adapter: adapter, enableLogging: false),
      onSessionExpired: () => sessionExpiredCalls++,
    );
    dio = createApiDio(
      config,
      storage: storage,
      refresher: refresher,
      adapter: adapter,
      enableLogging: false,
    );
  }

  setUp(() => backend = FakeBackend());

  test('an expired access token is refreshed once and the request retried with the new token', () async {
    setUpClient();

    final response = await dio.get<Map<String, dynamic>>(ApiPaths.me);

    expect(response.statusCode, 200);
    expect(adapter.count(ApiPaths.refresh), 1);
    expect(
      (adapter.requests.firstWhere((r) => r.path == ApiPaths.refresh).data
          as Map)['refreshToken'],
      refreshToken1,
    );
    expect(adapter.requests.last.authorization, 'Bearer $accessToken2');
    // Rotation: both new tokens are stored.
    expect(storage.accessToken, accessToken2);
    expect(storage.refreshToken, refreshToken2);
    expect(sessionExpiredCalls, 0);
  });

  test('concurrent 401s share ONE refresh request and all succeed', () async {
    setUpClient();

    final responses = await Future.wait(
      List.generate(5, (_) => dio.get<Map<String, dynamic>>(ApiPaths.me)),
    );

    expect(responses.map((r) => r.statusCode), everyElement(200));
    expect(
      adapter.count(ApiPaths.refresh),
      1,
      reason: 'the refresh token must be sent only once',
    );
    expect(refresher.refreshRequestCount, 1);
    expect(backend.usedRefreshTokens, {
      refreshToken1,
    }); // no reuse was ever presented
    expect(adapter.count(ApiPaths.me), 10); // 5 failed + 5 retried
  });

  test('a 401 that arrives after another request already refreshed reuses the new token (no second refresh)', () async {
    setUpClient();
    // The first request is slow; its 401 arrives after the refresh finished.
    var slowSent = false;
    adapter = FakeHttpAdapter((r) {
      if (r.path == ApiPaths.me &&
          r.authorization == 'Bearer $accessToken1' &&
          !slowSent) {
        slowSent = true;
        return FakeResponse(
          401,
          errorJson(401, 'ACCESS_TOKEN_EXPIRED'),
          const Duration(milliseconds: 150),
        );
      }
      return backend.handle(r);
    });
    refresher = TokenRefresher(
      storage: storage,
      refreshDio: createBaseDio(config, adapter: adapter, enableLogging: false),
      onSessionExpired: () => sessionExpiredCalls++,
    );
    dio = createApiDio(
      config,
      storage: storage,
      refresher: refresher,
      adapter: adapter,
      enableLogging: false,
    );

    final slow = dio.get<Object?>(ApiPaths.me);
    await Future<void>.delayed(const Duration(milliseconds: 10));
    final fast = dio.get<Object?>(ApiPaths.me);

    final results = await Future.wait([slow, fast]);

    expect(results.map((r) => r.statusCode), everyElement(200));
    expect(adapter.count(ApiPaths.refresh), 1);
    expect(backend.usedRefreshTokens, {refreshToken1});
  });

  test('a rejected refresh clears the tokens, reports the expired session once, and fails every waiting request', () async {
    backend.refreshRejects = true;
    setUpClient();

    final results = await Future.wait(
      List.generate(
        3,
        (_) => dio
            .get<Object?>(ApiPaths.me)
            .then<Object?>((r) => r, onError: (Object e) => e),
      ),
    );

    expect(
      results,
      everyElement(
        isA<DioException>().having(
          (e) => e.response?.statusCode,
          'status',
          401,
        ),
      ),
    );
    expect(adapter.count(ApiPaths.refresh), 1);
    expect(storage.accessToken, isNull);
    expect(storage.refreshToken, isNull);
    expect(sessionExpiredCalls, 1);
  });

  test(
    'never loops: if the retried request is still 401, the error is returned',
    () async {
      backend.meAlways401 = true;
      setUpClient();

      await expectLater(
        dio.get<Object?>(ApiPaths.me),
        throwsA(
          isA<DioException>().having(
            (e) => e.response?.statusCode,
            'status',
            401,
          ),
        ),
      );
      expect(
        adapter.count(ApiPaths.me),
        2,
        reason: 'original + exactly one retry',
      );
      expect(adapter.count(ApiPaths.refresh), 1);
    },
  );

  test(
    'with no refresh token stored, the session ends without calling the server',
    () async {
      setUpClient(refresh: null);

      await expectLater(
        dio.get<Object?>(ApiPaths.me),
        throwsA(isA<DioException>()),
      );
      expect(adapter.count(ApiPaths.refresh), 0);
      expect(sessionExpiredCalls, 1);
      expect(storage.accessToken, isNull);
    },
  );

  test('if the server is unreachable during refresh, tokens are kept and the session is not ended', () async {
    backend.refreshOffline = true;
    setUpClient();

    await expectLater(
      dio.get<Object?>(ApiPaths.me),
      throwsA(isA<DioException>()),
    );
    expect(storage.accessToken, accessToken1);
    expect(storage.refreshToken, refreshToken1);
    expect(sessionExpiredCalls, 0);
  });

  test('after one refresh completes, a later expiry triggers a new refresh with the newest token', () async {
    setUpClient();
    await dio.get<Object?>(ApiPaths.me);
    // The server now considers A2 expired too; R2 is the current refresh token.
    backend.validAccessToken = 'access-token-3-eeeeeeee';
    backend.usedRefreshTokens.clear();

    await expectLater(
      dio.get<Object?>(ApiPaths.me),
      throwsA(isA<DioException>()),
    );
    final refreshCalls = adapter.requests
        .where((r) => r.path == ApiPaths.refresh)
        .toList();
    expect(refreshCalls, hasLength(2));
    expect((refreshCalls.last.data as Map)['refreshToken'], refreshToken2);
  });
}
