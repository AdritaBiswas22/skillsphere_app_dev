import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart' show BuildContext;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../features/auth/application/auth_controller.dart';
import '../../features/auth/presentation/forgot_password_screen.dart';
import '../../features/auth/presentation/login_screen.dart';
import '../../features/auth/presentation/register_screen.dart';
import '../../features/auth/presentation/reset_password_screen.dart';
import '../../features/auth/presentation/verify_email_screen.dart';
import '../../features/chat/presentation/chat_screen.dart';
import '../../features/chat/presentation/conversations_screen.dart';
import '../../features/credits/presentation/credit_history_screen.dart';
import '../../features/discovery/data/discovery_models.dart';
import '../../features/discovery/presentation/discovery_home_screen.dart';
import '../../features/discovery/presentation/matches_screen.dart';
import '../../features/discovery/presentation/student_search_screen.dart';
import '../../features/home/presentation/home_screen.dart';
import '../../features/learning_requests/data/learning_request_models.dart';
import '../../features/learning_requests/presentation/request_details_screen.dart';
import '../../features/learning_requests/presentation/request_to_learn_screen.dart';
import '../../features/learning_requests/presentation/requests_screen.dart';
import '../../features/sessions/data/session_models.dart';
import '../../features/sessions/presentation/my_sessions_screen.dart';
import '../../features/sessions/presentation/reschedule_screen.dart';
import '../../features/sessions/presentation/session_details_screen.dart';
import '../../features/video/presentation/video_call_screen.dart';
import '../../features/notifications/presentation/notifications_screen.dart';
import '../../features/profile/presentation/edit_profile_screen.dart';
import '../../features/profile/presentation/my_profile_screen.dart';
import '../../features/profile/presentation/public_profile_screen.dart';
import '../../features/skills/data/skill_models.dart';
import '../../features/reviews/presentation/write_review_screen.dart';
import '../../features/skills/presentation/add_skill_screen.dart';
import '../../features/skills/presentation/edit_skill_screen.dart';
import '../../features/skills/presentation/my_skills_screen.dart';
import '../../shared/widgets/splash_screen.dart';

/// Route paths, in one place.
///
/// `/verify-email` and `/reset-password` match the links the backend puts in
/// its emails (`{EMAIL_LINK_BASE_URL}/verify-email?token=...`), so an opened
/// link lands on the right screen.
abstract final class Routes {
  static const splash = '/splash';
  static const signIn = '/sign-in';
  static const register = '/register';
  static const verifyEmail = '/verify-email';
  static const forgotPassword = '/forgot-password';
  static const resetPassword = '/reset-password';
  static const home = '/home';

  // Signed-in screens (Phase 6: profiles and skills).
  static const myProfile = '/profile';
  static const editProfile = '/profile/edit';
  static const mySkills = '/skills';
  static const addSkill = '/skills/add';
  static String editSkill(String listingId) =>
      '/skills/${Uri.encodeComponent(listingId)}/edit';
  static String student(String userId) =>
      '/students/${Uri.encodeComponent(userId)}';

  // Signed-in screens (Phase 7: discovery and matching).
  static const discover = '/discover';
  static const discoverSearch = '/discover/search';
  static const discoverMatches = '/discover/matches';

  /// Student search, optionally starting with a text query or a category.
  static String discoverSearchWith({
    String? query,
    String? categoryId,
    String? categoryName,
  }) => _withQuery(discoverSearch, {
    'q': query,
    'categoryId': categoryId,
    'categoryName': categoryName,
  });

  // Signed-in screens (Phase 8: learning requests and sessions).
  static const learningRequests = '/requests';
  static String learningRequestsWith({required String box}) =>
      _withQuery(learningRequests, {'box': box});
  static String learningRequest(String id) =>
      '/requests/${Uri.encodeComponent(id)}';
  static String requestToLearn(String userId, {String? skillId}) => _withQuery(
    '/students/${Uri.encodeComponent(userId)}/request',
    {'skillId': skillId},
  );
  static const mySessions = '/sessions';
  static String mySessionsWith({required String view}) =>
      _withQuery(mySessions, {'view': view});
  static String session(String id) => '/sessions/${Uri.encodeComponent(id)}';
  static String rescheduleSession(String id) =>
      '/sessions/${Uri.encodeComponent(id)}/reschedule';

  // Signed-in screens (Phase 11.5: video classes).
  static String videoCall(String sessionId) => '${session(sessionId)}/video';

  // Signed-in screens (Phase 9: chat).
  static const chats = '/chats';
  static String chat(String conversationId) =>
      '/chats/${Uri.encodeComponent(conversationId)}';

  // Signed-in screens (Phase 10: notifications).
  static const notifications = '/notifications';

  // Signed-in screens (Phase 11: learning credits and reviews).
  static const creditHistory = '/credits';
  static String writeReview(String sessionId) => '${session(sessionId)}/review';

  /// [type] is `TEACH` or `LEARN` (pre-selects the tab).
  static String addSkillWith({String? type}) =>
      _withQuery(addSkill, {'type': type});

  /// Screens that work without signing in.
  static const public = {
    signIn,
    register,
    verifyEmail,
    forgotPassword,
    resetPassword,
  };

  /// Public screens that make no sense once signed in (they go to home).
  /// verify-email and reset-password stay reachable, so an email link
  /// tapped while signed in still works.
  static const signedOutOnly = {signIn, register, forgotPassword};

  static String signInWith({String? email}) =>
      _withQuery(signIn, {'email': email});
  static String verifyEmailWith({String? email, String? token}) =>
      _withQuery(verifyEmail, {'email': email, 'token': token});
  static String resetPasswordWith({String? email}) =>
      _withQuery(resetPassword, {'email': email});

  static String _withQuery(String path, Map<String, String?> params) {
    final query = {
      for (final e in params.entries)
        if (e.value != null && e.value!.isNotEmpty) e.key: e.value!,
    };
    return Uri(
      path: path,
      queryParameters: query.isEmpty ? null : query,
    ).toString();
  }
}

// Back to the session page
/// Closes the current screen, or - if it was opened directly (e.g. from a
/// link) and nothing is underneath - goes to [fallback] instead.
// A helper for “back to the session”
void popOrGo(BuildContext context, String fallback) {
  final router = GoRouter.of(context);
  // Is there a screen before? Go back. Else open the session page
  router.canPop() ? router.pop() : router.go(fallback);
}

/// Where to send the user, given the auth state and the requested [location]
/// (path + query). Returns null to stay. Pure function, so it's easy to test.
String? authRedirect(AuthState auth, Uri location) {
  final path = location.path;
  switch (auth) {
    case AuthLoading():
      if (path == Routes.splash) return null;
      // Remember where the user was going (e.g. a verification link opened at
      // app start) and continue there once the session check is done.
      // Android delivers deep links as full URLs (https://host/path?query);
      // only the in-app part is kept (the host was already restricted by the
      // manifest's intent filter, and routes only match paths).
      final inApp = Uri(
        path: path,
        query: location.query.isEmpty ? null : location.query,
      );
      return Uri(
        path: Routes.splash,
        queryParameters: {'from': inApp.toString()},
      ).toString();
    case Unauthenticated():
      if (path == Routes.splash) {
        final from = _safeFrom(location);
        return from != null && Routes.public.contains(from.path)
            ? from.toString()
            : Routes.signIn;
      }
      return Routes.public.contains(path) ? null : Routes.signIn;
    case Authenticated():
      if (path == Routes.splash) {
        final from = _safeFrom(location);
        final usable =
            from != null &&
            from.path != Routes.splash &&
            !Routes.signedOutOnly.contains(from.path);
        return usable ? from.toString() : Routes.home;
      }
      return Routes.signedOutOnly.contains(path) ? Routes.home : null;
  }
}

final _uuid = RegExp(
  r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
);

/// The `from` target, accepted only if it is an in-app path (never another
/// site), so a crafted link can't redirect the user elsewhere.
Uri? _safeFrom(Uri location) {
  final raw = location.queryParameters['from'];
  if (raw == null) return null;
  final uri = Uri.tryParse(raw);
  if (uri == null ||
      uri.hasScheme ||
      uri.hasAuthority ||
      !uri.path.startsWith('/')) {
    return null;
  }
  return uri;
}

final routerProvider = Provider<GoRouter>((ref) {
  // GoRouter re-runs `redirect` whenever this notifier changes.
  final authState = ValueNotifier<AuthState>(ref.read(authControllerProvider));
  ref.listen<AuthState>(authControllerProvider, (previous, next) {
    // Fresh details for the same signed-in user (e.g. a new display name)
    // don't change where anyone may go, so they must not re-run navigation:
    // a refresh then could undo a screen that was just closed.
    final sameUser =
        previous is Authenticated &&
        next is Authenticated &&
        previous.user.id == next.user.id;
    if (!sameUser) authState.value = next;
  });

  String? query(GoRouterState state, String name) {
    final value = state.uri.queryParameters[name];
    return value == null || value.isEmpty ? null : value;
  }

  final router = GoRouter(
    initialLocation: Routes.splash,
    refreshListenable: authState,
    redirect: (context, state) => authRedirect(authState.value, state.uri),
    routes: [
      GoRoute(
        path: Routes.splash,
        builder: (context, state) => const SplashScreen(),
      ),
      GoRoute(
        path: Routes.signIn,
        builder: (context, state) =>
            LoginScreen(initialEmail: query(state, 'email')),
      ),
      GoRoute(
        path: Routes.register,
        builder: (context, state) => const RegisterScreen(),
      ),
      GoRoute(
        path: Routes.verifyEmail,
        builder: (context, state) => VerifyEmailScreen(
          // A new key per token, so opening a second link restarts the screen.
          key: ValueKey('verify-${query(state, 'token')}'),
          token: query(state, 'token'),
          email: query(state, 'email'),
        ),
      ),
      GoRoute(
        path: Routes.forgotPassword,
        builder: (context, state) =>
            ForgotPasswordScreen(initialEmail: query(state, 'email')),
      ),
      GoRoute(
        path: Routes.resetPassword,
        builder: (context, state) => ResetPasswordScreen(
          key: ValueKey('reset-${query(state, 'token')}'),
          token: query(state, 'token'),
          email: query(state, 'email'),
        ),
      ),
      GoRoute(
        path: Routes.home,
        builder: (context, state) => const HomeScreen(),
      ),
      GoRoute(
        path: Routes.myProfile,
        builder: (context, state) => const MyProfileScreen(),
      ),
      GoRoute(
        path: Routes.editProfile,
        builder: (context, state) => const EditProfileScreen(),
      ),
      GoRoute(
        path: Routes.mySkills,
        builder: (context, state) => const MySkillsScreen(),
      ),
      GoRoute(
        path: Routes.addSkill,
        builder: (context, state) => AddSkillScreen(
          initialType: query(state, 'type') == SkillType.learn.apiValue
              ? SkillType.learn
              : SkillType.teach,
        ),
      ),
      GoRoute(
        path: '/skills/:listingId/edit',
        builder: (context, state) =>
            EditSkillScreen(listingId: state.pathParameters['listingId']!),
      ),
      GoRoute(
        path: Routes.discover,
        builder: (context, state) => const DiscoveryHomeScreen(),
      ),
      GoRoute(
        path: Routes.discoverSearch,
        builder: (context, state) {
          final categoryId = query(state, 'categoryId');
          return StudentSearchScreen(
            initialFilters: DiscoveryFilters(
              query: query(state, 'q') ?? '',
              category: categoryId == null
                  ? null
                  : NamedRef(
                      id: categoryId,
                      name: query(state, 'categoryName') ?? 'Category',
                    ),
            ),
          );
        },
      ),
      GoRoute(
        path: Routes.discoverMatches,
        builder: (context, state) => const MatchesScreen(),
      ),
      GoRoute(
        path: '/students/:userId',
        builder: (context, state) =>
            PublicProfileScreen(userId: state.pathParameters['userId']!),
      ),
      GoRoute(
        path: '/students/:userId/request',
        builder: (context, state) => RequestToLearnScreen(
          userId: state.pathParameters['userId']!,
          initialSkillId: query(state, 'skillId'),
        ),
      ),
      GoRoute(
        path: Routes.learningRequests,
        builder: (context, state) => RequestsScreen(
          initialBox: query(state, 'box') == RequestBox.sent.name
              ? RequestBox.sent
              : RequestBox.received,
        ),
      ),
      GoRoute(
        path: '/requests/:requestId',
        builder: (context, state) =>
            RequestDetailsScreen(requestId: state.pathParameters['requestId']!),
      ),
      GoRoute(
        path: Routes.mySessions,
        builder: (context, state) => MySessionsScreen(
          initialView: SessionView.values.firstWhere(
            (v) => v.apiValue == query(state, 'view'),
            orElse: () => SessionView.upcoming,
          ),
        ),
      ),
      GoRoute(
        path: '/sessions/:sessionId',
        builder: (context, state) =>
            SessionDetailsScreen(sessionId: state.pathParameters['sessionId']!),
      ),
      GoRoute(
        path: '/sessions/:sessionId/reschedule',
        builder: (context, state) =>
            RescheduleScreen(sessionId: state.pathParameters['sessionId']!),
      ),
      GoRoute(
        path: '/sessions/:sessionId/video',
        builder: (context, state) =>
            VideoCallScreen(sessionId: state.pathParameters['sessionId']!),
      ),
      GoRoute(
        path: '/sessions/:sessionId/review',
        builder: (context, state) =>
            WriteReviewScreen(sessionId: state.pathParameters['sessionId']!),
      ),
      GoRoute(
        path: Routes.notifications,
        builder: (context, state) => const NotificationsScreen(),
      ),
      GoRoute(
        path: Routes.creditHistory,
        builder: (context, state) => const CreditHistoryScreen(),
      ),
      GoRoute(
        path: Routes.chats,
        builder: (context, state) => const ConversationsScreen(),
      ),
      GoRoute(
        path: '/chats/:conversationId',
        // Conversation ids are UUIDs; anything else goes to the list.
        redirect: (context, state) =>
            _uuid.hasMatch(state.pathParameters['conversationId'] ?? '')
            ? null
            : Routes.chats,
        builder: (context, state) => ChatScreen(
          // Keyed by id, so opening another conversation starts a fresh screen.
          key: ValueKey('chat-${state.pathParameters['conversationId']}'),
          conversationId: state.pathParameters['conversationId']!,
        ),
      ),
    ],
  );

  ref.onDispose(() {
    router.dispose();
    authState.dispose();
  });
  return router;
});
