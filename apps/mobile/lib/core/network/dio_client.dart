import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../features/auth/application/auth_controller.dart';
import '../config/app_config.dart';
import '../storage/token_storage.dart';
import 'auth_interceptor.dart';
import 'safe_log_interceptor.dart';
import 'token_refresher.dart';

/// A Dio with the base URL, JSON and timeouts, but WITHOUT authentication.
/// Used directly for the refresh call, and as the base of the API client.
Dio createBaseDio(
  AppConfig config, {
  HttpClientAdapter? adapter,
  bool enableLogging = kDebugMode,
}) {
  final dio = Dio(
    BaseOptions(
      baseUrl: config.apiBaseUrl,
      connectTimeout: config.connectTimeout,
      receiveTimeout: config.receiveTimeout,
      contentType: Headers.jsonContentType,
      responseType: ResponseType.json,
      headers: {Headers.acceptHeader: Headers.jsonContentType},
    ),
  );
  if (adapter != null) dio.httpClientAdapter = adapter;
  if (enableLogging) dio.interceptors.add(SafeLogInterceptor());
  return dio;
}

/// The API client used by the whole app: base Dio + automatic access tokens
/// + single-flight refresh on 401.
Dio createApiDio(
  AppConfig config, {
  required TokenStorage storage,
  required TokenRefresher refresher,
  HttpClientAdapter? adapter,
  bool enableLogging = kDebugMode,
}) {
  final dio = createBaseDio(config, adapter: adapter, enableLogging: false);
  // The auth interceptor runs first so the logger sees the final request.
  dio.interceptors.add(
    AuthInterceptor(dio: dio, storage: storage, refresher: refresher),
  );
  if (enableLogging) dio.interceptors.add(SafeLogInterceptor());
  return dio;
}

/// Lets tests replace the network with a fake. `null` = real HTTP.
final httpClientAdapterProvider = Provider<HttpClientAdapter?>((ref) => null);

/// Whether HTTP logging is on (debug builds only; never in tests or release).
final httpLoggingProvider = Provider<bool>((ref) => kDebugMode);

final tokenRefresherProvider = Provider<TokenRefresher>((ref) {
  final config = ref.watch(appConfigProvider);
  return TokenRefresher(
    storage: ref.watch(tokenStorageProvider),
    refreshDio: createBaseDio(
      config,
      adapter: ref.watch(httpClientAdapterProvider),
      enableLogging: ref.watch(httpLoggingProvider),
    ),
    // Read lazily (only when a refresh is rejected), so there is no provider cycle.
    onSessionExpired: () =>
        ref.read(authControllerProvider.notifier).onSessionExpired(),
  );
});

/// The authenticated API client.
final dioProvider = Provider<Dio>((ref) {
  final dio = createApiDio(
    ref.watch(appConfigProvider),
    storage: ref.watch(tokenStorageProvider),
    refresher: ref.watch(tokenRefresherProvider),
    adapter: ref.watch(httpClientAdapterProvider),
    enableLogging: ref.watch(httpLoggingProvider),
  );
  ref.onDispose(dio.close);
  return dio;
});
