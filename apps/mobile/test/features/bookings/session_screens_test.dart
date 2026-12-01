import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';

import '../../helpers/booking_fixtures.dart';
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';

void main() {
  late InMemoryTokenStorage storage;

  setUp(() => storage = signedInStorage());

  group('My sessions', () {
    testWidgets('tabs load each view; tiles show role, time and status', (
      tester,
    ) async {
      final api = bookingApi({
        ApiPaths.sessions: (r) => FakeResponse(
          200,
          pageJson(switch (r.query['view']) {
            'completed' => [
              sessionJson(
                id: 'done',
                status: 'COMPLETED',
                completedBy: myUserId,
                hasEnded: true,
              ),
            ],
            'cancelled' => <Map<String, dynamic>>[],
            _ => [
              sessionJson(),
              sessionJson(id: 'ended', iAmTeacher: false, hasEnded: true),
            ],
          }),
        ),
      });
      await pumpApp(tester, storage: storage, adapter: api);
      await tapOn(tester, find.byKey(const Key('home.mySessions')));
      await settle(tester);

      expect(find.text('Teaching Python to Leo K.'), findsOneWidget);
      expect(find.text('Learning Python with Leo K.'), findsOneWidget);
      expect(find.text('Ended – mark completed'), findsOneWidget);
      expect(find.textContaining("phone's time zone"), findsOneWidget);

      await tapOn(tester, find.byKey(const Key('sessions.tab.completed')));
      await settle(tester);
      expect(find.byKey(const Key('session.done')), findsOneWidget);
      await tapOn(tester, find.byKey(const Key('sessions.tab.cancelled')));
      await settle(tester);
      expect(find.byKey(const Key('sessions.cancelled.empty')), findsOneWidget);
      expect(
        api.requests
            .where((r) => r.path == ApiPaths.sessions)
            .map((r) => r.query['view'])
            .toSet(),
        containsAll(['upcoming', 'completed', 'cancelled']),
      );
    });

    testWidgets('errors offer a retry', (tester) async {
      var offline = true;
      final api = bookingApi({
        ApiPaths.sessions: (_) => offline
            ? const FakeResponse.offline()
            : FakeResponse(200, pageJson([sessionJson()])),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.mySessions,
      );
      expect(find.text("Couldn't load sessions"), findsOneWidget);
      offline = false;
      await tapOn(tester, find.byKey(const Key('error.retry')));
      await settle(tester);
      expect(find.byKey(const Key('session.$sessionId')), findsOneWidget);
    });
  });

  group('Session details', () {
    testWidgets('shows the booking and links to the other participant', (
      tester,
    ) async {
      final api = bookingApi({
        ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.session(sessionId),
      );

      expect(find.text('You’re teaching Python'), findsOneWidget);
      expect(find.text('Leo K.'), findsOneWidget);
      expect(find.text('1 h'), findsOneWidget);
      expect(find.text('Europe/London'), findsOneWidget);
      expect(find.text('Library, room 2'), findsOneWidget);
      expect(
        find.byKey(const Key('sessionDetail.complete')),
        findsNothing,
      ); // not ended yet

      await tapOn(tester, find.byKey(const Key('participant.$otherUserId')));
      await settle(tester);
      expect(find.text('Student profile'), findsOneWidget);
    });

    testWidgets(
      "the other participant's proposal can be accepted after confirmation",
      (tester) async {
        var moved = false;
        final api = bookingApi({
          ApiPaths.session(sessionId): (_) => FakeResponse(
            200,
            moved
                ? sessionJson()
                : sessionJson(proposal: proposalJson(byMe: false)),
          ),
          ApiPaths.sessionAction(sessionId, 'reschedule/accept'): (_) {
            moved = true;
            return FakeResponse(200, sessionJson());
          },
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: Routes.session(sessionId),
        );

        expect(find.byKey(const Key('sessionDetail.proposal')), findsOneWidget);
        expect(
          find.textContaining('Leo K. proposed a new time'),
          findsOneWidget,
        );
        expect(find.byKey(const Key('sessionDetail.reschedule')), findsNothing);

        await tapOn(
          tester,
          find.byKey(const Key('sessionDetail.acceptProposal')),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('acceptProposal.confirm')));
        await settle(tester);

        expect(
          api.count(ApiPaths.sessionAction(sessionId, 'reschedule/accept')),
          1,
        );
        expect(find.text('Session moved to the new time.'), findsOneWidget);
        expect(find.byKey(const Key('sessionDetail.proposal')), findsNothing);
      },
    );

    testWidgets(
      'my own proposal waits for the other person and can be withdrawn',
      (tester) async {
        final api = bookingApi({
          ApiPaths.session(sessionId): (_) => FakeResponse(
            200,
            sessionJson(proposal: proposalJson(byMe: true)),
          ),
          ApiPaths.sessionAction(sessionId, 'reschedule/withdraw'): (_) =>
              FakeResponse(200, sessionJson()),
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: Routes.session(sessionId),
        );

        expect(
          find.textContaining('Waiting for Leo K. to confirm'),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('sessionDetail.acceptProposal')),
          findsNothing,
        );
        await tapOn(
          tester,
          find.byKey(const Key('sessionDetail.withdrawProposal')),
        );
        await settle(tester);
        expect(
          api.count(ApiPaths.sessionAction(sessionId, 'reschedule/withdraw')),
          1,
        );
        expect(find.text('Proposal withdrawn.'), findsOneWidget);
      },
    );

    testWidgets('cancelling explains it affects both and sends the reason', (
      tester,
    ) async {
      final api = bookingApi({
        ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
        ApiPaths.sessionAction(sessionId, 'cancel'): (_) => FakeResponse(
          200,
          sessionJson(status: 'CANCELLED', cancelledBy: myUserId),
        ),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.session(sessionId),
      );

      await tapOn(tester, find.byKey(const Key('sessionDetail.cancel')));
      await tester.pumpAndSettle();
      expect(find.textContaining('for both you and Leo K.'), findsOneWidget);
      await tester.enterText(
        find.byKey(const Key('cancelSession.reason')),
        'Exam that day',
      );
      await tester.tap(find.byKey(const Key('cancelSession.confirm')));
      await settle(tester);

      final cancel = api.requests.singleWhere(
        (r) => r.path == ApiPaths.sessionAction(sessionId, 'cancel'),
      );
      expect(cancel.data, {'reason': 'Exam that day'});
      expect(find.text('Session cancelled.'), findsOneWidget);
    });

    testWidgets('an ended session can be marked completed', (tester) async {
      var done = false;
      final api = bookingApi({
        ApiPaths.session(sessionId): (_) => FakeResponse(
          200,
          done
              ? sessionJson(
                  status: 'COMPLETED',
                  completedBy: myUserId,
                  hasEnded: true,
                )
              : sessionJson(hasEnded: true),
        ),
        ApiPaths.sessionAction(sessionId, 'complete'): (_) {
          done = true;
          return FakeResponse(
            200,
            sessionJson(
              status: 'COMPLETED',
              completedBy: myUserId,
              hasEnded: true,
            ),
          );
        },
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.session(sessionId),
      );

      expect(
        find.byKey(const Key('sessionDetail.needsCompletion')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('sessionDetail.reschedule')), findsNothing);
      await tapOn(tester, find.byKey(const Key('sessionDetail.complete')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('completeSession.confirm')));
      await settle(tester);

      expect(find.text('Session marked as completed.'), findsOneWidget);
      expect(find.text('Marked completed by you'), findsOneWidget);
      expect(find.byKey(const Key('sessionDetail.cancel')), findsNothing);
    });

    testWidgets('server errors on actions are shown', (tester) async {
      final api = bookingApi({
        ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
        ApiPaths.sessionAction(sessionId, 'cancel'): (_) => FakeResponse(
          409,
          errorJson(
            409,
            'SESSION_NOT_SCHEDULED',
            'This session is already completed.',
          ),
        ),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.session(sessionId),
      );
      await tapOn(tester, find.byKey(const Key('sessionDetail.cancel')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('cancelSession.confirm')));
      await settle(tester);
      expect(find.text('This session is already completed.'), findsOneWidget);
    });
  });

  group('Rescheduling', () {
    testWidgets(
      'proposes a new time after confirmation, keeping the booking until accepted',
      (tester) async {
        final api = bookingApi({
          ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
          ApiPaths.sessionAction(sessionId, 'reschedule'): (_) => FakeResponse(
            200,
            sessionJson(proposal: proposalJson(byMe: true)),
          ),
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: Routes.session(sessionId),
        );
        await tapOn(tester, find.byKey(const Key('sessionDetail.reschedule')));
        await settle(tester);

        expect(find.byKey(const Key('reschedule.current')), findsOneWidget);
        // Same time as now is refused locally.
        await tapOn(tester, find.byKey(const Key('reschedule.submit')));
        await tester.pumpAndSettle();
        expect(
          find.text('That is the current time of the session.'),
          findsOneWidget,
        );

        await tapOn(tester, find.byKey(const Key('time.duration')));
        await tester.pumpAndSettle();
        await tester.tap(find.text('45 min').last);
        await tester.pumpAndSettle();
        await tapOn(tester, find.byKey(const Key('reschedule.submit')));
        await tester.pumpAndSettle();
        expect(
          find.textContaining(
            'Until they do, the session stays at its current time',
          ),
          findsOneWidget,
        );
        await tester.tap(find.byKey(const Key('reschedule.confirm')));
        await settle(tester);

        final patch = api.requests.singleWhere(
          (r) => r.path == ApiPaths.sessionAction(sessionId, 'reschedule'),
        );
        expect((patch.data! as Map)['durationMinutes'], 45);
        expect(
          DateTime.parse((patch.data! as Map)['startsAt'] as String),
          futureStart,
        );
        expect(
          find.text('Proposal sent. Leo K. has to confirm it.'),
          findsOneWidget,
        );
        expect(find.text('Session'), findsOneWidget); // back on details
      },
    );

    testWidgets('a conflicting proposal shows the server message', (
      tester,
    ) async {
      final api = bookingApi({
        ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
        ApiPaths.sessionAction(sessionId, 'reschedule'): (_) => FakeResponse(
          409,
          errorJson(
            409,
            'SESSION_CONFLICT',
            'You already have another session at that time.',
          ),
        ),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.rescheduleSession(sessionId),
      );
      await tapOn(tester, find.byKey(const Key('time.duration')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('2 h').last);
      await tester.pumpAndSettle();
      await tapOn(tester, find.byKey(const Key('reschedule.submit')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('reschedule.confirm')));
      await settle(tester);

      expect(find.byKey(const Key('reschedule.error')), findsOneWidget);
      expect(
        find.text('You already have another session at that time.'),
        findsOneWidget,
      );
    });
  });

  group('Home', () {
    testWidgets('shows the next session and new requests, and links to them', (
      tester,
    ) async {
      final api = bookingApi({
        ApiPaths.sessions: (_) => FakeResponse(200, pageJson([sessionJson()])),
        ApiPaths.receivedRequests: (r) =>
            FakeResponse(200, pageJson([requestJson()], total: 2)),
        ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
      });
      await pumpApp(tester, storage: storage, adapter: api);

      expect(find.text('Next: Python with Leo K.'), findsOneWidget);
      expect(find.text('2 new learning requests'), findsOneWidget);
      expect(
        api.requests
            .firstWhere((r) => r.path == ApiPaths.receivedRequests)
            .query['status'],
        'PENDING',
      );

      await tapOn(tester, find.byKey(const Key('home.nextSession')));
      await settle(tester);
      expect(find.text('You’re teaching Python'), findsOneWidget);

      await tester.pageBack();
      await settle(tester);
      await tapOn(tester, find.byKey(const Key('home.pendingRequests')));
      await settle(tester);
      expect(find.text('Learning requests'), findsOneWidget);
    });

    testWidgets('with nothing booked it says so', (tester) async {
      await pumpApp(tester, storage: storage, adapter: bookingApi());
      expect(find.text('No upcoming sessions'), findsOneWidget);
      expect(find.text('No new learning requests'), findsOneWidget);
    });
  });
}
