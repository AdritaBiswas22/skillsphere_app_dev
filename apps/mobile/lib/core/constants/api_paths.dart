/// Backend endpoints, relative to `AppConfig.apiBaseUrl` (`.../api/v1`).
/// They mirror the backend controllers in apps/backend/src/modules/
/// (auth, profiles, skills).
abstract final class ApiPaths {
  // Profiles (all require sign-in)
  static const myProfile = '/profiles/me';
  static String publicProfile(String userId) =>
      '/profiles/${Uri.encodeComponent(userId)}';

  // Skills (all require sign-in)
  static const skillCategories = '/skills/categories';
  static const skills = '/skills';
  static const mySkills = '/skills/me';
  static String mySkill(String listingId) =>
      '/skills/me/${Uri.encodeComponent(listingId)}';

  // Discovery (all require sign-in)
  static const discoveryStudents = '/discovery/students';
  static const discoveryMatches = '/discovery/matches';
  static const universities = '/universities';

  // Auth
  static const register = '/auth/register';
  static const verifyEmail = '/auth/verify-email';
  static const resendVerification = '/auth/resend-verification';
  static const login = '/auth/login';
  static const refresh = '/auth/refresh';
  static const logout = '/auth/logout';
  static const logoutAll = '/auth/logout-all';
  static const forgotPassword = '/auth/forgot-password';
  static const resetPassword = '/auth/reset-password';
  static const me = '/auth/me';
  static const health = '/health';

  /// Endpoints marked @Public() on the backend. They never receive an access
  /// token, and a 401 from them never triggers a token refresh or retry
  /// (e.g. a wrong password at login must not cause a refresh).
  static const publicPaths = {
    register,
    verifyEmail,
    resendVerification,
    login,
    refresh,
    logout,
    forgotPassword,
    resetPassword,
    health,
  };

  static bool isPublic(String path) {
    final withoutQuery = path.split('?').first;
    return publicPaths.contains(withoutQuery);
  }
}
