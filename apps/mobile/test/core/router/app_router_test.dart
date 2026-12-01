import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/app.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';
import 'package:skillsphere/features/auth/data/auth_models.dart';

import '../../helpers/fakes.dart';
import '../../helpers/pump_app.dart';

String? redirect(AuthState auth, String location) =>
    authRedirect(auth, Uri.parse(location));

void main() {
  group('authRedirect (route protection rules)', () {
    final signedIn = Authenticated(AuthUser.fromJson(userJson()));
    const signedOut = Unauthenticated();
    const loading = AuthLoading();

    test(
      'profile and skills screens are protected and survive the startup check',
      () {
        final protected = [
          Routes.myProfile,
          Routes.editProfile,
          Routes.mySkills,
          Routes.addSkill,
          Routes.editSkill('abc'),
          Routes.student('abc'),
          Routes.discover,
          Routes.discoverSearch,
          Routes.discoverMatches,
          Routes.discoverSearchWith(query: 'py'),
          Routes.learningRequests,
          Routes.learningRequest('abc'),
          Routes.requestToLearn('abc', skillId: 's'),
          Routes.mySessions,
          Routes.session('abc'),
          Routes.rescheduleSession('abc'),
        ];
        for (final path in protected) {
          expect(redirect(signedOut, path), Routes.signIn, reason: path);
          expect(redirect(signedIn, path), isNull, reason: path);
        }
        // A link to /skills opened at app start lands there once signed in.
        final waiting = redirect(loading, Routes.mySkills)!;
        expect(redirect(signedIn, waiting), Routes.mySkills);
        expect(Routes.addSkillWith(type: 'LEARN'), '/skills/add?type=LEARN');
        expect(
          Routes.discoverSearchWith(
            categoryId: 'c1',
            categoryName: 'Music & Arts',
          ),
          '/discover/search?categoryId=c1&categoryName=Music+%26+Arts',
        );
      },
    );

    test('while checking the session, everything waits on the splash screen and remembers the target', () {
      expect(redirect(loading, Routes.splash), isNull);
      final target = redirect(loading, '/verify-email?token=abc')!;
      expect(Uri.parse(target).path, Routes.splash);
      expect(
        Uri.parse(target).queryParameters['from'],
        '/verify-email?token=abc',
      );
    });

    test(
      'signed out: public screens are allowed, protected ones go to sign-in',
      () {
        for (final path in Routes.public) {
          expect(redirect(signedOut, path), isNull, reason: path);
        }
        expect(redirect(signedOut, Routes.home), Routes.signIn);
        expect(
          redirect(
            const Unauthenticated(UnauthenticatedReason.sessionExpired),
            Routes.home,
          ),
          Routes.signIn,
        );
      },
    );

    test('signed in: sign-in/register/forgot go home; email-link screens stay reachable', () {
      expect(redirect(signedIn, Routes.signIn), Routes.home);
      expect(redirect(signedIn, Routes.register), Routes.home);
      expect(redirect(signedIn, Routes.forgotPassword), Routes.home);
      expect(redirect(signedIn, Routes.home), isNull);
      expect(redirect(signedIn, '/verify-email?token=abc'), isNull);
      expect(redirect(signedIn, '/reset-password?token=abc'), isNull);
    });

    test('after the check, the remembered link is opened', () {
      const from = '/splash?from=%2Fverify-email%3Ftoken%3Dabc';
      expect(redirect(signedOut, from), '/verify-email?token=abc');
      expect(redirect(signedIn, from), '/verify-email?token=abc');
      expect(
        redirect(signedOut, '/splash?from=%2Fhome'),
        Routes.signIn,
      ); // protected: sign in first
      expect(redirect(signedIn, '/splash?from=%2Fsign-in'), Routes.home);
      expect(redirect(signedIn, Routes.splash), Routes.home);
      expect(redirect(signedOut, Routes.splash), Routes.signIn);
    });

    test('a full https deep link (as Android delivers it) is remembered as its in-app path', () {
      const link = 'https://app.skillsphere.example/verify-email?token=abc';
      final target = Uri.parse(redirect(loading, link)!);
      expect(target.queryParameters['from'], '/verify-email?token=abc');
      expect(redirect(signedOut, target.toString()), '/verify-email?token=abc');
    });

    test('a crafted "from" pointing outside the app is ignored', () {
      for (final evil in [
        'https://evil.example/x',
        '//evil.example/x',
        'javascript:alert(1)',
      ]) {
        final location = Uri(
          path: Routes.splash,
          queryParameters: {'from': evil},
        ).toString();
        expect(redirect(signedOut, location), Routes.signIn, reason: evil);
        expect(redirect(signedIn, location), Routes.home, reason: evil);
      }
    });
  });

  group('navigation in the running app', () {
    testWidgets('with no stored session the app opens the sign-in screen', (
      tester,
    ) async {
      await pumpApp(
        tester,
        storage: InMemoryTokenStorage(),
        adapter: fakeApi({}),
      );

      expect(find.text('Welcome back'), findsOneWidget);
    });

    testWidgets('signed out, protected screens are unreachable', (
      tester,
    ) async {
      await pumpApp(
        tester,
        storage: InMemoryTokenStorage(),
        adapter: fakeApi({}),
        goTo: Routes.home,
      );

      expect(find.text('Welcome back'), findsOneWidget);
      expect(find.textContaining('Welcome, '), findsNothing);
    });

    testWidgets(
      'a valid stored session opens home; signed in, sign-in redirects to home',
      (tester) async {
        final storage = InMemoryTokenStorage(
          accessToken: accessToken2,
          refreshToken: refreshToken1,
        );
        await pumpApp(
          tester,
          storage: storage,
          adapter: fakeApi({ApiPaths.me: (_) => FakeResponse(200, userJson())}),
          goTo: Routes.signIn,
        );

        expect(find.text('Welcome, Maya F.!'), findsOneWidget);
        expect(find.text('Northbridge University'), findsOneWidget);
      },
    );

    testWidgets(
      'signing out (after confirming) clears tokens and returns to sign-in',
      (tester) async {
        final storage = InMemoryTokenStorage(
          accessToken: accessToken2,
          refreshToken: refreshToken1,
        );
        final api = fakeApi({
          ApiPaths.me: (_) => FakeResponse(200, userJson()),
          ApiPaths.logout: (_) => const FakeResponse(204),
        });
        await pumpApp(tester, storage: storage, adapter: api);

        await tapOn(tester, find.byKey(const Key('home.signOut')));
        await tester.pumpAndSettle();
        await tapOn(tester, find.byKey(const Key('home.confirmSignOut')));
        await settle(tester);

        expect(find.text('Welcome back'), findsOneWidget);
        expect(storage.refreshToken, isNull);
        expect(
          (api.requests.singleWhere((r) => r.path == ApiPaths.logout).data
              as Map)['refreshToken'],
          refreshToken1,
        );
      },
    );

    testWidgets('cancelling the sign-out dialog keeps the session', (
      tester,
    ) async {
      final storage = InMemoryTokenStorage(
        accessToken: accessToken2,
        refreshToken: refreshToken1,
      );
      await pumpApp(
        tester,
        storage: storage,
        adapter: fakeApi({ApiPaths.me: (_) => FakeResponse(200, userJson())}),
      );

      await tapOn(tester, find.byKey(const Key('home.signOut')));
      await tester.pumpAndSettle();
      await tapOn(tester, find.text('Cancel'));
      await settle(tester);

      expect(find.text('Welcome, Maya F.!'), findsOneWidget);
      expect(storage.refreshToken, refreshToken1);
    });

    testWidgets(
      'a session that expires while using the app returns to sign-in with an explanation',
      (tester) async {
        final storage = InMemoryTokenStorage(
          accessToken: accessToken2,
          refreshToken: refreshToken1,
        );
        await pumpApp(
          tester,
          storage: storage,
          adapter: fakeApi({ApiPaths.me: (_) => FakeResponse(200, userJson())}),
        );
        expect(find.text('Welcome, Maya F.!'), findsOneWidget);

        // What the API client does when a refresh is rejected:
        ProviderScope.containerOf(tester.element(find.byType(SkillSphereApp)))
            .read(authControllerProvider.notifier)
            .onSessionExpired();
        await settle(tester);

        expect(find.byKey(const Key('login.sessionExpired')), findsOneWidget);
        expect(
          find.text('Your session has ended. Please sign in again.'),
          findsOneWidget,
        );
      },
    );

    testWidgets('an ended session at startup shows the explanation', (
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

    testWidgets(
      'server unreachable at startup: explains it and offers "Try again"',
      (tester) async {
        await pumpApp(
          tester,
          storage: InMemoryTokenStorage(
            accessToken: accessToken2,
            refreshToken: refreshToken1,
          ),
          adapter: FakeHttpAdapter((_) => const FakeResponse.offline()),
        );

        expect(
          find.textContaining("Couldn't reach SkillSphere"),
          findsOneWidget,
        );
        expect(find.widgetWithText(TextButton, 'Try again'), findsOneWidget);
      },
    );
  });
}
