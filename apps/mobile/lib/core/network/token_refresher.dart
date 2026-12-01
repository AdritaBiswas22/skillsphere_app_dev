import 'dart:async';

import 'package:dio/dio.dart';

import '../../features/auth/data/auth_models.dart';
import '../constants/api_paths.dart';
import '../storage/token_storage.dart';

/// Result of trying to refresh the access token.
sealed class RefreshOutcome {
  const RefreshOutcome();
}

/// New tokens were saved; retry the request with [accessToken].
final class RefreshSucceeded extends RefreshOutcome {
  const RefreshSucceeded(this.accessToken);
  final String accessToken;
}

/// The server rejected the refresh token (expired, revoked, reused) or there
/// is none. Tokens have been cleared: the user must sign in again.
final class RefreshRejected extends RefreshOutcome {
  const RefreshRejected();
}

/// The server could not be reached. Tokens are kept, since the refresh token
/// may still be valid; the current request fails with its original error.
final class RefreshUnavailable extends RefreshOutcome {
  const RefreshUnavailable();
}

/// Refreshes the access token, making sure only ONE refresh request runs at a time.
///
/// The backend rotates refresh tokens: each one works exactly once, and
/// presenting a used one again ends the whole session (reuse detection). So if
/// several requests fail with 401 at the same moment, they must all wait for
/// the same refresh instead of each sending the (same) refresh token.
class TokenRefresher {
  TokenRefresher({
    required this._storage,
    required this._refreshDio,
    required this._onSessionExpired,
  });

  final TokenStorage _storage;

  /// A Dio WITHOUT the auth interceptor, so refreshing can never recurse.
  final Dio _refreshDio;
  final void Function() _onSessionExpired;

  Future<RefreshOutcome>? _inFlight;

  /// Number of refresh requests actually sent (useful for tests and diagnostics).
  int get refreshRequestCount => _refreshRequestCount;
  int _refreshRequestCount = 0;

  /// Returns the outcome of the shared refresh.
  ///
  /// [failedAccessToken] is the token the failed request was sent with. If a
  /// refresh already replaced it, the new token is returned without another
  /// refresh (a late 401 from before the refresh must not trigger a second one).
  Future<RefreshOutcome> refresh({String? failedAccessToken}) {
    final running = _inFlight;
    if (running != null) return running;

    final future = _refresh(failedAccessToken);
    _inFlight = future;
    // _refresh never throws, so this cannot produce an unhandled error.
    future.whenComplete(() {
      if (identical(_inFlight, future)) _inFlight = null;
    });
    return future;
  }

  Future<RefreshOutcome> _refresh(String? failedAccessToken) async {
    try {
      final current = await _storage.readAccessToken();
      if (failedAccessToken != null &&
          current != null &&
          current != failedAccessToken) {
        return RefreshSucceeded(current);
      }

      final refreshToken = await _storage.readRefreshToken();
      if (refreshToken == null) return await _reject();

      _refreshRequestCount++;
      final response = await _refreshDio.post<Map<String, dynamic>>(
        ApiPaths.refresh,
        data: {'refreshToken': refreshToken},
      );
      final tokens = AuthTokens.fromJson(response.data ?? const {});
      await _storage.saveTokens(
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      );
      return RefreshSucceeded(tokens.accessToken);
    } on DioException catch (error) {
      final status = error.response?.statusCode;
      // 400/401/403: the refresh token is malformed, expired, revoked or was
      // reused. It will never work again.
      if (status == 400 || status == 401 || status == 403) {
        return await _reject();
      }
      // Offline, timeout, 5xx, rate limit: keep the tokens and try again later.
      return const RefreshUnavailable();
    } on FormatException {
      // Unexpected response shape: don't keep a session we can't trust.
      return await _reject();
    } catch (_) {
      return const RefreshUnavailable();
    }
  }

  Future<RefreshOutcome> _reject() async {
    await _storage.clear();
    _onSessionExpired();
    return const RefreshRejected();
  }
}
