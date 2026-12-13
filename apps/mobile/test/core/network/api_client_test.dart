import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/config/app_config.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/network/dio_client.dart';
import 'package:skillsphere/core/network/safe_log_interceptor.dart';
import 'package:skillsphere/core/network/token_refresher.dart';

import '../../helpers/fakes.dart';

void main() {
  final config = AppConfig(apiBaseUrl: 'http://test.local/api/v1/');

  ({Dio dio, FakeHttpAdapter adapter, InMemoryTokenStorage storage}) build(
    FakeResponse Function(RecordedRequest r) handler, {
    String? access = accessToken1,
    String? refresh = refreshToken1,
  }) {
    final adapter = FakeHttpAdapter(handler);
    final storage = InMemoryTokenStorage(
      accessToken: access,
      refreshToken: refresh,
    );
    final refresher = TokenRefresher(
      storage: storage,
      refreshDio: createBaseDio(config, adapter: adapter, enableLogging: false),
      onSessionExpired: () {},
    );
    final dio = createApiDio(
      config,
      storage: storage,
      refresher: refresher,
      adapter: adapter,
      enableLogging: false,
    );
    return (dio: dio, adapter: adapter, storage: storage);
  }

  group('configuration', () {
    test('uses the configured base URL (trailing slash removed), timeouts and JSON', () {
      final dio = build((_) => const FakeResponse(200)).dio;

      expect(dio.options.baseUrl, 'http://test.local/api/v1');
      expect(dio.options.connectTimeout, const Duration(seconds: 10));
      expect(dio.options.receiveTimeout, const Duration(seconds: 90));
      expect(dio.options.contentType, Headers.jsonContentType);
      expect(
        dio.options.headers[Headers.acceptHeader],
        Headers.jsonContentType,
      );
    });

    test('AppConfig rejects addresses that are not http(s) URLs', () {
      expect(
        () => AppConfig(apiBaseUrl: 'ftp://example.com'),
        throwsArgumentError,
      );
      expect(() => AppConfig(apiBaseUrl: 'not a url'), throwsArgumentError);
    });

    test('the default address points the Android emulator at the PC', () {
      expect(AppConfig.defaultApiBaseUrl, 'http://10.0.2.2:3000/api/v1');
    });
  });

  group('access token attachment', () {
    test('attaches the access token to protected requests', () async {
      final t = build((_) => FakeResponse(200, userJson()));

      await t.dio.get<Object?>(ApiPaths.me);

      expect(t.adapter.requests.single.authorization, 'Bearer $accessToken1');
    });

    test(
      'sends no token to public auth endpoints, even when one is stored',
      () async {
        final t = build((_) => const FakeResponse(200, {'message': 'ok'}));

        for (final path in [
          ApiPaths.login,
          ApiPaths.register,
          ApiPaths.verifyEmail,
          ApiPaths.resendVerification,
          ApiPaths.forgotPassword,
          ApiPaths.resetPassword,
          ApiPaths.logout,
        ]) {
          await t.dio.post<Object?>(path, data: {'x': 1});
        }

        expect(
          t.adapter.requests.every((r) => r.authorization == null),
          isTrue,
        );
      },
    );

    test('a 401 from a public endpoint (wrong password) is returned as-is: no refresh, no retry', () async {
      final t = build(
        (_) => FakeResponse(401, errorJson(401, 'INVALID_CREDENTIALS')),
      );

      await expectLater(
        t.dio.post<Object?>(
          ApiPaths.login,
          data: {'email': 'a@b.example', 'password': 'x'},
        ),
        throwsA(
          isA<DioException>().having(
            (e) => e.response?.statusCode,
            'status',
            401,
          ),
        ),
      );
      expect(t.adapter.count(ApiPaths.login), 1);
      expect(t.adapter.count(ApiPaths.refresh), 0);
      expect(t.storage.refreshToken, refreshToken1); // session untouched
    });

    test(
      'sends protected requests without a header when no token is stored',
      () async {
        final t = build((_) => FakeResponse(200, userJson()), access: null);

        await t.dio.get<Object?>(ApiPaths.me);

        expect(t.adapter.requests.single.authorization, isNull);
      },
    );
  });

  group('safe logging', () {
    test('logs method, path and status only: no tokens, passwords or query strings', () async {
      final lines = <String>[];
      final adapter = FakeHttpAdapter(
        (_) => FakeResponse(401, errorJson(401, 'INVALID_CREDENTIALS')),
      );
      final dio = createBaseDio(config, adapter: adapter, enableLogging: false)
        ..interceptors.add(SafeLogInterceptor(log: lines.add));

      await expectLater(
        dio.post<Object?>(
          '${ApiPaths.login}?token=secret-query-token',
          data: {
            'email': 'maya@student.northbridge.example',
            'password': 'super-secret-pass',
          },
          options: Options(headers: {'Authorization': 'Bearer $accessToken1'}),
        ),
        throwsA(isA<DioException>()),
      );

      final log = lines.join('\n');
      expect(lines, hasLength(2));
      expect(log, contains('POST /auth/login'));
      expect(log, contains('401'));
      expect(log, contains('code=INVALID_CREDENTIALS'));
      for (final secret in [
        'super-secret-pass',
        accessToken1,
        'secret-query-token',
        'maya@',
      ]) {
        expect(log, isNot(contains(secret)));
      }
    });
  });
}
