/// Backend endpoints, relative to `AppConfig.apiBaseUrl` (`.../api/v1`).
/// They mirror the backend controllers in apps/backend/src/modules/
/// (auth, profiles, skills).
abstract final class ApiPaths {
  // Profiles (all require sign-in)
  static const myProfile = '/profiles/me';
  static const myAvatar = '/profiles/me/avatar';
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

  // Learning requests and sessions (all require sign-in)
  static const learningRequests = '/learning-requests';
  static const receivedRequests = '/learning-requests/received';
  static const sentRequests = '/learning-requests/sent';
  static String learningRequest(String id) =>
      '/learning-requests/${Uri.encodeComponent(id)}';
  static String learningRequestAction(String id, String action) =>
      '/learning-requests/${Uri.encodeComponent(id)}/$action';
  static const sessions = '/sessions';
  static String session(String id) => '/sessions/${Uri.encodeComponent(id)}';
  static String sessionAction(String id, String action) =>
      '/sessions/${Uri.encodeComponent(id)}/$action';

  /// Entry to the session's video class (POST, no body).
  static String videoJoin(String sessionId) =>
      sessionAction(sessionId, 'video/join');

  // Learning credits (require sign-in). They answer 404 until the launch.
  static const credits = '/credits';
  static const creditTransactions = '/credits/transactions';

  /// The reviews a student received (also 404 until the launch).
  static String reviews(String userId) => '${publicProfile(userId)}/reviews';

  // Chat (all require sign-in). Real-time events use the Socket.IO namespace
  // /chat at the server root instead (see AppConfig.serverOrigin).
  static const conversations = '/conversations';
  static const conversationsUnreadCount = '/conversations/unread-count';
  static String conversation(String id) =>
      '/conversations/${Uri.encodeComponent(id)}';
  static String conversationMessages(String id) =>
      '${conversation(id)}/messages';
  static String conversationRead(String id) => '${conversation(id)}/read';

  // Notifications (all require sign-in)
  static const notifications = '/notifications';
  static const notificationsUnreadCount = '/notifications/unread-count';
  static const notificationsReadAll = '/notifications/read-all';
  static const notificationDevices = '/notifications/devices';
  static String notification(String id) =>
      '/notifications/${Uri.encodeComponent(id)}';
  static String notificationRead(String id) => '${notification(id)}/read';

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
