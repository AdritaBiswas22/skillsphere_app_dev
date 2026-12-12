import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_exception.dart';
import '../data/auth_models.dart';
import '../data/auth_repository.dart';

/// Whether someone is signed in. The router decides which screens to show from this.
sealed class AuthState {
  const AuthState();
}

/// Startup: checking whether the stored session is still valid.
final class AuthLoading extends AuthState {
  const AuthLoading();
}

final class Authenticated extends AuthState {
  const Authenticated(this.user);
  final AuthUser user;
}

/// Why nobody is signed in (lets the sign-in screen show the right message).
enum UnauthenticatedReason {
  /// Never signed in, or signed out.
  signedOut,

  /// The server ended the session (expired, revoked, reused, password reset).
  sessionExpired,

  /// A session is stored but the server couldn't be reached to confirm it.
  /// Tokens are kept, so [AuthController.restoreSession] can try again.
  offline,
}

final class Unauthenticated extends AuthState {
  const Unauthenticated([this.reason = UnauthenticatedReason.signedOut]);
  final UnauthenticatedReason reason;
}

/// Owns the sign-in state of the app.
class AuthController extends Notifier<AuthState> {
  @override
  AuthState build() {
    // Check the stored session once the provider is ready.
    Future.microtask(restoreSession);
    return const AuthLoading();
  }

  AuthRepository get _repository => ref.read(authRepositoryProvider);

  /// Startup check. A stored token alone is NOT proof of a session: the
  /// server must confirm it (`GET /auth/me`, refreshing the access token if it expired).
  Future<void> restoreSession() async {
    if (!await _repository.hasStoredSession()) {
      await _repository.clearLocalSession(); // drop any half-stored leftovers
      _set(const Unauthenticated());
      return;
    }
    try {
      final user = await _repository.fetchCurrentUser();
      _set(Authenticated(user));
    } on ApiException catch (error) {
      if (error.isAuthFailure) {
        await _repository.clearLocalSession();
        _set(const Unauthenticated(UnauthenticatedReason.sessionExpired));
      } else {
        // Offline, timeout or server error: we can't confirm the session, so
        // the user isn't signed in yet, but the tokens stay for a retry.
        _set(const Unauthenticated(UnauthenticatedReason.offline));
      }
    }
  }

  /// Signs in. Errors (wrong password, EMAIL_NOT_VERIFIED, ...) are rethrown
  /// as [ApiException] for the sign-in screen to show (Phase 5).
  Future<void> login({required String email, required String password}) async {
    final user = await _repository.login(email: email, password: password);
    _set(Authenticated(user));
  }

  /// Signs out on this device (server session ended, local tokens cleared).
  Future<void> logout() async {
    await _repository.logout();
    _set(const Unauthenticated());
  }

  /// Re-reads the signed-in user (e.g. after the profile name changed) so
  /// screens showing the name stay current. Failures are ignored: the
  /// session itself is unaffected, and a real session end is reported by
  /// the API client through [onSessionExpired].
  Future<void> refreshUser() async {
    if (state is! Authenticated) return;
    try {
      final user = await _repository.fetchCurrentUser();
      if (state is Authenticated) _set(Authenticated(user));
    } on ApiException {
      // Keep the current user.
    }
  }

  /// Called by the API client when a token refresh is rejected.
  void onSessionExpired() {
    if (state is! Unauthenticated) {
      _set(const Unauthenticated(UnauthenticatedReason.sessionExpired));
    }
  }

  void _set(AuthState next) {
    if (ref.mounted) state = next;
  }
}

final authControllerProvider = NotifierProvider<AuthController, AuthState>(
  AuthController.new,
);

/// The signed-in user's id, or null. Data providers watch this, so their
/// cached data is dropped on sign-out and reloaded for the next account.
final currentUserIdProvider = Provider<String?>(
  (ref) => switch (ref.watch(authControllerProvider)) {
    Authenticated(:final user) => user.id,
    _ => null,
  },
);

/// Whether the signed-in account is an admin (role from the server).
final currentUserIsAdminProvider = Provider<bool>(
  (ref) => switch (ref.watch(authControllerProvider)) {
    Authenticated(:final user) => user.role == 'ADMIN',
    _ => false,
  },
);
