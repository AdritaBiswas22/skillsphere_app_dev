/// Data returned by the backend's auth endpoints.
/// Field names match apps/backend/src/modules/auth/dto/auth-responses.dto.ts.
library;

T _required<T>(Map<String, dynamic> json, String key) {
  final value = json[key];
  if (value is! T) {
    throw FormatException('Unexpected "$key" in server response');
  }
  return value;
}

/// The token pair from `POST /auth/login` and `POST /auth/refresh`.
class AuthTokens {
  const AuthTokens({
    required this.accessToken,
    required this.refreshToken,
    required this.accessTokenExpiresIn,
    required this.refreshTokenExpiresAt,
  });

  factory AuthTokens.fromJson(Map<String, dynamic> json) => AuthTokens(
    accessToken: _required<String>(json, 'accessToken'),
    refreshToken: _required<String>(json, 'refreshToken'),
    accessTokenExpiresIn: _required<num>(json, 'accessTokenExpiresIn').toInt(),
    refreshTokenExpiresAt: DateTime.parse(
      _required<String>(json, 'refreshTokenExpiresAt'),
    ),
  );

  final String accessToken;
  final String refreshToken;

  /// Seconds until the access token expires (900 = 15 minutes).
  final int accessTokenExpiresIn;
  final DateTime refreshTokenExpiresAt;
}

/// The logged-in user (`GET /auth/me`, and `user` in the login response).
class AuthUser {
  const AuthUser({
    required this.id,
    required this.email,
    required this.role,
    required this.status,
    this.fullName,
    this.displayName,
    this.avatarUrl,
    this.universityName,
  });

  factory AuthUser.fromJson(Map<String, dynamic> json) {
    final profile = json['profile'];
    final university = json['university'];
    return AuthUser(
      id: _required<String>(json, 'id'),
      email: _required<String>(json, 'email'),
      role: _required<String>(json, 'role'),
      status: _required<String>(json, 'status'),
      fullName: profile is Map ? profile['fullName'] as String? : null,
      displayName: profile is Map ? profile['displayName'] as String? : null,
      avatarUrl: profile is Map ? profile['avatarUrl'] as String? : null,
      universityName: university is Map ? university['name'] as String? : null,
    );
  }

  final String id;
  final String email;

  /// `STUDENT` or `ADMIN`.
  final String role;

  /// `ACTIVE`, `PENDING_VERIFICATION`, `SUSPENDED` or `DEACTIVATED`.
  final String status;
  final String? fullName;
  final String? displayName;
  final String? avatarUrl;
  final String? universityName;

  /// Best name to greet the user with.
  String get greetingName => displayName ?? fullName ?? email;
}
