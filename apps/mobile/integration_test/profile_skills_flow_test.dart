// Real end-to-end check of profiles and skills (Phase 6):
// the actual app on an emulator, the actual NestJS backend, PostgreSQL and Mailpit.
//
// Prerequisites (see docs/SETUP.md):
//   - backend running on the PC (http://localhost:3000), Mailpit running
//   - emulator running
//   flutter test integration_test/profile_skills_flow_test.dart -d emulator-5554 \
//     --dart-define-from-file=env/dev.example.json
//
// Safety: registers one NEW fictional account per run
// (mobile.it.ps.<random>@student.northbridge.example) and only changes that
// account's profile and listings. Skills and categories are read from the
// backend (never created, changed or deleted). The password is random and
// never printed.
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/app.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/core/storage/token_storage.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';
import 'package:skillsphere/features/profile/data/profile_repository.dart';
import 'package:skillsphere/features/profile/presentation/public_profile_screen.dart';
import 'package:skillsphere/features/skills/data/skill_models.dart';
import 'package:skillsphere/features/skills/data/skills_repository.dart';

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
  throw StateError('No "$subject" email for the test account in Mailpit');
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

Future<void> _waitUntilGone(WidgetTester tester, Finder finder) async {
  final end = DateTime.now().add(const Duration(seconds: 20));
  while (DateTime.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 100));
    if (finder.evaluate().isEmpty) return;
  }
  throw TestFailure('Still visible: $finder');
}

/// Types like a user: tap the field first, then enter the text (see auth_flow_test.dart).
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
    throw TestFailure('Typing into "$key" did not take effect');
  }
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pump();
  await tester.tap(finder);
  await tester.pump();
}

Future<void> _startApp(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pumpWidget(const ProviderScope(child: SkillSphereApp()));
}

ProviderContainer _container(WidgetTester tester) =>
    ProviderScope.containerOf(tester.element(find.byType(SkillSphereApp)));

Future<void> _back(WidgetTester tester) async {
  // Let any page transition finish, so exactly one back button is on screen.
  await tester.pump(const Duration(milliseconds: 800));
  await tester.pageBack();
  await tester.pump(const Duration(milliseconds: 500));
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets(
    'profile view/edit → add/edit/remove skills → public view → persistence',
    (tester) async {
      final email =
          'mobile.it.ps.${_randomSecret(8).toLowerCase()}@student.northbridge.example';
      final password = 'It-${_randomSecret(16)}-9';

      // ── Setup: a fresh, verified, signed-in fictional account ──────────
      // Start signed out, even if an earlier (interrupted) run left a session.
      await _startApp(tester);
      final storage = _container(tester).read(tokenStorageProvider);
      await storage.clear();
      await _startApp(tester);
      await _waitFor(tester, find.text('Welcome back'));

      await _tap(tester, find.byKey(const Key('login.register')));
      await _waitFor(tester, find.byKey(const Key('register.name')));
      await _type(tester, 'register.name', 'Profile Flow Tester');
      await _type(tester, 'register.email', email);
      await _type(tester, 'register.password', password);
      await _type(tester, 'register.confirm', password);
      await _tap(tester, find.byKey(const Key('register.submit')));
      await _waitFor(tester, find.text('Check your inbox'));
      final verifyToken = await _tokenFromMailpit(
        email,
        'Verify your SkillSphere email',
      );
      _container(tester)
          .read(routerProvider)
          .go(Routes.verifyEmailWith(token: verifyToken));
      await _waitFor(tester, find.text('Email verified'));
      await _tap(tester, find.byKey(const Key('verify.goToSignIn')));
      await _waitFor(tester, find.byKey(const Key('login.email')));
      await _type(tester, 'login.email', email);
      await _type(tester, 'login.password', password);
      await _tap(tester, find.byKey(const Key('login.submit')));
      await _waitFor(tester, find.text('Welcome, Profile Flow Tester!'));
      debugPrint('IT-P 1/11 fresh account signed in: OK');

      // ── 2. My profile from home ────────────────────────────────────────
      await _tap(tester, find.byKey(const Key('home.myProfile')));
      await _waitFor(tester, find.byKey(const Key('profile.displayName')));
      expect(find.text(email), findsOneWidget); // own email, own view only
      expect(find.text('Visible to other students'), findsOneWidget);
      expect(
        find.text("You haven't added any skills to teach yet."),
        findsOneWidget,
      );
      debugPrint('IT-P 2/11 my profile loaded from backend: OK');

      // ── 3. Edit profile (client validation, then a real save) ──────────
      await _tap(tester, find.byKey(const Key('profile.edit')));
      await _waitFor(tester, find.byKey(const Key('editProfile.displayName')));
      await _type(tester, 'editProfile.languages', 'english');
      await _tap(tester, find.byKey(const Key('editProfile.save')));
      await _waitFor(tester, find.textContaining('"english"'));

      await _type(tester, 'editProfile.displayName', 'PF Tester');
      await _type(
        tester,
        'editProfile.headline',
        'Integration tests are my hobby',
      );
      await _type(tester, 'editProfile.bio', 'Line one\nLine two');
      await _type(tester, 'editProfile.fieldOfStudy', 'Software Engineering');
      await _type(tester, 'editProfile.languages', 'EN, bn');
      await _type(tester, 'editProfile.timezone', 'Asia/Dhaka');
      await _tap(tester, find.byKey(const Key('editProfile.yearOfStudy')));
      await tester.pump(const Duration(milliseconds: 500));
      await tester.tap(find.text('Year 2').last);
      await tester.pump(const Duration(milliseconds: 500));
      await _tap(tester, find.byKey(const Key('editProfile.save')));
      await _waitFor(tester, find.text('Profile updated.'));
      // find.text also matches text in input fields: wait until the form is gone.
      await _waitUntilGone(tester, find.byKey(const Key('editProfile.save')));
      await _waitFor(tester, find.text('PF Tester'));
      expect(find.text('Integration tests are my hobby'), findsOneWidget);
      expect(find.text('Software Engineering'), findsOneWidget);
      expect(find.text('Year 2'), findsOneWidget);
      expect(find.text('Asia/Dhaka'), findsOneWidget);
      expect(find.text('EN, BN'), findsOneWidget);
      final stored = await _container(tester)
          .read(profileRepositoryProvider)
          .fetchMyProfile();
      expect(stored.languages, ['en', 'bn']);
      expect(stored.bio, 'Line one\nLine two');
      debugPrint('IT-P 3/11 profile edited and saved: OK');

      // Real catalogue data, read through the app's own API client.
      final repo = _container(tester).read(skillsRepositoryProvider);
      final categories = await repo.fetchCategories();
      final catalogue = (await repo.searchSkills(pageSize: 50)).items;
      expect(categories, isNotEmpty);
      expect(catalogue.length, greaterThanOrEqualTo(2));
      final teachSkill = catalogue[0];
      final learnSkill = catalogue.firstWhere(
        (s) => s.category.id != teachSkill.category.id,
        orElse: () => catalogue[1],
      );

      // ── 4. My skills: add a TEACH listing via search ───────────────────
      await _tap(tester, find.byKey(const Key('profile.manageSkills')));
      await _waitFor(tester, find.text('Skills I can teach (0)'));
      await _tap(tester, find.byKey(const Key('skills.add')));
      await _waitFor(tester, find.byKey(const Key('addSkill.category.all')));
      expect(
        find.byKey(Key('addSkill.category.${categories.first.id}')),
        findsOneWidget,
      );
      await _type(
        tester,
        'addSkill.search',
        teachSkill.name.substring(0, min(4, teachSkill.name.length)),
      );
      await _waitFor(
        tester,
        find.byKey(Key('addSkill.skill.${teachSkill.id}')),
      );
      await _tap(tester, find.byKey(Key('addSkill.skill.${teachSkill.id}')));
      await _waitFor(tester, find.byKey(const Key('addSkill.selected')));
      await _tap(tester, find.byKey(const Key('level.ADVANCED')));
      await _type(tester, 'addSkill.description', 'Happy to help beginners');
      await _tap(tester, find.byKey(const Key('addSkill.save')));
      await _waitUntilGone(tester, find.byKey(const Key('addSkill.save')));
      await _waitFor(tester, find.text('Skills I can teach (1)'));
      expect(find.text('Happy to help beginners'), findsOneWidget);
      debugPrint('IT-P 4/11 teach listing added (search): OK');

      // ── 5. Add a LEARN listing via the category filter ─────────────────
      await _tap(tester, find.byKey(const Key('skills.add.LEARN')));
      await _waitFor(
        tester,
        find.byKey(Key('addSkill.category.${learnSkill.category.id}')),
      );
      await _tap(
        tester,
        find.byKey(Key('addSkill.category.${learnSkill.category.id}')),
      );
      await _waitFor(
        tester,
        find.byKey(Key('addSkill.skill.${learnSkill.id}')),
      );
      await _tap(tester, find.byKey(Key('addSkill.skill.${learnSkill.id}')));
      await _waitFor(tester, find.byKey(const Key('addSkill.selected')));
      await _tap(tester, find.byKey(const Key('level.BEGINNER')));
      await _tap(tester, find.byKey(const Key('addSkill.save')));
      await _waitUntilGone(tester, find.byKey(const Key('addSkill.save')));
      await _waitFor(tester, find.text('Skills I want to learn (1)'));
      debugPrint('IT-P 5/11 learn listing added (category filter): OK');

      // ── 6. Duplicate prevention: the taught skill can't be added again ─
      await _tap(tester, find.byKey(const Key('skills.add.TEACH')));
      await _waitFor(tester, find.byKey(const Key('addSkill.search')));
      await _type(tester, 'addSkill.search', teachSkill.name);
      await _waitFor(
        tester,
        find.byKey(Key('addSkill.skill.${teachSkill.id}')),
      );
      final tile = tester.widget<ListTile>(
        find.byKey(Key('addSkill.skill.${teachSkill.id}')),
      );
      expect(tile.enabled, isFalse);
      await _back(tester);
      await _waitFor(tester, find.text('Skills I can teach (1)'));
      debugPrint('IT-P 6/11 duplicate listing prevented: OK');

      // ── 7. Edit the TEACH listing's level and note ─────────────────────
      final mine = await repo.fetchMySkills();
      final teachListing = mine.teaching.single;
      await _tap(tester, find.text(teachSkill.name));
      await _waitFor(tester, find.byKey(const Key('editSkill.name')));
      await _tap(tester, find.byKey(const Key('level.EXPERT')));
      await _type(tester, 'editSkill.description', 'Advanced topics too');
      await _tap(tester, find.byKey(const Key('editSkill.save')));
      await _waitUntilGone(tester, find.byKey(const Key('editSkill.save')));
      await _waitFor(tester, find.text('Advanced topics too'));
      expect(find.text('Expert'), findsOneWidget);
      final afterEdit = (await repo.fetchMySkills()).byId(teachListing.id);
      expect(afterEdit?.level, ProficiencyLevel.expert);
      debugPrint('IT-P 7/11 listing edited: OK');

      // ── 8. Public preview shows public data only ───────────────────────
      await _back(tester); // My skills -> My profile
      await _waitFor(tester, find.byKey(const Key('profile.preview')));
      await _tap(tester, find.byKey(const Key('profile.preview')));
      await _waitFor(
        tester,
        find.byKey(const Key('publicProfile.previewBanner')),
      );
      // Only look inside the public profile (the page below may still be on screen).
      Finder onPreview(String text) => find.descendant(
        of: find.byType(PublicProfileScreen),
        matching: find.text(text),
      );
      await _waitFor(tester, onPreview(teachSkill.name));
      expect(onPreview(learnSkill.name), findsOneWidget);
      expect(onPreview('PF Tester'), findsOneWidget);
      expect(onPreview(email), findsNothing);
      expect(onPreview('Profile Flow Tester'), findsNothing); // legal name
      await _back(tester);
      debugPrint('IT-P 8/11 public preview hides private data: OK');

      // ── 9. Remove the LEARN listing (with confirmation) ────────────────
      await _tap(tester, find.byKey(const Key('profile.manageSkills')));
      await _waitFor(tester, find.text('Skills I want to learn (1)'));
      final learnListing = (await repo.fetchMySkills()).learning.single;
      await _tap(tester, find.byKey(Key('skills.remove.${learnListing.id}')));
      await _waitFor(tester, find.byKey(const Key('skills.confirmRemove')));
      await _tap(tester, find.byKey(const Key('skills.confirmRemove')));
      await _waitFor(tester, find.text('Skills I want to learn (0)'));
      await _waitUntilGone(
        tester,
        find.byKey(Key('skills.remove.${learnListing.id}')),
      );
      // The global skill itself is untouched.
      final stillThere = await repo.searchSkills(search: learnSkill.name);
      expect(stillThere.items.map((s) => s.id), contains(learnSkill.id));
      debugPrint('IT-P 9/11 listing removed, catalogue skill kept: OK');

      // ── 10. Data persists across an app restart ────────────────────────
      await _startApp(tester);
      await _waitFor(tester, find.text('Welcome, PF Tester!'));
      await _tap(tester, find.byKey(const Key('home.mySkills')));
      await _waitFor(tester, find.text('Skills I can teach (1)'));
      expect(find.text('Advanced topics too'), findsOneWidget);
      debugPrint('IT-P 10/11 data persisted after restart: OK');

      // ── 11. Hide the profile; sign out ─────────────────────────────────
      _container(tester).read(routerProvider).go(Routes.editProfile);
      await _waitFor(tester, find.byKey(const Key('editProfile.discoverable')));
      await _tap(tester, find.byKey(const Key('editProfile.discoverable')));
      await _tap(tester, find.byKey(const Key('editProfile.save')));
      await _waitFor(tester, find.text('Profile updated.'));
      _container(tester).read(routerProvider).go(Routes.myProfile);
      await _waitFor(tester, find.text('Hidden from other students'));
      await _container(tester).read(authControllerProvider.notifier).logout();
      await _waitFor(tester, find.text('Welcome back'));
      expect(await storage.readRefreshToken(), isNull);
      debugPrint('IT-P 11/11 hidden profile saved; signed out: OK');
      debugPrint('IT-P test account (fictional): $email');
    },
  );
}
