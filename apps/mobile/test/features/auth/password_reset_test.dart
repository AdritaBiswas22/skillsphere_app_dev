import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';

import '../../helpers/fakes.dart';
import '../../helpers/pump_app.dart';

const _token = 'r7Xc1g3jKlMnOpQrStUvWxYz9876543210fedcbaDCBA';
const _email = 'ana.silva@student.northbridge.example';
const _requested =
    'If an account exists for this email, a password reset link has been sent.';
const _newPassword = 'green-harbour-sunset-77';

void main() {
  late InMemoryTokenStorage storage;

  setUp(() => storage = InMemoryTokenStorage());

  group('forgot password', () {
    testWidgets('shows the same generic confirmation for any email', (
      tester,
    ) async {
      final api = fakeApi({
        ApiPaths.forgotPassword: (_) =>
            FakeResponse(202, messageJson(_requested)),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.forgotPassword,
      );

      await typeInto(
        tester,
        'forgot.email',
        'Ghost@Student.Northbridge.Example',
      );
      await tapOn(tester, find.byKey(const Key('forgot.submit')));
      await settle(tester);

      expect(find.text('Check your email'), findsOneWidget);
      expect(find.textContaining(_requested), findsOneWidget);
      expect(
        (api.requests.single.data as Map)['email'],
        'ghost@student.northbridge.example',
      );
      expect(find.textContaining('no account'), findsNothing);

      await tapOn(tester, find.byKey(const Key('forgot.haveCode')));
      await settle(tester);
      expect(find.text('Choose a new password'), findsOneWidget);
    });

    testWidgets('validates the email first', (tester) async {
      final api = fakeApi({});
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.forgotPassword,
      );

      await tapOn(tester, find.byKey(const Key('forgot.submit')));
      await tester.pumpAndSettle();

      expect(find.text('Enter your university email.'), findsOneWidget);
      expect(api.requests, isEmpty);
    });
  });

  group('reset password', () {
    Future<void> fillNewPassword(
      WidgetTester tester, {
      String password = _newPassword,
      String? confirm,
    }) async {
      await typeInto(tester, 'reset.password', password);
      await typeInto(tester, 'reset.confirm', confirm ?? password);
      await tapOn(tester, find.byKey(const Key('reset.submit')));
      await settle(tester);
    }

    testWidgets(
      'a link opens the screen with the code filled in; success offers sign-in',
      (tester) async {
        final api = fakeApi({
          ApiPaths.resetPassword: (_) => FakeResponse(
            200,
            messageJson(
              'Your password has been changed and all devices were logged out. Please log in again.',
            ),
          ),
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: '${Routes.resetPassword}?token=$_token',
        );

        await fillNewPassword(tester);

        expect(find.text('Password changed'), findsOneWidget);
        expect(api.requests.single.data, {
          'token': _token,
          'newPassword': _newPassword,
          'confirmPassword': _newPassword,
        });
        await tapOn(tester, find.byKey(const Key('reset.goToSignIn')));
        await settle(tester);
        expect(find.text('Welcome back'), findsOneWidget);
      },
    );

    testWidgets('an expired link explains it and leads to a new request', (
      tester,
    ) async {
      final api = fakeApi({
        ApiPaths.resetPassword: (_) =>
            FakeResponse(400, errorJson(400, 'INVALID_OR_EXPIRED_TOKEN')),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: '${Routes.resetPassword}?token=$_token',
      );

      await fillNewPassword(tester);

      expect(
        find.text(
          'This link or code is invalid, has expired or was already used.',
        ),
        findsOneWidget,
      );
      await tapOn(tester, find.byKey(const Key('reset.requestNewLink')));
      await settle(tester);
      expect(find.text('Forgot your password?'), findsOneWidget);
    });

    testWidgets('checks the new password and confirmation before sending', (
      tester,
    ) async {
      final api = fakeApi({});
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.resetPasswordWith(email: _email),
      );

      await typeInto(tester, 'reset.code', _token);
      await fillNewPassword(
        tester,
        password: 'ana.silva-new-1',
        confirm: 'something-else-2',
      );

      expect(find.text("Don't include your email name."), findsOneWidget);
      expect(find.text("Passwords don't match."), findsOneWidget);
      expect(api.requests, isEmpty);
    });

    testWidgets("the server's weak-password message is shown", (tester) async {
      final api = fakeApi({
        ApiPaths.resetPassword: (_) => const FakeResponse(400, {
          'statusCode': 400,
          'error': 'Bad Request',
          'code': 'WEAK_PASSWORD',
          'message': ['newPassword must not contain your email name'],
        }),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: '${Routes.resetPassword}?token=$_token',
      );

      await fillNewPassword(tester);

      expect(
        find.text('Password must not contain your email name'),
        findsOneWidget,
      );
    });

    testWidgets('resetting while signed in also ends the local session', (
      tester,
    ) async {
      storage = InMemoryTokenStorage(
        accessToken: accessToken2,
        refreshToken: refreshToken1,
      );
      final api = fakeApi({
        ApiPaths.me: (_) => FakeResponse(200, userJson()),
        ApiPaths.resetPassword: (_) =>
            FakeResponse(200, messageJson('Your password has been changed.')),
        ApiPaths.logout: (_) => const FakeResponse(204),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: '${Routes.resetPassword}?token=$_token',
      );

      await fillNewPassword(tester);

      expect(find.text('Password changed'), findsOneWidget);
      expect(storage.refreshToken, isNull);
    });
  });
}
