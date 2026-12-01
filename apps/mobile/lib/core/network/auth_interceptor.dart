import 'package:dio/dio.dart';

import '../constants/api_paths.dart';
import '../storage/token_storage.dart';
import 'token_refresher.dart';

/// Attaches the access token to protected requests and recovers from expired
/// tokens by refreshing once and retrying once.
///
///  - Public endpoints (login, register, refresh, ...) never get a token and
///    are never retried: a 401 there is a real answer (e.g. wrong password).
///  - A protected request that fails with 401 waits for the shared refresh
///    ([TokenRefresher]) and is retried ONCE. A second 401 is returned as an
///    error, so there can never be a retry loop.
class AuthInterceptor extends Interceptor {
  AuthInterceptor({
    required this._dio,
    required this._storage,
    required this._refresher,
  });

  /// Marks a request that was already retried after a refresh.
  static const retriedKey = 'skillsphere.retried';

  /// Set `extra: {AuthInterceptor.skipAuthKey: true}` to send a request without a token.
  static const skipAuthKey = 'skillsphere.skipAuth';

  final Dio _dio;
  final TokenStorage _storage;
  final TokenRefresher _refresher;

  static bool _isPublic(RequestOptions options) =>
      options.extra[skipAuthKey] == true || ApiPaths.isPublic(options.path);

  @override
  Future<void> onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    if (_isPublic(options)) {
      options.headers.remove('Authorization');
    } else {
      final token = await _storage.readAccessToken();
      if (token != null) {
        options.headers['Authorization'] = 'Bearer $token';
      }
    }
    handler.next(options);
  }

  @override
  Future<void> onError(
    DioException err,
    ErrorInterceptorHandler handler,
  ) async {
    final options = err.requestOptions;
    final eligible =
        err.response?.statusCode == 401 &&
        !_isPublic(options) &&
        options.extra[retriedKey] != true;
    if (!eligible) return handler.next(err);

    final outcome = await _refresher.refresh(
      failedAccessToken: _bearerToken(options),
    );
    if (outcome is! RefreshSucceeded) return handler.next(err);

    final retry = options.copyWith(
      headers: {
        ...options.headers,
        'Authorization': 'Bearer ${outcome.accessToken}',
      },
      extra: {...options.extra, retriedKey: true},
    );
    try {
      handler.resolve(await _dio.fetch<dynamic>(retry));
    } on DioException catch (retryError) {
      handler.next(retryError);
    }
  }

  static String? _bearerToken(RequestOptions options) {
    final header = options.headers['Authorization'];
    if (header is String && header.startsWith('Bearer ')) {
      return header.substring('Bearer '.length);
    }
    return null;
  }
}
