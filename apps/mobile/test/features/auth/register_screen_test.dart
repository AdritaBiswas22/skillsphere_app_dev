import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';

import '../../helpers/fakes.dart';
import '../../helpers/pump_app.dart';

const _registered =
    'Registration received. Please check your university email for a link to verify your account.';

void main() {
  late InMemoryTokenStorage storage;

  setUp(() => storage = InMemoryTokenStorage());

  Future<void> openRegister(WidgetTester tester, FakeHttpAdapter api) =>
      pumpApp(tester, storage: storage, adapter: api, goTo: Routes.register);

  Future<void> fill(
    WidgetTester tester, {
    String name = 'Ana Silva',
    String email = 'ana.silva@student.northbridge.example',
    String password = 'blue-river-lantern-42',
    String? confirm,
  }) async {
    await typeInto(tester, 'register.name', name);
    await typeInto(tester, 'register.email', email);
    await typeInto(tester, 'register.password', password);
    await typeInto(tester, 'register.confirm', confirm ?? password);
  }

  Future<void> submit(WidgetTester tester) async {
    await tapOn(tester, find.byKey(const Key('register.submit')));
    await settle(tester);
  }

  testWidgets('validates every field before sending', (tester) async {
    final api = fakeApi({});
    await openRegister(tester, api);

    await submit(tester);

    expect(find.text('Enter your full name.'), findsOneWidget);
    expect(find.text('Enter your university email.'), findsOneWidget);
    expect(find.text('Enter a password.'), findsOneWidget);
    expect(find.text('Repeat your password.'), findsOneWidget);
    expect(api.count(ApiPaths.register), 0);
  });

  testWidgets('password rules and confirmation are checked', (tester) async {
    final api = fakeApi({});
    await openRegister(tester, api);

    await fill(tester, password: 'short1', confirm: 'different');
    await submit(tester);
    expect(find.text('Use at least 12 characters.'), findsOneWidget);
    expect(find.text("Passwords don't match."), findsOneWidget);

    await fill(
      tester,
      email: 'ana.silva@student.northbridge.example',
      password: 'ana.silva-rocks-1',
    );
    await submit(tester);
    expect(find.text("Don't include your email name."), findsOneWidget);
    expect(api.count(ApiPaths.register), 0);
  });

  testWidgets(
    'success: sends the form, does NOT sign in, shows verification instructions',
    (tester) async {
      final api = fakeApi({
        ApiPaths.register: (_) => FakeResponse(202, messageJson(_registered)),
      });
      await openRegister(tester, api);

      await fill(
        tester,
        name: '  Ana   Silva ',
        email: ' Ana.Silva@Student.Northbridge.Example ',
      );
      await submit(tester);

      expect(api.requests.single.data, {
        'fullName': 'Ana Silva',
        'email': 'ana.silva@student.northbridge.example',
        'password': 'blue-river-lantern-42',
        'confirmPassword': 'blue-river-lantern-42',
      });
      expect(find.text('Check your inbox'), findsOneWidget);
      expect(
        find.textContaining('ana.silva@student.northbridge.example'),
        findsWidgets,
      );
      expect(storage.accessToken, isNull);
      expect(storage.refreshToken, isNull);
    },
  );

  testWidgets(
    'an already-registered email gets exactly the same result (privacy)',
    (tester) async {
      // The backend answers 202 with the same message for duplicates.
      final api = fakeApi({
        ApiPaths.register: (_) => FakeResponse(202, messageJson(_registered)),
      });
      await openRegister(tester, api);

      await fill(tester, email: 'maya.fernandes@student.northbridge.example');
      await submit(tester);

      expect(find.text('Check your inbox'), findsOneWidget);
      expect(find.textContaining('already'), findsNothing);
    },
  );

  testWidgets(
    "a domain the server doesn't accept is shown on the email field",
    (tester) async {
      final api = fakeApi({
        ApiPaths.register: (_) =>
            FakeResponse(400, errorJson(400, 'UNIVERSITY_DOMAIN_NOT_ALLOWED')),
      });
      await openRegister(tester, api);

      await fill(tester, email: 'ana@gmail.com');
      await submit(tester);

      expect(
        find.text(
          "Use your university email. This email domain isn't part of SkillSphere yet.",
        ),
        findsOneWidget,
      );
      expect(find.text('Check your inbox'), findsNothing);
    },
  );

  testWidgets('server-side password rules (e.g. a common password) are shown', (
    tester,
  ) async {
    final api = fakeApi({
      ApiPaths.register: (_) => const FakeResponse(400, {
        'statusCode': 400,
        'error': 'Bad Request',
        'message': [
          'password is too common - choose something less predictable',
        ],
      }),
    });
    await openRegister(tester, api);

    await fill(tester, password: 'Password1234');
    await submit(tester);

    expect(
      find.text('Password is too common - choose something less predictable'),
      findsOneWidget,
    );
  });
}
