import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api_paths.dart';
import '../../../core/errors/api_exception.dart';
import '../../../core/network/dio_client.dart';
import '../../../core/storage/token_storage.dart';
import 'auth_models.dart';

/// Talks to the backend's auth endpoints and keeps the stored tokens in sync.
/// Every failure is reported as an [ApiException].
class AuthRepository {
  AuthRepository({required this._dio, required this._storage});

  final Dio _dio;
  final TokenStorage _storage;

  /// `POST /auth/login`, then stores both tokens securely.
  Future<AuthUser> login({required String email, required String password}) =>
      _guard(() async {
        final response = await _dio.post<Map<String, dynamic>>(
          ApiPaths.login,
          data: {'email': email, 'password': password},
        );
        final body = response.data ?? const <String, dynamic>{};
        final tokens = AuthTokens.fromJson(body);
        await _storage.saveTokens(
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
        );
        return AuthUser.fromJson(body['user'] as Map<String, dynamic>);
      });

  /// `GET /auth/me`. The API client refreshes an expired access token automatically.
  Future<AuthUser> fetchCurrentUser() => _guard(() async {
    final response = await _dio.get<Map<String, dynamic>>(ApiPaths.me);
    return AuthUser.fromJson(response.data ?? const {});
  });

  /// True if a refresh token is stored (it may still be invalid on the server).
  Future<bool> hasStoredSession() async =>
      await _storage.readRefreshToken() != null;

  /// Clears local tokens without contacting the server.
  Future<void> clearLocalSession() => _storage.clear();

  /// `POST /auth/logout` (ends this device's session on the server), then
  /// clears local tokens. Local tokens are cleared even if the server can't be reached.
  Future<void> logout() async {
    final refreshToken = await _storage.readRefreshToken();
    try {
      if (refreshToken != null) {
        await _dio.post<void>(
          ApiPaths.logout,
          data: {'refreshToken': refreshToken},
        );
      }
    } on DioException {
      // Offline or already logged out: the local logout below still happens.
    } finally {
      await _storage.clear();
    }
  }

  // ─── Public account endpoints (no tokens involved) ───────────────────────
  // Each returns the backend's `message`. register, resend-verification and
  // forgot-password answer identically whether or not an account exists, and
  // the app shows that message as-is so it never reveals more than the server.

  /// `POST /auth/register` → 202. Does NOT sign in (the email must be verified first).
  Future<String> register({
    required String fullName,
    required String email,
    required String password,
    required String confirmPassword,
  }) => _postForMessage(ApiPaths.register, {
    'fullName': fullName,
    'email': email,
    'password': password,
    'confirmPassword': confirmPassword,
  });

  /// `POST /auth/verify-email` with the token from the email link or code.
  Future<String> verifyEmail(String token) =>
      _postForMessage(ApiPaths.verifyEmail, {'token': token});

  /// `POST /auth/resend-verification` → generic 202.
  Future<String> resendVerification(String email) =>
      _postForMessage(ApiPaths.resendVerification, {'email': email});

  /// `POST /auth/forgot-password` → generic 202.
  Future<String> requestPasswordReset(String email) =>
      _postForMessage(ApiPaths.forgotPassword, {'email': email});

  /// `POST /auth/reset-password`. On success the server ends every session.
  Future<String> resetPassword({
    required String token,
    required String newPassword,
    required String confirmPassword,
  }) => _postForMessage(ApiPaths.resetPassword, {
    'token': token,
    'newPassword': newPassword,
    'confirmPassword': confirmPassword,
  });

  Future<String> _postForMessage(String path, Map<String, String> body) =>
      _guard(() async {
        final response = await _dio.post<Map<String, dynamic>>(
          path,
          data: body,
        );
        final message = response.data?['message'];
        return message is String ? message : '';
      });

  static Future<T> _guard<T>(Future<T> Function() call) async {
    try {
      return await call();
    } on DioException catch (error) {
      throw ApiException.fromDioException(error);
    } on FormatException {
      throw const ApiException(
        type: ApiErrorType.unknown,
        message: 'Unexpected response from the server.',
      );
    }
  }
}

final authRepositoryProvider = Provider<AuthRepository>(
  (ref) => AuthRepository(
    dio: ref.watch(dioProvider),
    storage: ref.watch(tokenStorageProvider),
  ),
);
