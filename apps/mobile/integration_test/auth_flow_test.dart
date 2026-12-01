// Real end-to-end check of the authentication flow:
// the actual app on an emulator, the actual NestJS backend and Mailpit.
//
// Prerequisites (see docs/SETUP.md):
//   - backend running on the PC (http://localhost:3000), Mailpit running
//   - emulator running
//   flutter test integration_test/auth_flow_test.dart -d emulator-5554 \
//     --dart-define-from-file=env/dev.example.json
//
// Safety: creates one NEW fictional account per run
// (mobile.it.<random>@student.northbridge.example); never touches demo data.
// The password is random and never printed; tokens are compared, never shown.
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/app.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/core/storage/token_storage.dart';

/// Mailpit as seen from the emulator (10.0.2.2 = the PC's localhost).
final _mailpit = Dio(BaseOptions(baseUrl: 'http://10.0.2.2:8025/api/v1'));

String _randomSecret(int length) {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  final random = Random.secure();
  return List.generate(
    length,
    (_) => chars[random.nextInt(chars.length)],
  ).join();
}

/// Newest email to [to] whose subject contains [subject]; returns the token in it.
Future<String> _tokenFromMailpit(String to, String subject) async {
  for (var attempt = 0; attempt < 30; attempt++) {
    final list = await _mailpit.get<Map<String, dynamic>>(
      '/search',
      queryParameters: {'query': 'to:"$to"'},
    );
    final messages = (list.data?['messages'] as List? ?? [])
        .cast<Map<String, dynamic>>();
    final match = messages.where(
      (m) => (m['Subject'] as String).contains(subject),
    );
    if (match.isNotEmpty) {
      final message = await _mailpit.get<Map<String, dynamic>>(
        '/message/${match.first['ID']}',
      );
      final text = message.data?['Text'] as String? ?? '';
      final token = RegExp(r'code in the app: ([A-Za-z0-9_-]{20,})')
          .firstMatch(text)
          ?.group(1);
      if (token != null) return token;
    }
    await Future<void>.delayed(const Duration(milliseconds: 500));
  }
  throw StateError(
    'No "$subject" email for the test account arrived in Mailpit',
  );
}

Future<void> _waitFor(
  WidgetTester tester,
  Finder finder, {
  Duration timeout = const Duration(seconds: 20),
}) async {
  final end = DateTime.now().add(timeout);
  while (DateTime.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 100));
    if (finder.evaluate().isNotEmpty) return;
  }
  throw TestFailure('Timed out waiting for $finder');
}

/// Types like a user: tap the field (focus + keyboard), then enter the text.
/// Tapping first matters: the test framework only re-attaches its simulated
/// keyboard to a field it already typed into if the field is focused again.
Future<void> _type(WidgetTester tester, String key, String text) async {
  final field = find.byKey(Key(key));
  await tester.ensureVisible(field);
  await tester.pump();
  await tester.tap(field);
  await tester.pump(const Duration(milliseconds: 200));
  await tester.enterText(field, text);
  await tester.pump();
  final actual = tester
      .widget<EditableText>(
        find.descendant(of: field, matching: find.byType(EditableText)),
      )
      .controller
      .text;
  if (actual != text) {
    throw TestFailure(
      'Typing into "$key" did not take effect',
    ); // value never printed
  }
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pump();
  await tester.tap(finder);
  await tester.pump();
}

Future<void> _startApp(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox()); // drop any previous app instance
  await tester.pumpWidget(const ProviderScope(child: SkillSphereApp()));
}

ProviderContainer _container(WidgetTester tester) =>
    ProviderScope.containerOf(tester.element(find.byType(SkillSphereApp)));

Future<void> _signIn(WidgetTester tester, String email, String password) async {
  await _waitFor(tester, find.byKey(const Key('login.email')));
  await _type(tester, 'login.email', email);
  await _type(tester, 'login.password', password);
  await _tap(tester, find.byKey(const Key('login.submit')));
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets(
    'register → verify (Mailpit) → login → restore → refresh → logout → reset password',
    (tester) async {
      final email =
          'mobile.it.${_randomSecret(8).toLowerCase()}@student.northbridge.example';
      final password = 'It-${_randomSecret(16)}-9';
      final newPassword = 'It-${_randomSecret(16)}-7';

      // Fresh device state.
      await _startApp(tester);
      await _waitFor(tester, find.text('Welcome back'));
      final storage = _container(tester).read(tokenStorageProvider);
      await storage.clear();

      // 1. A non-university domain is rejected by the server.
      await _tap(tester, find.byKey(const Key('login.register')));
      await _waitFor(tester, find.byKey(const Key('register.name')));
      await _type(tester, 'register.name', 'Mobile Integration Test');
      await _type(tester, 'register.email', 'mobile.it@gmail.com');
      await _type(tester, 'register.password', password);
      await _type(tester, 'register.confirm', password);
      await _tap(tester, find.byKey(const Key('register.submit')));
      await _waitFor(
        tester,
        find.textContaining("isn't part of SkillSphere yet"),
      );
      debugPrint('IT 1/10 domain rejection: OK');

      // 2. Successful registration → verification instructions, not signed in.
      await _type(tester, 'register.email', email);
      await _tap(tester, find.byKey(const Key('register.submit')));
      await _waitFor(tester, find.text('Check your inbox'));
      expect(await storage.readRefreshToken(), isNull);
      debugPrint('IT 2/10 registration: OK');

      // 3. Login before verification is refused with a clear next step.
      _container(tester)
          .read(routerProvider)
          .go(Routes.signInWith(email: email));
      await _signIn(tester, email, password);
      await _waitFor(tester, find.byKey(const Key('login.verifyEmail')));
      debugPrint('IT 3/10 login before verification refused: OK');

      // 4. Verify with the token from the real email in Mailpit (as the link would).
      final verifyToken = await _tokenFromMailpit(
        email,
        'Verify your SkillSphere email',
      );
      _container(tester)
          .read(routerProvider)
          .go(Routes.verifyEmailWith(token: verifyToken, email: email));
      await _waitFor(tester, find.text('Email verified'));
      debugPrint('IT 4/10 email verification via Mailpit: OK');

      // 5. Login after verification → home; tokens persisted in secure storage.
      await _tap(tester, find.byKey(const Key('verify.goToSignIn')));
      await _signIn(tester, email, password);
      await _waitFor(tester, find.text('Welcome, Mobile Integration Test!'));
      final refreshAfterLogin = await storage.readRefreshToken();
      expect(await storage.readAccessToken(), isNotNull);
      expect(refreshAfterLogin, isNotNull);
      debugPrint('IT 5/10 login + token persistence: OK');

      // 6. Session restoration after restarting the app.
      await _startApp(tester);
      await _waitFor(tester, find.text('Welcome, Mobile Integration Test!'));
      debugPrint('IT 6/10 session restored after restart: OK');

      // 7. Token refresh: make the stored access token unusable, restart; the
      //    app must refresh (rotating the refresh token) and stay signed in.
      await storage.saveAccessToken('invalid-access-token-for-refresh-test');
      await _startApp(tester);
      await _waitFor(tester, find.text('Welcome, Mobile Integration Test!'));
      final refreshAfterRefresh = await storage.readRefreshToken();
      expect(refreshAfterRefresh, isNotNull);
      expect(
        refreshAfterRefresh == refreshAfterLogin,
        isFalse,
        reason: 'refresh token must rotate',
      );
      debugPrint('IT 7/10 token refresh + rotation: OK');

      // 8. Logout clears tokens and returns to sign-in.
      await _tap(tester, find.byKey(const Key('home.signOut')));
      await _waitFor(tester, find.byKey(const Key('home.confirmSignOut')));
      await _tap(tester, find.byKey(const Key('home.confirmSignOut')));
      await _waitFor(tester, find.text('Welcome back'));
      expect(await storage.readRefreshToken(), isNull);
      debugPrint('IT 8/10 logout: OK');

      // 9. Forgot password → reset with the real emailed token.
      await _type(tester, 'login.email', email);
      await _tap(tester, find.byKey(const Key('login.forgotPassword')));
      await _waitFor(tester, find.byKey(const Key('forgot.submit')));
      await _tap(tester, find.byKey(const Key('forgot.submit')));
      await _waitFor(tester, find.text('Check your email'));
      final resetToken = await _tokenFromMailpit(
        email,
        'Reset your SkillSphere password',
      );
      _container(tester)
          .read(routerProvider)
          .go(
            Uri(
              path: Routes.resetPassword,
              queryParameters: {'token': resetToken, 'email': email},
            ).toString(),
          );
      await _waitFor(tester, find.byKey(const Key('reset.password')));
      await _type(tester, 'reset.password', newPassword);
      await _type(tester, 'reset.confirm', newPassword);
      await _tap(tester, find.byKey(const Key('reset.submit')));
      await _waitFor(tester, find.text('Password changed'));
      debugPrint('IT 9/10 forgot + reset password: OK');

      // 10. The old password no longer works; the new one does.
      await _tap(tester, find.byKey(const Key('reset.goToSignIn')));
      await _signIn(tester, email, password);
      await _waitFor(tester, find.text('Incorrect email or password.'));
      await _type(tester, 'login.password', newPassword);
      await _tap(tester, find.byKey(const Key('login.submit')));
      await _waitFor(tester, find.text('Welcome, Mobile Integration Test!'));
      await storage.clear(); // leave the emulator signed out
      debugPrint('IT 10/10 old password rejected, new password works: OK');
      debugPrint('IT test account (fictional): $email');
    },
  );
}
