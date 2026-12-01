import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';

import '../../helpers/fakes.dart';
import '../../helpers/pump_app.dart';

const _token = 'q9Vd0f2kLmNoPqRsTuVwXyZ0123456789abcdefABCD';
const _email = 'ana.silva@student.northbridge.example';
const _resent =
    'If an unverified account exists for this email, a new verification link has been sent.';

void main() {
  late InMemoryTokenStorage storage;

  setUp(() => storage = InMemoryTokenStorage());

  testWidgets(
    'opening the email link verifies automatically and offers sign-in',
    (tester) async {
      final api = fakeApi({
        ApiPaths.verifyEmail: (_) => FakeResponse(
          200,
          messageJson('Your email address is verified. You can now log in.'),
        ),
      });

      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.verifyEmailWith(token: _token),
      );

      expect(find.text('Email verified'), findsOneWidget);
      expect(api.count(ApiPaths.verifyEmail), 1);
      expect((api.requests.single.data as Map)['token'], _token);

      await tapOn(tester, find.byKey(const Key('verify.goToSignIn')));
      await settle(tester);
      expect(find.text('Welcome back'), findsOneWidget);
    },
  );

  testWidgets(
    'an expired or used link shows why and lets the student request a new one',
    (tester) async {
      final api = fakeApi({
        ApiPaths.verifyEmail: (_) =>
            FakeResponse(400, errorJson(400, 'INVALID_OR_EXPIRED_TOKEN')),
        ApiPaths.resendVerification: (_) =>
            FakeResponse(202, messageJson(_resent)),
      });

      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.verifyEmailWith(token: _token, email: _email),
      );

      expect(
        find.textContaining('invalid, has expired or was already used'),
        findsOneWidget,
      );

      await tapOn(tester, find.byKey(const Key('verify.resend')));
      await settle(tester);

      expect(find.text(_resent), findsOneWidget);
      expect((api.requests.last.data as Map)['email'], _email);
      // Cool-down: the button is disabled after sending.
      final button = tester.widget<OutlinedButton>(
        find.byKey(const Key('verify.resend')),
      );
      expect(button.onPressed, isNull);
    },
  );

  testWidgets(
    'after registering, the code (or the pasted link) can be entered by hand',
    (tester) async {
      final api = fakeApi({
        ApiPaths.verifyEmail: (_) => FakeResponse(
          200,
          messageJson('Your email address is verified. You can now log in.'),
        ),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.verifyEmailWith(email: _email),
      );
      expect(api.count(ApiPaths.verifyEmail), 0); // nothing sent without a code

      await typeInto(
        tester,
        'verify.code',
        'https://app.skillsphere.example/verify-email?token=$_token',
      );
      await tapOn(tester, find.byKey(const Key('verify.submit')));
      await settle(tester);

      expect(find.text('Email verified'), findsOneWidget);
      expect((api.requests.single.data as Map)['token'], _token);
    },
  );

  testWidgets('a malformed code is rejected without calling the server', (
    tester,
  ) async {
    final api = fakeApi({});
    await pumpApp(
      tester,
      storage: storage,
      adapter: api,
      goTo: Routes.verifyEmail,
    );

    await typeInto(tester, 'verify.code', 'not-a-code');
    await tapOn(tester, find.byKey(const Key('verify.submit')));
    await tester.pumpAndSettle();

    expect(
      find.text("That code doesn't look right. Copy it again from the email."),
      findsOneWidget,
    );
    expect(api.requests, isEmpty);
  });

  testWidgets('resend respects the rate limit message', (tester) async {
    final api = fakeApi({
      ApiPaths.resendVerification: (_) =>
          FakeResponse(429, errorJson(429, 'RATE_LIMITED')),
    });
    await pumpApp(
      tester,
      storage: storage,
      adapter: api,
      goTo: Routes.verifyEmailWith(email: _email),
    );

    await tapOn(tester, find.byKey(const Key('verify.resend')));
    await settle(tester);

    expect(
      find.text('Too many attempts. Please wait a few minutes and try again.'),
      findsOneWidget,
    );
  });
}
