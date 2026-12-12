import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/features/chat/data/chat_socket.dart';
import 'package:skillsphere/features/notifications/application/push_notifications.dart';
import 'package:skillsphere/features/notifications/data/app_notification.dart';
import 'package:skillsphere/features/sessions/data/session_models.dart';

import '../helpers/booking_fixtures.dart';
import '../helpers/chat_fakes.dart';
import '../helpers/fakes.dart';
import '../helpers/profile_fixtures.dart';
import '../helpers/pump_app.dart';

/// How a session ends (cancelled, completed, disputed) and reviews, after the
/// launch of Phase 11. The fixtures alone are a session from before it.
void main() {
  late Map<String, dynamic> session;
  late TransportRecorder sockets;

  setUp(() => sockets = TransportRecorder());

  Map<String, dynamic> split(num toLearner, num toTeacher) => {
    'toLearner': toLearner,
    'toTeacher': toTeacher,
  };

  /// A session that costs 1 credit and has started.
  Map<String, dynamic> started({
    bool iAmTeacher = false,
    bool hasEnded = true,
    Map<String, dynamic> changes = const {},
  }) => {
    ...sessionJson(iAmTeacher: iAmTeacher, hasEnded: hasEnded),
    'creditCost': 1,
    'hasStarted': true,
    'canCancel': false,
    'canProposeReschedule': false,
    'canReportProblem': true,
    ...changes,
  };

  Map<String, dynamic> finished(
    String status, {
    bool iAmTeacher = false,
    Map<String, dynamic> changes = const {},
  }) => {
    ...sessionJson(status: status, iAmTeacher: iAmTeacher, hasEnded: true),
    'creditCost': 1,
    'completedAt': status == 'COMPLETED' ? '2030-03-04T17:00:00.000Z' : null,
    ...changes,
  };

  Future<FakeHttpAdapter> open(
    WidgetTester tester, {
    String? route,
    bool launched = true,
    Map<String, FakeResponse Function(RecordedRequest r)> routes = const {},
  }) async {
    final api = bookingApi({
      ApiPaths.session(sessionId): (_) => FakeResponse(200, session),
      if (launched)
        ApiPaths.credits: (_) => const FakeResponse(200, {
          'available': 9,
          'held': 1,
          'pricePerHour': 1,
        }),
      ...routes,
    });
    await pumpApp(
      tester,
      storage: signedInStorage(),
      adapter: api,
      goTo: route ?? Routes.session(sessionId),
      chatTransportFactory: sockets.create,
    );
    return api;
  }

  Future<void> tap(WidgetTester tester, String key) async {
    await tapOn(tester, find.byKey(Key(key)));
    await settle(tester);
  }

  List<RecordedRequest> sent(FakeHttpAdapter api, String action) => api.requests
      .where((r) => r.path == ApiPaths.sessionAction(sessionId, action))
      .toList();

  test('the new notifications open the session', () {
    for (final type in ['SESSION_COMPLETION', 'SESSION_DISPUTE']) {
      expect(
        notificationRoute(NotificationType.parse(type), sessionId),
        Routes.session(sessionId),
      );
    }
  });

  group('Cancelling', () {
    Map<String, dynamic> planned({
      bool iAmTeacher = false,
      required Map<String, dynamic> ifCancelledNow,
    }) => {
      ...sessionJson(iAmTeacher: iAmTeacher),
      'creditCost': 1,
      'ifCancelledNow': ifCancelledNow,
    };

    testWidgets('the learner sees the current refund, then the real one', (
      tester,
    ) async {
      session = planned(ifCancelledNow: split(1, 0));
      final api = await open(
        tester,
        routes: {
          ApiPaths.sessionAction(sessionId, 'cancel'): (_) {
            session = finished(
              'CANCELLED',
              changes: {'cancelledBy': myUserId, 'settlement': split(0.5, 0.5)},
            );
            return FakeResponse(200, session);
          },
        },
      );
      // Meanwhile the last 24 hours began.
      session = planned(ifCancelledNow: split(0.5, 0.5));
      await tap(tester, 'sessionDetail.cancel');
      expect(
        find.textContaining(
          'Price: 1 credit. If you cancel now:\n'
          'Back to you: 0.5 credits\n'
          'To Leo K.: 0.5 credits\n'
          '(Half, because it starts within 24 hours.)',
        ),
        findsOneWidget,
      );
      expect(sent(api, 'cancel'), isEmpty);
      await tap(tester, 'cancelSession.confirm');
      expect(sent(api, 'cancel'), hasLength(1));
      expect(
        find.text('Back to you: 0.5 credits\nTo Leo K.: 0.5 credits'),
        findsOneWidget,
      );
    });

    testWidgets('the teacher sees that the learner gets everything back', (
      tester,
    ) async {
      session = planned(iAmTeacher: true, ifCancelledNow: split(1, 0));
      await open(tester);
      await tap(tester, 'sessionDetail.cancel');
      expect(
        find.textContaining(
          RegExp(r'If you cancel now:\nBack to Leo K\.: 1 credit$'),
        ),
        findsOneWidget,
      );
    });

    testWidgets('is not possible after the start', (tester) async {
      session = started(hasEnded: false);
      await open(tester);
      expect(find.byKey(const Key('sessionDetail.cancel')), findsNothing);
      expect(find.textContaining('can’t be cancelled'), findsOneWidget);
      expect(
        find.byKey(const Key('sessionDetail.reportProblem')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('sessionDetail.complete')), findsNothing);
    });

    testWidgets('stops if the session started while the screen was open', (
      tester,
    ) async {
      session = planned(ifCancelledNow: split(0.5, 0.5));
      await open(tester);
      session = started(hasEnded: false);
      await tap(tester, 'sessionDetail.cancel');
      expect(find.byKey(const Key('cancelSession.confirm')), findsNothing);
      expect(find.textContaining('can’t be cancelled'), findsOneWidget);
    });
  });

  group('Completing', () {
    testWidgets('the first confirmation waits for the other one, live', (
      tester,
    ) async {
      session = started();
      final api = await open(
        tester,
        routes: {
          ApiPaths.sessionAction(sessionId, 'complete'): (_) {
            session = started(
              changes: {'confirmedByMe': true, 'canComplete': false},
            );
            return FakeResponse(200, session);
          },
        },
      );
      expect(
        find.textContaining('completed when both of you confirm it'),
        findsOneWidget,
      );
      await tap(tester, 'sessionDetail.complete');
      expect(
        find.textContaining('The teacher then gets the credits.'),
        findsOneWidget,
      );
      await tap(tester, 'completeSession.confirm');
      expect(sent(api, 'complete'), hasLength(1));
      expect(
        find.text('Confirmed. Now Leo K. has to confirm it too.'),
        findsOneWidget,
      );
      expect(
        find.textContaining('Waiting for Leo K. to confirm'),
        findsOneWidget,
      );
      expect(find.text('Waiting for confirmation'), findsOneWidget);
      expect(find.byKey(const Key('sessionDetail.complete')), findsNothing);

      // The other participant confirms: no refresh needed.
      session = finished(
        'COMPLETED',
        changes: {
          'completedBy': otherUserId,
          'confirmedByMe': true,
          'confirmedByOther': true,
          'settlement': split(0, 1),
        },
      );
      sockets.last.accept();
      sockets.last.push(
        ChatSocketProtocol.bookingsChanged,
        <String, dynamic>{},
      );
      await settle(tester);
      expect(find.text('Completed · confirmed by both of you'), findsOneWidget);
      expect(find.text('To Leo K.: 1 credit'), findsOneWidget);
    });

    testWidgets('shows that the other participant confirmed', (tester) async {
      session = started(changes: {'confirmedByOther': true});
      await open(tester);
      expect(
        find.textContaining('Leo K. confirmed this session. Please confirm'),
        findsOneWidget,
      );
    });

    testWidgets('names nobody for an automatic completion', (tester) async {
      session = finished(
        'COMPLETED',
        iAmTeacher: true,
        changes: {'confirmedByOther': true, 'settlement': split(0, 1)},
      );
      await open(tester);
      expect(find.text('Automatically completed'), findsOneWidget);
      expect(find.textContaining('Marked completed'), findsNothing);
      expect(find.text('To you: 1 credit'), findsOneWidget);
    });
  });

  group('Reporting a problem', () {
    testWidgets('explains it, sends the reason and shows the status', (
      tester,
    ) async {
      session = started();
      final api = await open(
        tester,
        routes: {
          ApiPaths.sessionAction(sessionId, 'dispute'): (_) {
            session = started(
              changes: {
                'dispute': {
                  'reportedByMe': true,
                  'reportedAt': '2030-03-04T17:00:00.000Z',
                  'reason': 'Nobody came.',
                },
                'canComplete': false,
                'canReportProblem': false,
              },
            );
            return FakeResponse(200, session);
          },
        },
      );
      await tap(tester, 'sessionDetail.reportProblem');
      for (final part in [
        'An administrator will review it',
        'also not automatically, and its credits stay held',
        'but not your reason',
      ]) {
        expect(find.textContaining(part), findsOneWidget);
      }
      final field = find.byKey(const Key('dispute.reason'));
      expect(tester.widget<TextField>(field).maxLength, 500);
      await tester.enterText(field, ' Nobody came. ');
      await tap(tester, 'dispute.confirm');
      expect(sent(api, 'dispute').single.data, {'reason': 'Nobody came.'});
      expect(find.text('Problem reported'), findsOneWidget);
      expect(
        find.textContaining(
          'Your reason (not visible to Leo K.): Nobody came.',
        ),
        findsOneWidget,
      );
      for (final key in ['reportProblem', 'complete', 'cancel']) {
        expect(find.byKey(Key('sessionDetail.$key')), findsNothing);
      }
    });

    testWidgets('the other participant sees no reason', (tester) async {
      session = started(
        changes: {
          'dispute': {
            'reportedByMe': false,
            'reportedAt': '2030-03-04T17:00:00.000Z',
            'reason': null,
          },
          'canComplete': false,
          'canReportProblem': false,
        },
      );
      await open(tester);
      expect(
        find.textContaining('Leo K. reported a problem with this session.'),
        findsOneWidget,
      );
      expect(find.textContaining('Your reason'), findsNothing);
    });

    testWidgets('a refusal by the server is shown', (tester) async {
      session = started();
      const refusal = 'A problem was reported for this session.';
      await open(
        tester,
        routes: {
          ApiPaths.sessionAction(sessionId, 'dispute'): (_) =>
              FakeResponse(409, errorJson(409, 'SESSION_DISPUTED', refusal)),
        },
      );
      await tap(tester, 'sessionDetail.reportProblem');
      await tap(tester, 'dispute.confirm');
      expect(find.text(refusal), findsOneWidget);
    });
  });

  group('Dispute decisions', () {
    const decidedAt = '2030-03-05T09:30:00.000Z';
    const note = 'We checked the video class: it took place for 20 minutes.';

    /// A session ended by the SkillSphere team's decision, as the API sends it.
    Map<String, dynamic> decided(
      String status, {
      required Object? decision,
      bool iAmTeacher = false,
      num creditCost = 1,
      Map<String, dynamic>? settlement,
      Map<String, dynamic> dispute = const {},
    }) => finished(
      status,
      iAmTeacher: iAmTeacher,
      changes: {
        'creditCost': creditCost,
        // The decision leaves both empty: nobody cancelled or completed it.
        'cancelledBy': null,
        'completedBy': null,
        'cancelledAt': status == 'CANCELLED' ? decidedAt : null,
        'completedAt': status == 'COMPLETED' ? decidedAt : null,
        'cancellationReason': null,
        'settlement': settlement,
        'dispute': {
          'reportedByMe': true,
          'reportedAt': '2030-03-04T17:00:00.000Z',
          'reason': 'Nobody came.',
          'decision': decision,
          ...dispute,
        },
      },
    );

    Map<String, dynamic> decision(String outcome, {String text = note}) => {
      'outcome': outcome,
      'decidedAt': decidedAt,
      'note': text,
    };

    Finder row(String key) => find.byKey(Key('sessionDetail.decision.$key'));

    /// The decision section shows [outcome], the note and [credits].
    void expectDecision({
      required String outcome,
      required String credits,
      String? shownNote = note,
    }) {
      expect(find.text('Decision on the reported problem'), findsOneWidget);
      expect(
        find.descendant(of: row('outcome'), matching: find.text(outcome)),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: row('outcome'),
          matching: find.textContaining('Decided by the SkillSphere team · '),
        ),
        findsOneWidget,
      );
      if (shownNote == null) {
        expect(row('note'), findsNothing);
      } else {
        expect(
          find.descendant(of: row('note'), matching: find.text(shownNote)),
          findsOneWidget,
        );
        expect(find.text('Note from the SkillSphere team'), findsOneWidget);
      }
      expect(
        find.descendant(of: row('credits'), matching: find.text(credits)),
        findsOneWidget,
      );
      // Not the old placeholder, and nobody is named for ending it.
      expect(find.textContaining('later version'), findsNothing);
      expect(find.byKey(const Key('sessionDetail.nextStep')), findsNothing);
      expect(
        find.byKey(const Key('sessionDetail.decisionMissing')),
        findsNothing,
      );
      expect(find.textContaining('Cancelled by'), findsNothing);
      expect(find.text('Automatically completed'), findsNothing);
      expect(find.textContaining('Marked completed'), findsNothing);
    }

    testWidgets('learner refund: the learner sees the refund and the note', (
      tester,
    ) async {
      session = decided(
        'CANCELLED',
        decision: decision('LEARNER_REFUNDED'),
        settlement: split(1, 0),
      );
      await open(tester);
      expectDecision(
        outcome: 'Full refund to the learner',
        credits: 'Back to you: 1 credit\nTo Leo K.: 0 credits',
      );
      expect(find.text('Credits · the price was 1 credit'), findsOneWidget);
      expect(find.text('Cancelled'), findsOneWidget);
      expect(find.text('No reason given'), findsNothing);
    });

    testWidgets('split: the teacher sees both halves exactly as sent', (
      tester,
    ) async {
      session = decided(
        'COMPLETED',
        iAmTeacher: true,
        decision: decision('SPLIT'),
        settlement: split(0.5, 0.5),
      );
      await open(tester);
      expectDecision(
        outcome: 'Credits split half and half',
        credits: 'Back to Leo K.: 0.5 credits\nTo you: 0.5 credits',
      );
      expect(find.text('Completed'), findsOneWidget);
    });

    testWidgets('teacher paid: the learner sees 0 back and the payment', (
      tester,
    ) async {
      session = decided(
        'COMPLETED',
        creditCost: 1.5,
        decision: decision('TEACHER_PAID'),
        settlement: split(0, 1.5),
      );
      await open(tester);
      expectDecision(
        outcome: 'Full payment to the teacher',
        credits: 'Back to you: 0 credits\nTo Leo K.: 1.5 credits',
      );
      expect(find.text('Credits · the price was 1.5 credits'), findsOneWidget);
    });

    testWidgets('fractional amounts: 0.125 each for a 15-minute session', (
      tester,
    ) async {
      session = decided(
        'COMPLETED',
        creditCost: 0.25,
        decision: decision('SPLIT'),
        settlement: split(0.125, 0.125),
      );
      await open(tester);
      expectDecision(
        outcome: 'Credits split half and half',
        credits: 'Back to you: 0.125 credits\nTo Leo K.: 0.125 credits',
      );
    });

    testWidgets('shows the server\'s amounts, never recalculated ones', (
      tester,
    ) async {
      // Deliberately not half of the price: the app must show what it gets.
      session = decided(
        'COMPLETED',
        decision: decision('SPLIT'),
        settlement: split(0.375, 0.5),
      );
      await open(tester);
      expectDecision(
        outcome: 'Credits split half and half',
        credits: 'Back to you: 0.375 credits\nTo Leo K.: 0.5 credits',
      );
    });

    testWidgets('free session that took place: no credits moved', (
      tester,
    ) async {
      session = decided(
        'COMPLETED',
        creditCost: 0,
        decision: decision('TEACHER_PAID'),
      );
      await open(tester);
      expectDecision(
        outcome: 'The session took place',
        credits: 'No credits moved: this session was free.',
      );
      expect(find.text('Credits'), findsOneWidget);
      expect(find.textContaining('Back to'), findsNothing);
      expect(find.textContaining('the price was'), findsNothing);
    });

    testWidgets('free session that didn\'t take place: no credits moved', (
      tester,
    ) async {
      session = decided(
        'CANCELLED',
        iAmTeacher: true,
        creditCost: 0,
        decision: decision('LEARNER_REFUNDED'),
      );
      await open(tester);
      expectDecision(
        outcome: 'The session didn’t take place',
        credits: 'No credits moved: this session was free.',
      );
    });

    testWidgets('a paid decision without amounts says they\'re unavailable', (
      tester,
    ) async {
      session = decided('COMPLETED', decision: decision('TEACHER_PAID'));
      await open(tester);
      expectDecision(
        outcome: 'Full payment to the teacher',
        credits: 'The credit details aren’t available right now. Pull down to refresh.',
      );
      expect(find.textContaining('Back to'), findsNothing);
    });

    testWidgets('an empty note shows no note row', (tester) async {
      session = decided(
        'CANCELLED',
        decision: decision('LEARNER_REFUNDED', text: '  '),
        settlement: split(1, 0),
      );
      await open(tester);
      expectDecision(
        outcome: 'Full refund to the learner',
        credits: 'Back to you: 1 credit\nTo Leo K.: 0 credits',
        shownNote: null,
      );
    });

    testWidgets('shows nothing private, even if a response carried it', (
      tester,
    ) async {
      session = decided(
        'COMPLETED',
        decision: {
          ...decision('SPLIT'),
          'privateNote': 'INTERNAL-ONLY note',
          'resolvedBy': {'userId': 'admin-1', 'displayName': 'Admin Ann'},
        },
        dispute: {'resolvedById': 'admin-1', 'privateNote': 'INTERNAL-ONLY'},
        settlement: split(0.5, 0.5),
      );
      await open(tester);
      expectDecision(
        outcome: 'Credits split half and half',
        credits: 'Back to you: 0.5 credits\nTo Leo K.: 0.5 credits',
      );
      for (final hidden in ['INTERNAL-ONLY', 'Admin Ann', 'admin-1']) {
        expect(find.textContaining(hidden), findsNothing);
      }
    });

    testWidgets('a pending dispute keeps waiting, without "later version"', (
      tester,
    ) async {
      session = started(
        changes: {
          'dispute': {
            'reportedByMe': false,
            'reportedAt': '2030-03-04T17:00:00.000Z',
            'reason': null,
            'decision': null,
          },
          'canComplete': false,
          'canReportProblem': false,
        },
      );
      await open(tester);
      expect(
        find.textContaining(
          'Leo K. reported a problem with this session. An administrator from '
          'the SkillSphere team will review it and decide. Its credits stay held '
          'until then.',
        ),
        findsOneWidget,
      );
      expect(find.text('Problem reported'), findsOneWidget);
      expect(find.textContaining('later version'), findsNothing);
      expect(find.text('Decision on the reported problem'), findsNothing);
      expect(
        find.byKey(const Key('sessionDetail.decisionMissing')),
        findsNothing,
      );
    });

    testWidgets('the report dialog no longer calls it a later feature', (
      tester,
    ) async {
      session = started();
      await open(tester);
      await tap(tester, 'sessionDetail.reportProblem');
      expect(
        find.textContaining(
          'An administrator will review it and decide what happens to the '
          'session and its credits.',
        ),
        findsOneWidget,
      );
      expect(find.textContaining('later version'), findsNothing);
    });

    for (final (label, bad) in [
      ('missing', null),
      (
        'unknown outcome',
        {'outcome': 'SOMETHING_NEW', 'decidedAt': decidedAt, 'note': note},
      ),
      ('no date', {'outcome': 'SPLIT', 'note': note}),
      ('no note', {'outcome': 'SPLIT', 'decidedAt': decidedAt}),
    ]) {
      testWidgets(
        'an ended disputed session with a $label decision shows no decision',
        (tester) async {
          session = decided(
            'COMPLETED',
            decision: bad,
            settlement: split(0.5, 0.5),
          );
          await open(tester);
          expect(
            find.byKey(const Key('sessionDetail.decisionMissing')),
            findsOneWidget,
          );
          expect(find.text('Decision on the reported problem'), findsNothing);
          for (final key in ['outcome', 'note', 'credits']) {
            expect(row(key), findsNothing);
          }
          expect(find.text('Automatically completed'), findsNothing);
          expect(find.textContaining('Cancelled by'), findsNothing);
          expect(find.text('You’re learning Python'), findsOneWidget);
        },
      );
    }

    testWidgets('ordinary sessions keep their rows and show no decision', (
      tester,
    ) async {
      session = finished(
        'CANCELLED',
        changes: {
          'cancelledBy': otherUserId,
          'cancelledAt': '2030-03-02T10:00:00.000Z',
          'cancellationReason': 'Exam that day',
          'settlement': split(1, 0),
        },
      );
      await open(tester);
      expect(find.text('Cancelled by Leo K.'), findsOneWidget);
      expect(find.text('Exam that day'), findsOneWidget);
      expect(find.text('Back to you: 1 credit'), findsOneWidget);
      expect(find.text('Decision on the reported problem'), findsNothing);
      expect(
        find.byKey(const Key('sessionDetail.decisionMissing')),
        findsNothing,
      );
    });

    group('reading the API', () {
      Map<String, dynamic> withDispute(Object? decisionJson) => {
        ...sessionJson(status: 'COMPLETED', hasEnded: true),
        'dispute': {
          'reportedByMe': false,
          'reportedAt': '2030-03-04T17:00:00.000Z',
          'reason': null,
          'decision': decisionJson,
        },
      };

      test('reads every outcome, the time and the trimmed note', () {
        for (final (api, outcome) in [
          ('LEARNER_REFUNDED', DisputeOutcome.learnerRefunded),
          ('SPLIT', DisputeOutcome.split),
          ('TEACHER_PAID', DisputeOutcome.teacherPaid),
        ]) {
          final read = LearningSession.fromJson(
            withDispute(decision(api, text: '  $note  ')),
          ).dispute!.decision!;
          expect(read.outcome, outcome);
          expect(read.decidedAt, DateTime.parse(decidedAt));
          expect(read.note, note);
        }
      });

      test('no or unreadable decision: null, and the session still loads', () {
        for (final bad in [
          null,
          'SPLIT',
          {'outcome': 'NEW', 'decidedAt': decidedAt, 'note': note},
          {'outcome': 'SPLIT', 'decidedAt': 'not a date', 'note': note},
          {'outcome': 'SPLIT', 'decidedAt': decidedAt, 'note': 3},
        ]) {
          final read = LearningSession.fromJson(withDispute(bad));
          expect(read.dispute, isNotNull);
          expect(read.dispute!.decision, isNull);
        }
      });

      test('a session without a problem has no dispute', () {
        expect(
          LearningSession.fromJson(sessionJson(status: 'COMPLETED')).dispute,
          isNull,
        );
      });
    });
  });

  group('Writing a review', () {
    final reviewable = finished('COMPLETED', changes: {'canReview': true});

    testWidgets('sends the stars and the optional comment once', (
      tester,
    ) async {
      session = reviewable;
      final api = await open(
        tester,
        routes: {
          ApiPaths.sessionAction(sessionId, 'review'): (_) {
            session = finished('COMPLETED');
            return const FakeResponse(201, {});
          },
        },
      );
      await tap(tester, 'sessionDetail.review');
      expect(find.text('Choose 1 to 5 stars'), findsOneWidget);
      await tap(tester, 'review.submit');
      expect(find.byKey(const Key('review.confirm')), findsNothing);

      await typeInto(tester, 'review.comment', 'x' * 1001);
      final comment = find.descendant(
        of: find.byKey(const Key('review.comment')),
        matching: find.byType(TextField),
      );
      expect(tester.widget<TextField>(comment).controller!.text.length, 1000);
      await typeInto(tester, 'review.comment', ' Very patient! ');
      await tap(tester, 'review.star.5');
      await tap(tester, 'review.star.4');
      await tap(tester, 'review.submit');
      expect(
        find.textContaining('You can’t change or delete it later.'),
        findsOneWidget,
      );
      expect(sent(api, 'review'), isEmpty);
      await tap(tester, 'review.confirm');
      expect(sent(api, 'review').single.data, {
        'rating': 4,
        'comment': 'Very patient!',
      });
      expect(find.text('Review published. Thank you!'), findsOneWidget);
      expect(find.text('You’re learning Python'), findsOneWidget);
      expect(find.byKey(const Key('sessionDetail.review')), findsNothing);
    });

    testWidgets('works without a comment, and keeps it after an error', (
      tester,
    ) async {
      session = reviewable;
      final api = await open(
        tester,
        route: Routes.writeReview(sessionId),
        routes: {
          ApiPaths.sessionAction(sessionId, 'review'): (_) =>
              const FakeResponse.offline(),
        },
      );
      await tap(tester, 'review.star.1');
      await tap(tester, 'review.submit');
      await tap(tester, 'review.confirm');
      expect(sent(api, 'review').single.data, {'rating': 1});
      expect(find.byKey(const Key('review.error')), findsOneWidget);
      expect(find.text('Publish review'), findsOneWidget);
    });

    testWidgets('is not offered when the server refuses it', (tester) async {
      session = finished('COMPLETED');
      await open(tester, route: Routes.writeReview(sessionId));
      expect(find.byKey(const Key('review.unavailable')), findsOneWidget);
    });
  });

  group('Reviews on a profile', () {
    Map<String, dynamic> review(String id, {bool hidden = false}) => {
      'id': id,
      'rating': 4,
      'comment': 'Comment $id',
      'createdAt': '2030-03-04T17:00:00.000Z',
      'reviewer': hidden ? null : mayaParticipant,
    };
    Map<String, dynamic> page(
      List<Map<String, dynamic>> items,
      num? average, {
      int page = 1,
      int? total,
    }) => {
      ...pageJson(items, page: page, pageSize: 10, total: total),
      'averageRating': average,
    };
    final profile = Routes.student(otherUserId);
    final path = ApiPaths.reviews(otherUserId);

    testWidgets('shows the average, and hides a writer who hid their profile', (
      tester,
    ) async {
      var hidden = false;
      await open(
        tester,
        route: profile,
        routes: {
          path: (r) => FakeResponse(
            200,
            r.query['page'] == 1
                ? page([review('a', hidden: hidden)], 4.3, total: 11)
                : page([review('b')], 4.3, page: 2, total: 11),
          ),
        },
      );
      final tile = find.byKey(const Key('review.a'));
      Finder inTile(String text) =>
          find.descendant(of: tile, matching: find.text(text));
      expect(find.text('4.3'), findsOneWidget);
      expect(find.text('11 reviews'), findsOneWidget);
      expect(inTile('Maya F.'), findsOneWidget);
      expect(inTile('Comment a'), findsOneWidget);
      expect(tester.widget<ListTile>(tile).onTap, isNotNull);
      await tap(tester, 'paged.loadMore');
      expect(find.text('Comment b'), findsOneWidget);

      // Opened again after the writer hid their profile.
      hidden = true;
      router(tester).go(Routes.home);
      await settle(tester);
      router(tester).go(profile);
      await settle(tester);
      expect(inTile('Anonymous student'), findsOneWidget);
      expect(inTile('Comment a'), findsOneWidget);
      expect(find.text('Maya F.'), findsNothing);
      expect(tester.widget<ListTile>(tile).onTap, isNull);
    });

    testWidgets('shows an error with a retry, and an empty list', (
      tester,
    ) async {
      var offline = true;
      await open(
        tester,
        route: profile,
        routes: {
          path: (_) => offline
              ? const FakeResponse.offline()
              : FakeResponse(200, page([], null)),
        },
      );
      offline = false;
      await tap(tester, 'reviews.retry');
      expect(find.text('No reviews yet.'), findsOneWidget);
    });

    testWidgets('do not exist before the launch', (tester) async {
      final api = await open(tester, route: profile, launched: false);
      expect(find.text('Leo K.'), findsOneWidget);
      expect(find.byKey(const Key('reviews')), findsNothing);
      expect(api.count(path), 0);
    });
  });

  testWidgets('before the launch, an ended session works as before', (
    tester,
  ) async {
    session = sessionJson(hasEnded: true);
    await open(tester, launched: false);
    expect(find.text('Mark as completed'), findsOneWidget);
    expect(find.byKey(const Key('sessionDetail.cancel')), findsOneWidget);
    for (final key in ['reportProblem', 'review']) {
      expect(find.byKey(Key('sessionDetail.$key')), findsNothing);
    }
    await tap(tester, 'sessionDetail.complete');
    expect(
      find.text('This records the session as completed for both of you.'),
      findsOneWidget,
    );
    expect(find.textContaining('redit'), findsNothing);
  });
}
