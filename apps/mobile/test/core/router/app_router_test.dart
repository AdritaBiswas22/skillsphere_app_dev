import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/app.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';
import 'package:skillsphere/features/auth/data/auth_models.dart';

import '../../helpers/fakes.dart';
import '../../helpers/test_container.dart';

void main() {
  group('authRedirect (route protection rules)', () {
    final user = AuthUser.fromJson(userJson());
    const loading = AuthLoading();
    const signedOut = Unauthenticated();
    final signedIn = Authenticated(user);

    test('while checking the session, everything shows the splash screen', () {
      expect(authRedirect(loading, Routes.splash), isNull);
      expect(authRedirect(loading, Routes.home), Routes.splash);
      expect(authRedirect(loading, Routes.signIn), Routes.splash);
    });

    test('signed out: protected screens redirect to sign-in, public screens are allowed', () {
      expect(authRedirect(signedOut, Routes.home), Routes.signIn);
      expect(authRedirect(signedOut, Routes.splash), Routes.signIn);
      expect(authRedirect(signedOut, Routes.signIn), isNull);
      expect(
        authRedirect(
          const Unauthenticated(UnauthenticatedReason.sessionExpired),
          Routes.home,
        ),
        Routes.signIn,
      );
    });

    test(
      'signed in: the splash and sign-in screens go to home; home is allowed',
      () {
        expect(authRedirect(signedIn, Routes.splash), Routes.home);
        expect(authRedirect(signedIn, Routes.signIn), Routes.home);
        expect(authRedirect(signedIn, Routes.home), isNull);
      },
    );
  });

  group('navigation in the running app', () {
    Future<void> pumpApp(
      WidgetTester tester, {
      required InMemoryTokenStorage storage,
      required FakeHttpAdapter adapter,
    }) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: fakeOverrides(storage: storage, adapter: adapter),
          child: const SkillSphereApp(),
        ),
      );
      // Let the startup check (fake network) finish, then let the router react.
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 50)),
      );
      await tester.pumpAndSettle();
    }

    testWidgets('with no stored session the app shows the sign-in screen', (
      tester,
    ) async {
      await pumpApp(
        tester,
        storage: InMemoryTokenStorage(),
        adapter: FakeHttpAdapter((_) => const FakeResponse(404)),
      );

      expect(find.text('Sign in to continue.'), findsOneWidget);
    });

    testWidgets(
      'a valid stored session opens home, and signing out returns to sign-in',
      (tester) async {
        final storage = InMemoryTokenStorage(
          accessToken: accessToken2,
          refreshToken: refreshToken1,
        );
        final adapter = FakeHttpAdapter(
          (r) => r.path == ApiPaths.me
              ? FakeResponse(200, userJson())
              : const FakeResponse(204),
        );
        await pumpApp(tester, storage: storage, adapter: adapter);

        expect(find.text('Welcome, Maya F.!'), findsOneWidget);
        expect(find.text('Northbridge University'), findsOneWidget);

        await tester.tap(find.text('Sign out'));
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 50)),
        );
        await tester.pumpAndSettle();

        expect(find.text('Sign in to continue.'), findsOneWidget);
        expect(storage.refreshToken, isNull);
        expect(adapter.count(ApiPaths.logout), 1);
      },
    );

    testWidgets('an ended session shows the "session has ended" message', (
      tester,
    ) async {
      await pumpApp(
        tester,
        storage: InMemoryTokenStorage(
          accessToken: accessToken1,
          refreshToken: refreshToken1,
        ),
        adapter: FakeHttpAdapter(
          (_) => FakeResponse(401, errorJson(401, 'INVALID_REFRESH_TOKEN')),
        ),
      );

      expect(
        find.text('Your session has ended. Please sign in again.'),
        findsOneWidget,
      );
    });

    testWidgets('server unreachable: explains it and offers "Try again"', (
      tester,
    ) async {
      await pumpApp(
        tester,
        storage: InMemoryTokenStorage(
          accessToken: accessToken2,
          refreshToken: refreshToken1,
        ),
        adapter: FakeHttpAdapter((_) => const FakeResponse.offline()),
      );

      expect(find.textContaining("Couldn't reach SkillSphere"), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Try again'), findsOneWidget);
    });
  });
}
