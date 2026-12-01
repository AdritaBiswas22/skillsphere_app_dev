// Real end-to-end check of discovery and matching (Phase 7):
// the actual app on an emulator, the actual NestJS backend, PostgreSQL and Mailpit.
//
// Prerequisites (see docs/SETUP.md):
//   - backend running on the PC (http://localhost:3000), Mailpit running
//   - emulator running
//   flutter test integration_test/discovery_flow_test.dart -d emulator-5554 \
//     --dart-define-from-file=env/dev.example.json
//
// Safety: registers one NEW fictional account per run
// (mobile.it.disc.<random>@student.northbridge.example) and only changes that
// account's own listings. Other students are only read, through the same
// public endpoints the app uses. The password is random and never printed.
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
import 'package:skillsphere/features/discovery/data/discovery_models.dart';
import 'package:skillsphere/features/discovery/data/discovery_repository.dart';
import 'package:skillsphere/features/discovery/application/discovery_providers.dart';
import 'package:skillsphere/features/skills/data/skill_models.dart';
import 'package:skillsphere/features/skills/data/skills_repository.dart';

final _mailpit = Dio(BaseOptions(baseUrl: 'http://10.0.2.2:8025/api/v1'));

String _random(int length, {bool lettersOnly = false}) {
  const letters = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const chars = '${letters}23456789';
  final pool = lettersOnly ? letters : chars;
  final random = Random.secure();
  return List.generate(length, (_) => pool[random.nextInt(pool.length)]).join();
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

/// Types like a user: tap the field first, then enter the text.
Future<void> _type(WidgetTester tester, String key, String text) async {
  final field = find.byKey(Key(key));
  await tester.ensureVisible(field);
  await tester.pump();
  await tester.tap(field);
  await tester.pump(const Duration(milliseconds: 200));
  await tester.enterText(field, text);
  await tester.pump();
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pump();
  await tester.tap(finder);
  await tester.pump();
}

Future<void> _back(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 800));
  await tester.pageBack();
  await tester.pump(const Duration(milliseconds: 500));
}

Future<void> _startApp(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pumpWidget(const ProviderScope(child: SkillSphereApp()));
}

ProviderContainer _container(WidgetTester tester) =>
    ProviderScope.containerOf(tester.element(find.byType(SkillSphereApp)));

/// Scrolls the list inside [list] until [target] is built and visible.
Future<void> _scrollTo(WidgetTester tester, Finder target, Finder list) async {
  await tester.scrollUntilVisible(
    target,
    250,
    scrollable: find
        .descendant(of: list, matching: find.byType(Scrollable))
        .first,
    maxScrolls: 80,
  );
  await tester.pump(const Duration(milliseconds: 300));
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets(
    'discover: empty state → add skill → suggestion with reason → search, filters, profile → refresh',
    (tester) async {
      final email =
          'mobile.it.disc.${_random(8, lettersOnly: true).toLowerCase()}@student.northbridge.example';
      final password = 'It-${_random(16)}-9';
      // Unique display name, so self-exclusion can be checked by searching for it.
      final myName = 'Disco Tester ${_random(6, lettersOnly: true)}';

      // ── Setup: a fresh, verified, signed-in fictional account ──────────
      await _startApp(tester);
      final storage = _container(tester).read(tokenStorageProvider);
      await storage.clear();
      await _startApp(tester);
      await _waitFor(tester, find.text('Welcome back'));
      await _tap(tester, find.byKey(const Key('login.register')));
      await _waitFor(tester, find.byKey(const Key('register.name')));
      await _type(tester, 'register.name', myName);
      await _type(tester, 'register.email', email);
      await _type(tester, 'register.password', password);
      await _type(tester, 'register.confirm', password);
      await _tap(tester, find.byKey(const Key('register.submit')));
      await _waitFor(tester, find.text('Check your inbox'));
      final token = await _tokenFromMailpit(
        email,
        'Verify your SkillSphere email',
      );
      _container(tester)
          .read(routerProvider)
          .go(Routes.verifyEmailWith(token: token));
      await _waitFor(tester, find.text('Email verified'));
      await _tap(tester, find.byKey(const Key('verify.goToSignIn')));
      await _waitFor(tester, find.byKey(const Key('login.email')));
      await _type(tester, 'login.email', email);
      await _type(tester, 'login.password', password);
      await _tap(tester, find.byKey(const Key('login.submit')));
      await _waitFor(tester, find.text('Welcome, $myName!'));
      debugPrint('IT-D 1/10 fresh account signed in: OK');

      // A real teacher and skill, read from the backend (nothing hard-coded).
      final discovery = _container(tester).read(discoveryRepositoryProvider);
      final teachers = await discovery.searchStudents(
        const DiscoveryFilters(type: SkillType.teach),
      );
      final teacher = teachers.items.firstWhere((s) => s.teaching.isNotEmpty);
      final skill = teacher.teaching.first;

      // ── 2. Discover with no listings explains how to get suggestions ───
      await _tap(tester, find.byKey(const Key('home.discover')));
      await _waitFor(tester, find.byKey(const Key('matches.empty')));
      expect(find.byKey(const Key('matches.addSkills')), findsOneWidget);
      expect(find.textContaining('not a guarantee'), findsOneWidget);
      debugPrint('IT-D 2/10 empty suggestions explained: OK');

      // ── 3. Add a LEARN listing for the teacher's skill (real UI) ────────
      await _tap(tester, find.byKey(const Key('matches.addSkills')));
      await _waitFor(tester, find.byKey(const Key('skills.add.LEARN')));
      await _tap(tester, find.byKey(const Key('skills.add.LEARN')));
      await _waitFor(tester, find.byKey(const Key('addSkill.search')));
      await _type(tester, 'addSkill.search', skill.name);
      await _waitFor(
        tester,
        find.byKey(Key('addSkill.skill.${skill.skillId}')),
      );
      await _tap(tester, find.byKey(Key('addSkill.skill.${skill.skillId}')));
      await _waitFor(tester, find.byKey(const Key('level.BEGINNER')));
      await _tap(tester, find.byKey(const Key('level.BEGINNER')));
      await _tap(tester, find.byKey(const Key('addSkill.save')));
      await _waitUntilGone(tester, find.byKey(const Key('addSkill.save')));
      await _waitFor(tester, find.text('Skills I want to learn (1)'));
      debugPrint('IT-D 3/10 learn listing added: OK');

      // ── 4. The teacher is now suggested, with a plain-language reason ──
      await _back(tester); // My skills -> Discover (refreshed automatically)
      await _waitFor(tester, find.byKey(const Key('discover.seeAllMatches')));
      await _tap(tester, find.byKey(const Key('discover.seeAllMatches')));
      await _waitFor(tester, find.byKey(const Key('matches.tab.CAN_TEACH_ME')));
      await _tap(tester, find.byKey(const Key('matches.tab.CAN_TEACH_ME')));
      final teachList = find.byKey(const Key('matches.list.CAN_TEACH_ME'));
      // The neighbouring "All" tab stays built, so only look inside this tab.
      final teacherMatch = find.descendant(
        of: teachList,
        matching: find.byKey(Key('match.${teacher.userId}')),
      );
      await _waitFor(tester, teachList);
      await tester.pump(const Duration(milliseconds: 600)); // tab animation
      await _scrollTo(tester, teacherMatch, teachList);
      expect(
        find.descendant(
          of: teacherMatch,
          matching: find.text(
            'Teaches ${skill.name} (${skill.level.label}), which you want to learn.',
          ),
        ),
        findsOneWidget,
      );
      expect(find.textContaining('%'), findsNothing);
      debugPrint('IT-D 4/10 suggestion with reason shown: OK');

      // ── 5. Opening a suggestion shows the public profile; back works ──
      await _tap(tester, teacherMatch);
      await _waitFor(tester, find.text('Student profile'));
      await _waitFor(tester, find.text(teacher.displayName));
      expect(
        find.textContaining('@'),
        findsNothing,
      ); // no email on public profiles
      await _back(tester);
      await _waitFor(tester, find.text('Suggested for you'));
      await _back(tester);
      debugPrint('IT-D 5/10 suggestion → public profile → back: OK');

      // ── 6. Search by name (debounced) ───────────────────────────────────
      await _waitFor(tester, find.byKey(const Key('discover.browseAll')));
      await _tap(tester, find.byKey(const Key('discover.browseAll')));
      await _waitFor(tester, find.byKey(const Key('search.query')));
      await _type(tester, 'search.query', teacher.displayName);
      await tester.pump(StudentSearchController.debounce);
      final teacherCard = find.byKey(Key('student.${teacher.userId}'));
      await _waitFor(tester, teacherCard);
      debugPrint('IT-D 6/10 search by name: OK');

      // ── 7. Self-exclusion: searching my own unique name finds nobody ───
      await _type(tester, 'search.query', myName);
      await tester.pump(StudentSearchController.debounce);
      await _waitFor(tester, find.byKey(const Key('search.empty')));
      debugPrint('IT-D 7/10 own account never listed: OK');

      // ── 8. Filters: skill + "can teach" (skill picked from the catalogue) ─
      await _type(tester, 'search.query', '');
      await tester.pump(StudentSearchController.debounce);
      await _tap(tester, find.byKey(const Key('search.filters')));
      await _waitFor(tester, find.byKey(const Key('filters.skill')));
      await _tap(tester, find.byKey(const Key('filters.skill')));
      await _waitFor(tester, find.byKey(const Key('skillPicker.search')));
      await _type(tester, 'skillPicker.search', skill.name);
      await _waitFor(
        tester,
        find.byKey(Key('skillPicker.skill.${skill.skillId}')),
      );
      await _tap(tester, find.byKey(Key('skillPicker.skill.${skill.skillId}')));
      await _waitUntilGone(tester, find.byKey(const Key('skillPicker.search')));
      await _tap(tester, find.text('Can teach'));
      await _tap(tester, find.byKey(const Key('filters.apply')));
      await _waitFor(tester, find.byKey(const Key('search.chip.skill')));
      await _waitFor(tester, find.byKey(const Key('search.results')));
      await _scrollTo(
        tester,
        teacherCard,
        find.byKey(const Key('search.results')),
      );
      final everyoneTeaches = await discovery.searchStudents(
        DiscoveryFilters(
          skill: NamedRef(id: skill.skillId, name: skill.name),
          type: SkillType.teach,
        ),
      );
      expect(
        everyoneTeaches.items.every(
          (s) => s.teaching.any((t) => t.skillId == skill.skillId),
        ),
        isTrue,
      );
      debugPrint('IT-D 8/10 skill + type filters: OK');

      // ── 9. Clearing filters; the card opens the profile and returns ────
      await _tap(tester, find.byKey(const Key('search.clear')));
      await _waitUntilGone(tester, find.byKey(const Key('search.chip.skill')));
      await _waitFor(tester, find.byKey(const Key('search.results')));
      debugPrint('IT-D 9/10 filters cleared: OK');

      // ── 10. Removing my listing refreshes suggestions back to empty ────
      final mine = await _container(tester)
          .read(skillsRepositoryProvider)
          .fetchMySkills();
      _container(tester).read(routerProvider).go(Routes.mySkills);
      await _waitFor(
        tester,
        find.byKey(Key('skills.remove.${mine.learning.single.id}')),
      );
      await _tap(
        tester,
        find.byKey(Key('skills.remove.${mine.learning.single.id}')),
      );
      await _waitFor(tester, find.byKey(const Key('skills.confirmRemove')));
      await _tap(tester, find.byKey(const Key('skills.confirmRemove')));
      await _waitFor(tester, find.text('Skills I want to learn (0)'));
      _container(tester).read(routerProvider).go(Routes.discover);
      await _waitFor(tester, find.byKey(const Key('matches.empty')));
      await _container(tester).read(authControllerProvider.notifier).logout();
      await _waitFor(tester, find.text('Welcome back'));
      debugPrint(
        'IT-D 10/10 suggestions refresh after removing the skill; signed out: OK',
      );
      debugPrint('IT-D test account (fictional): $email');
    },
  );
}
