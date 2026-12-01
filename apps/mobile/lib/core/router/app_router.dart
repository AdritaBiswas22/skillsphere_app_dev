import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../features/auth/application/auth_controller.dart';
import '../../features/auth/presentation/sign_in_placeholder_screen.dart';
import '../../features/home/presentation/home_screen.dart';
import '../../shared/widgets/splash_screen.dart';

/// Route paths, in one place.
abstract final class Routes {
  static const splash = '/splash';
  static const signIn = '/sign-in';
  static const home = '/home';

  /// Screens that work without signing in. Phase 5 adds register,
  /// verify-email, forgot-password and reset-password here.
  static const public = {signIn};
}

/// Where to send the user, given the auth state and the requested location.
/// Returns null to stay. Pure function, so it's easy to test.
String? authRedirect(AuthState auth, String location) {
  switch (auth) {
    case AuthLoading():
      return location == Routes.splash ? null : Routes.splash;
    case Unauthenticated():
      return Routes.public.contains(location) ? null : Routes.signIn;
    case Authenticated():
      final onEntryScreen =
          location == Routes.splash || Routes.public.contains(location);
      return onEntryScreen ? Routes.home : null;
  }
}

final routerProvider = Provider<GoRouter>((ref) {
  // GoRouter re-runs `redirect` whenever this notifier changes.
  final authState = ValueNotifier<AuthState>(ref.read(authControllerProvider));
  ref.listen<AuthState>(
    authControllerProvider,
    (_, next) => authState.value = next,
  );

  final router = GoRouter(
    initialLocation: Routes.splash,
    refreshListenable: authState,
    redirect: (context, state) =>
        authRedirect(authState.value, state.matchedLocation),
    routes: [
      GoRoute(
        path: Routes.splash,
        builder: (context, state) => const SplashScreen(),
      ),
      GoRoute(
        path: Routes.signIn,
        builder: (context, state) => const SignInPlaceholderScreen(),
      ),
      GoRoute(
        path: Routes.home,
        builder: (context, state) => const HomeScreen(),
      ),
    ],
  );

  ref.onDispose(() {
    router.dispose();
    authState.dispose();
  });
  return router;
});
