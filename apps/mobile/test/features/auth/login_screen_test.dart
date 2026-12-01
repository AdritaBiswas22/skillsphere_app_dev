import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';

import '../../helpers/fakes.dart';
import '../../helpers/pump_app.dart';

const _email = 'maya.fernandes@student.northbridge.example';
const _password = 'blue-river-lantern-42';

void main() {
  late InMemoryTokenStorage storage;

  setUp(() => storage = InMemoryTokenStorage());

  Future<void> fillAndSubmit(
    WidgetTester tester, {
    String email = _email,
    String password = _password,
  }) async {
    await typeInto(tester, 'login.email', email);
    await typeInto(tester, 'login.password', password);
    await tapOn(tester, find.byKey(const Key('login.submit')));
    await settle(tester);
  }

  testWidgets('shows field errors and sends nothing when the form is empty', (
    tester,
  ) async {
    final api = fakeApi({});
    await pumpApp(tester, storage: storage, adapter: api);

    await tapOn(tester, find.byKey(const Key('login.submit')));
    await tester.pumpAndSettle();

    expect(find.text('Enter your university email.'), findsOneWidget);
    expect(find.text('Enter your password.'), findsOneWidget);
    expect(api.count(ApiPaths.login), 0);
  });

  testWidgets('signs in, stores both tokens and opens home', (tester) async {
    final api = fakeApi({
      ApiPaths.login: (_) => FakeResponse(200, {
        ...tokenPairJson(accessToken1, refreshToken1),
        'user': userJson(),
      }),
    });
    await pumpApp(tester, storage: storage, adapter: api);

    await fillAndSubmit(
      tester,
      email: '  Maya.Fernandes@Student.Northbridge.Example ',
    );

    expect(find.text('Welcome, Maya F.!'), findsOneWidget);
    expect(storage.accessToken, accessToken1);
    expect(storage.refreshToken, refreshToken1);
    // Home also loads its booking summary, so pick out the login request.
    final login = api.requests.singleWhere((r) => r.path == ApiPaths.login);
    expect((login.data as Map)['email'], _email); // normalised before sending
    expect(login.authorization, isNull); // login is public
  });

  testWidgets('ignores a second tap while signing in (no duplicate request)', (
    tester,
  ) async {
    final api = fakeApi({
      ApiPaths.login: (_) => FakeResponse(200, {
        ...tokenPairJson(accessToken1, refreshToken1),
        'user': userJson(),
      }, const Duration(milliseconds: 200)),
    });
    await pumpApp(tester, storage: storage, adapter: api);
    await typeInto(tester, 'login.email', _email);
    await typeInto(tester, 'login.password', _password);

    await tapOn(tester, find.byKey(const Key('login.submit')));
    await tester.pump();
    await tester.tap(
      find.byKey(const Key('login.submit')),
      warnIfMissed: false,
    );
    await tester.pump();
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 300)),
    );
    await tester.pumpAndSettle();

    expect(api.count(ApiPaths.login), 1);
  });

  testWidgets(
    'after a failed attempt, the corrected password is what gets sent',
    (tester) async {
      final api = fakeApi({
        ApiPaths.login: (r) => (r.data as Map)['password'] == _password
            ? FakeResponse(200, {
                ...tokenPairJson(accessToken1, refreshToken1),
                'user': userJson(),
              })
            : FakeResponse(401, errorJson(401, 'INVALID_CREDENTIALS')),
      });
      await pumpApp(tester, storage: storage, adapter: api);

      await fillAndSubmit(tester, password: 'old-password-123');
      expect(find.text('Incorrect email or password.'), findsOneWidget);

      await typeInto(tester, 'login.password', _password);
      await tapOn(tester, find.byKey(const Key('login.submit')));
      await settle(tester);

      final logins = api.requests.where((r) => r.path == ApiPaths.login);
      expect(logins.map((r) => (r.data as Map)['password']).toList(), [
        'old-password-123',
        _password,
      ]);
      expect(find.text('Welcome, Maya F.!'), findsOneWidget);
    },
  );

  testWidgets('wrong password: clear message, nothing stored', (tester) async {
    await pumpApp(
      tester,
      storage: storage,
      adapter: fakeApi({
        ApiPaths.login: (_) =>
            FakeResponse(401, errorJson(401, 'INVALID_CREDENTIALS')),
      }),
    );

    await fillAndSubmit(tester);

    expect(find.text('Incorrect email or password.'), findsOneWidget);
    expect(storage.refreshToken, isNull);
  });

  testWidgets('unverified account: explains and offers "Verify email"', (
    tester,
  ) async {
    await pumpApp(
      tester,
      storage: storage,
      adapter: fakeApi({
        ApiPaths.login: (_) =>
            FakeResponse(403, errorJson(403, 'EMAIL_NOT_VERIFIED')),
      }),
    );

    await fillAndSubmit(tester);
    expect(
      find.text('Please verify your university email before signing in.'),
      findsOneWidget,
    );

    await tapOn(tester, find.byKey(const Key('login.verifyEmail')));
    await settle(tester);

    expect(find.text('Check your inbox'), findsOneWidget);
    expect(find.textContaining(_email), findsWidgets);
  });

  for (final (code, status, expected) in [
    (
      'ACCOUNT_SUSPENDED',
      403,
      'This account has been suspended. Please contact SkillSphere support.',
    ),
    (
      'RATE_LIMITED',
      429,
      'Too many attempts. Please wait a few minutes and try again.',
    ),
  ]) {
    testWidgets('$code is explained', (tester) async {
      await pumpApp(
        tester,
        storage: storage,
        adapter: fakeApi({
          ApiPaths.login: (_) => FakeResponse(status, errorJson(status, code)),
        }),
      );

      await fillAndSubmit(tester);

      expect(find.text(expected), findsOneWidget);
    });
  }

  testWidgets('network failure is explained', (tester) async {
    await pumpApp(
      tester,
      storage: storage,
      adapter: fakeApi({ApiPaths.login: (_) => const FakeResponse.offline()}),
    );

    await fillAndSubmit(tester);

    expect(
      find.text(
        "Can't reach SkillSphere. Check your connection and try again.",
      ),
      findsOneWidget,
    );
  });

  testWidgets(
    'links open registration and forgot-password (with the typed email)',
    (tester) async {
      await pumpApp(tester, storage: storage, adapter: fakeApi({}));

      await typeInto(tester, 'login.email', _email);
      await tapOn(tester, find.byKey(const Key('login.forgotPassword')));
      await settle(tester);
      expect(find.text('Forgot your password?'), findsOneWidget);
      final emailField = tester.widget<EditableText>(
        find.descendant(
          of: find.byKey(const Key('forgot.email')),
          matching: find.byType(EditableText),
        ),
      );
      expect(emailField.controller.text, _email);

      router(tester).go(Routes.signIn);
      await settle(tester);
      await tapOn(tester, find.byKey(const Key('login.register')));
      await settle(tester);
      expect(find.text('Join SkillSphere'), findsOneWidget);
    },
  );

  testWidgets('the password visibility toggle shows and hides the password', (
    tester,
  ) async {
    await pumpApp(tester, storage: storage, adapter: fakeApi({}));
    EditableText editable() => tester.widget<EditableText>(
      find.descendant(
        of: find.byKey(const Key('login.password')),
        matching: find.byType(EditableText),
      ),
    );

    expect(editable().obscureText, isTrue);
    await tapOn(tester, find.byTooltip('Show password'));
    await tester.pumpAndSettle();
    expect(editable().obscureText, isFalse);
    expect(find.byTooltip('Hide password'), findsOneWidget);
  });
}
