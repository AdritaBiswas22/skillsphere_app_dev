// Real end-to-end check of learning requests and sessions (Phase 8):
// the actual app on an emulator, the actual NestJS backend, PostgreSQL and Mailpit.
//
// Prerequisites (see docs/SETUP.md):
//   - backend running on the PC (http://localhost:3000), Mailpit running
//   - emulator running
//   flutter test integration_test/booking_flow_test.dart -d emulator-5554 \
//     --dart-define-from-file=env/dev.example.json
//
// Takes ~20 minutes: one short session is booked to start ~3 minutes after
// the run begins (15 minutes long), so "mark completed after the end time"
// is tested without bypassing any rule.
//
// Safety: registers two NEW fictional accounts per run (a learner and a
// teacher, mobile.it.book.*@student.northbridge.example) and only changes
// their own data. Passwords are random and never printed.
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
import 'package:skillsphere/features/auth/data/auth_repository.dart';
import 'package:skillsphere/features/discovery/application/discovery_providers.dart';
import 'package:skillsphere/features/learning_requests/data/bookings_repository.dart';
import 'package:skillsphere/features/learning_requests/data/learning_request_models.dart';
import 'package:skillsphere/features/sessions/data/session_models.dart';
import 'package:skillsphere/features/skills/data/skill_models.dart';
import 'package:skillsphere/features/skills/data/skills_repository.dart';

final _mailpit = Dio(BaseOptions(baseUrl: 'http://10.0.2.2:8025/api/v1'));

String _random(int length, {bool lettersOnly = false}) {
  const letters = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  final pool = lettersOnly ? letters : '${letters}23456789';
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
  throw StateError('No "$subject" email in Mailpit');
}

Future<void> _waitFor(
  WidgetTester tester,
  Finder finder, {
  Duration timeout = const Duration(seconds: 20),
}) async {
  _trace('wait for ${finder.describeMatch(Plurality.one)}');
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

Future<void> _type(WidgetTester tester, String key, String text) async {
  final field = find.byKey(Key(key));
  await tester.ensureVisible(field);
  await tester.pump();
  await tester.tap(field);
  await tester.pump(const Duration(milliseconds: 200));
  await tester.enterText(field, text);
  await tester.pump();
}

/// Timestamped progress line (diagnostics for long emulator runs).
void _trace(String what) =>
    debugPrint('IT-B trace ${DateTime.now().toIso8601String()} $what');

Future<void> _tap(WidgetTester tester, Finder finder) async {
  _trace('tap ${finder.describeMatch(Plurality.one)}');
  await tester.ensureVisible(finder);
  await tester.pump(const Duration(milliseconds: 300));
  await tester.tap(finder);
  await tester.pump();
}

Future<void> _startApp(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pumpWidget(const ProviderScope(child: SkillSphereApp()));
}

Future<void> _back(WidgetTester tester) async {
  // Let any page transition finish, so exactly one back button is on screen.
  await tester.pump(const Duration(milliseconds: 800));
  await tester.pageBack();
  await tester.pump(const Duration(milliseconds: 500));
}

ProviderContainer _c(WidgetTester tester) =>
    ProviderScope.containerOf(tester.element(find.byType(SkillSphereApp)));

void _go(WidgetTester tester, String location) =>
    _c(tester).read(routerProvider).go(location);

class _Student {
  _Student(this.label)
    : name = 'Book $label ${_random(5, lettersOnly: true)}',
      email =
          'mobile.it.book.${label.toLowerCase()}.${_random(6, lettersOnly: true).toLowerCase()}@student.northbridge.example',
      password = 'It-${_random(16)}-9';

  final String label;
  final String name;
  final String email;
  final String password;
}

/// Registers and verifies through the real API (registration UI was covered in Phase 5).
Future<void> _register(WidgetTester tester, _Student s) async {
  final auth = _c(tester).read(authRepositoryProvider);
  await auth.register(
    fullName: s.name,
    email: s.email,
    password: s.password,
    confirmPassword: s.password,
  );
  await auth.verifyEmail(
    await _tokenFromMailpit(s.email, 'Verify your SkillSphere email'),
  );
}

Future<void> _signInApi(WidgetTester tester, _Student s) async {
  await _c(tester)
      .read(authControllerProvider.notifier)
      .login(email: s.email, password: s.password);
  await _waitFor(tester, find.text('Welcome, ${s.name}!'));
}

/// Signs in through the real sign-in screen.
Future<void> _signInUi(WidgetTester tester, _Student s) async {
  await _waitFor(tester, find.byKey(const Key('login.email')));
  await _type(tester, 'login.email', s.email);
  await _type(tester, 'login.password', s.password);
  await _tap(tester, find.byKey(const Key('login.submit')));
  await _waitFor(tester, find.text('Welcome, ${s.name}!'));
}

Future<void> _signOut(WidgetTester tester) async {
  await _c(tester).read(authControllerProvider.notifier).logout();
  await _waitFor(tester, find.text('Welcome back'));
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets(
    'request → accept → same booking for both → overlap rejected → reschedule (mutual) → cancel → complete',
    timeout: const Timeout(Duration(minutes: 35)),
    (tester) async {
      final learner = _Student('Learner');
      final teacher = _Student('Teacher');

      await _startApp(tester);
      final storage = _c(tester).read(tokenStorageProvider);
      await storage.clear();
      await _startApp(tester);
      await _waitFor(tester, find.text('Welcome back'));

      // ── Setup: two fresh accounts; the teacher teaches two catalogue skills ──
      await _register(tester, learner);
      await _register(tester, teacher);
      await _signInApi(tester, teacher);
      final catalogue = (await _c(
        tester,
      ).read(skillsRepositoryProvider).searchSkills(pageSize: 50)).items;
      final mainSkill = catalogue[0];
      final otherSkill = catalogue[1];
      for (final skill in [mainSkill, otherSkill]) {
        await _c(tester)
            .read(skillsRepositoryProvider)
            .addListing(
              skillId: skill.id,
              type: SkillType.teach,
              level: ProficiencyLevel.advanced,
            );
      }
      final teacherId = _c(tester).read(currentUserIdProvider)!;
      await _signOut(tester);

      // A short session (starts in ~3 min, 15 min long) for the completion step at the end.
      await _signInApi(tester, learner);
      final soon = DateTime.now().add(const Duration(minutes: 3));
      final soonStart = DateTime(
        soon.year,
        soon.month,
        soon.day,
        soon.hour,
        soon.minute,
      );
      final shortRequest = await _c(tester)
          .read(bookingsRepositoryProvider)
          .sendRequest(
            recipientId: teacherId,
            skillId: otherSkill.id,
            time: SessionTimeChoice(
              start: soonStart,
              durationMinutes: 15,
              timezone: 'UTC',
            ),
            location: 'Online',
          );
      await _signOut(tester);
      await _signInApi(tester, teacher);
      final shortSession = await _c(tester)
          .read(bookingsRepositoryProvider)
          .acceptRequest(shortRequest.id);
      await _signOut(tester);
      debugPrint(
        'IT-B 1/12 accounts ready; short session booked for ${shortSession.endsAt.toLocal()}',
      );

      // ── 2-3. Learner finds the teacher and sends a request (real UI) ──
      await _signInUi(tester, learner);
      await _tap(tester, find.byKey(const Key('home.discover')));
      await _waitFor(tester, find.byKey(const Key('discover.browseAll')));
      await _tap(tester, find.byKey(const Key('discover.browseAll')));
      await _waitFor(tester, find.byKey(const Key('search.query')));
      await _type(tester, 'search.query', teacher.name);
      await tester.pump(StudentSearchController.debounce);
      final teacherCard = find.byKey(Key('student.$teacherId'));
      await _waitFor(tester, teacherCard);
      await _tap(tester, teacherCard);
      await _waitFor(
        tester,
        find.byKey(const Key('publicProfile.requestToLearn')),
      );
      debugPrint('IT-B 2/12 learner found the teacher via discovery: OK');

      await _tap(tester, find.byKey(const Key('publicProfile.requestToLearn')));
      await _waitFor(tester, find.byKey(Key('request.skill.${mainSkill.id}')));
      await _tap(tester, find.byKey(Key('request.skill.${mainSkill.id}')));
      await _type(tester, 'request.location', 'Library, room 2');
      await _type(tester, 'request.message', 'Hi! I am a beginner.');
      await _tap(tester, find.byKey(const Key('request.send')));
      await _waitFor(tester, find.byKey(const Key('request.confirm')));
      await _tap(tester, find.byKey(const Key('request.confirm')));
      await _waitFor(tester, find.byKey(const Key('requestDetail.cancel')));
      final sent = (await _c(
        tester,
      ).read(bookingsRepositoryProvider).listRequests(RequestBox.sent)).items;
      final mainRequest = sent.firstWhere((r) => r.skill.id == mainSkill.id);
      expect(mainRequest.status, LearningRequestStatus.pending);
      debugPrint('IT-B 3/12 request sent through the form: OK');

      // An overlapping second request (other skill, 30 min later) for the conflict check.
      final overlapping = await _c(tester)
          .read(bookingsRepositoryProvider)
          .sendRequest(
            recipientId: teacherId,
            skillId: otherSkill.id,
            time: SessionTimeChoice(
              start: mainRequest.proposedStartsAt.toLocal().add(
                const Duration(minutes: 30),
              ),
              durationMinutes: 60,
              timezone: 'UTC',
            ),
          );
      await _signOut(tester);

      // ── 4-5. Teacher sees and accepts the request ──
      await _signInUi(tester, teacher);
      await _waitFor(tester, find.text('2 new learning requests'));
      await _tap(tester, find.byKey(const Key('home.pendingRequests')));
      await _waitFor(
        tester,
        find.byKey(Key('request.accept.${mainRequest.id}')),
      );
      expect(find.textContaining('Hi! I am a beginner.'), findsOneWidget);
      await _tap(tester, find.byKey(Key('request.accept.${mainRequest.id}')));
      await _waitFor(tester, find.byKey(const Key('acceptRequest.confirm')));
      await _tap(tester, find.byKey(const Key('acceptRequest.confirm')));
      await _waitFor(tester, find.text('You’re teaching ${mainSkill.name}'));
      debugPrint('IT-B 4-5/12 teacher accepted; session booked: OK');

      // ── 6/8. The overlapping request is refused when accepting; then declined ──
      await _back(tester);
      await _waitFor(
        tester,
        find.byKey(Key('request.accept.${overlapping.id}')),
      );
      await _tap(tester, find.byKey(Key('request.accept.${overlapping.id}')));
      await _waitFor(tester, find.byKey(const Key('acceptRequest.confirm')));
      await _tap(tester, find.byKey(const Key('acceptRequest.confirm')));
      await _waitFor(tester, find.textContaining('overlaps'));
      final stillPending = await _c(tester)
          .read(bookingsRepositoryProvider)
          .fetchRequest(overlapping.id);
      expect(stillPending.status, LearningRequestStatus.pending);
      await _tap(tester, find.byKey(Key('request.reject.${overlapping.id}')));
      await _waitFor(tester, find.byKey(const Key('rejectRequest.reason')));
      await tester.enterText(
        find.byKey(const Key('rejectRequest.reason')),
        'Clashes with your other session',
      );
      await _tap(tester, find.byKey(const Key('rejectRequest.confirm')));
      await _waitFor(tester, find.text('Request declined.'));
      debugPrint(
        'IT-B 8/12 overlapping booking rejected (409), request stays pending, then declined: OK',
      );

      final teacherView =
          (await _c(tester)
                  .read(bookingsRepositoryProvider)
                  .listSessions(SessionView.upcoming))
              .items
              .firstWhere((s) => s.requestId == mainRequest.id);
      await _signOut(tester);

      // ── 7. The learner sees the same booking ──
      await _signInUi(tester, learner);
      await _waitFor(
        tester,
        find.text('Next: ${otherSkill.name} with ${teacher.name}'),
      );
      await _tap(tester, find.byKey(const Key('home.mySessions')));
      final mainTile = find.byKey(Key('session.${teacherView.id}'));
      await _waitFor(tester, mainTile);
      final learnerView = await _c(tester)
          .read(bookingsRepositoryProvider)
          .fetchSession(teacherView.id);
      expect(learnerView.startsAt, teacherView.startsAt);
      expect(learnerView.endsAt, teacherView.endsAt);
      expect(learnerView.iAmTeacher, isFalse);
      debugPrint('IT-B 7/12 both participants see the same booking: OK');

      // ── 9. Reschedule: learner proposes, teacher confirms ──
      await _tap(tester, mainTile);
      await _waitFor(tester, find.byKey(const Key('sessionDetail.reschedule')));
      await _tap(tester, find.byKey(const Key('sessionDetail.reschedule')));
      await _waitFor(tester, find.byKey(const Key('time.duration')));
      await _tap(tester, find.byKey(const Key('time.duration')));
      await tester.pump(const Duration(milliseconds: 600));
      await tester.tap(find.text('1 h 30 min').last);
      await tester.pump(const Duration(milliseconds: 600));
      await _tap(tester, find.byKey(const Key('reschedule.submit')));
      await _waitFor(tester, find.byKey(const Key('reschedule.confirm')));
      await _tap(tester, find.byKey(const Key('reschedule.confirm')));
      await _waitUntilGone(tester, find.byKey(const Key('reschedule.submit')));
      await _waitFor(
        tester,
        find.textContaining('Waiting for ${teacher.name} to confirm'),
      );
      final unchanged = await _c(tester)
          .read(bookingsRepositoryProvider)
          .fetchSession(teacherView.id);
      expect(
        unchanged.durationMinutes,
        60,
        reason: 'booking unchanged until confirmed',
      );
      await _signOut(tester);

      await _signInUi(tester, teacher);
      _go(tester, Routes.session(teacherView.id));
      await _waitFor(
        tester,
        find.byKey(const Key('sessionDetail.acceptProposal')),
      );
      await _tap(tester, find.byKey(const Key('sessionDetail.acceptProposal')));
      await _waitFor(tester, find.byKey(const Key('acceptProposal.confirm')));
      await _tap(tester, find.byKey(const Key('acceptProposal.confirm')));
      await _waitFor(tester, find.text('Session moved to the new time.'));
      await _waitFor(tester, find.text('1 h 30 min'));
      final moved = await _c(tester)
          .read(bookingsRepositoryProvider)
          .fetchSession(teacherView.id);
      expect(moved.durationMinutes, 90);
      expect(moved.proposal, isNull);
      debugPrint(
        'IT-B 9/12 reschedule proposed by learner, confirmed by teacher: OK',
      );

      // ── 10. Cancellation (teacher) shows as cancelled for both ──
      await _tap(tester, find.byKey(const Key('sessionDetail.cancel')));
      await _waitFor(tester, find.byKey(const Key('cancelSession.reason')));
      await tester.enterText(
        find.byKey(const Key('cancelSession.reason')),
        'Exam moved to that day',
      );
      await _tap(tester, find.byKey(const Key('cancelSession.confirm')));
      await _waitFor(tester, find.text('Session cancelled.'));
      await _signOut(tester);
      await _signInUi(tester, learner);
      _go(tester, Routes.mySessionsWith(view: 'cancelled'));
      await _waitFor(tester, find.byKey(Key('session.${teacherView.id}')));
      final cancelled = await _c(tester)
          .read(bookingsRepositoryProvider)
          .fetchSession(teacherView.id);
      expect(cancelled.status, SessionStatus.cancelled);
      expect(cancelled.cancellationReason, 'Exam moved to that day');
      debugPrint('IT-B 10/12 cancellation visible to both: OK');

      // ── 11. Completion after the scheduled end (the short session) ──
      final wait =
          shortSession.endsAt.difference(DateTime.now().toUtc()) +
          const Duration(seconds: 20);
      debugPrint(
        'IT-B waiting ${wait.inSeconds}s for the short session to end…',
      );
      if (wait > Duration.zero) await Future<void>.delayed(wait);
      _go(tester, Routes.session(shortSession.id));
      await _waitFor(tester, find.byKey(const Key('sessionDetail.complete')));
      await _tap(tester, find.byKey(const Key('sessionDetail.complete')));
      await _waitFor(tester, find.byKey(const Key('completeSession.confirm')));
      await _tap(tester, find.byKey(const Key('completeSession.confirm')));
      await _waitFor(tester, find.text('Marked completed by you'));
      debugPrint('IT-B 11/12 learner marked the ended session completed: OK');

      // ── 12. Completed session is in both histories ──
      _go(tester, Routes.mySessionsWith(view: 'completed'));
      await _waitFor(tester, find.byKey(Key('session.${shortSession.id}')));
      await _signOut(tester);
      await _signInUi(tester, teacher);
      _go(tester, Routes.mySessionsWith(view: 'completed'));
      await _waitFor(tester, find.byKey(Key('session.${shortSession.id}')));
      final done = await _c(tester)
          .read(bookingsRepositoryProvider)
          .fetchSession(shortSession.id);
      expect(done.status, SessionStatus.completed);
      expect(done.completedBy, isNot(teacherId)); // the learner completed it
      await _signOut(tester);
      debugPrint('IT-B 12/12 completed session in both histories: OK');
      debugPrint(
        'IT-B test accounts (fictional): ${learner.email}, ${teacher.email}',
      );
    },
  );
}
