import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/features/credits/data/credit_models.dart';

import '../helpers/booking_fixtures.dart';
import '../helpers/fakes.dart';
import '../helpers/profile_fixtures.dart';
import '../helpers/pump_app.dart';

typedef Routed = Map<String, FakeResponse Function(RecordedRequest r)>;

Map<String, dynamic> creditsJson({num available = 9, num held = 1}) => {
  'available': available,
  'held': held,
  'pricePerHour': 1,
};

Map<String, dynamic> transactionJson(
  String type,
  num available,
  num held, {
  bool session = true,
}) => {
  'id': type,
  'type': type,
  'availableChange': available,
  'heldChange': held,
  'createdAt': '2030-03-01T10:00:00.000Z',
  'session': session ? {'id': sessionId, 'skillName': 'Python'} : null,
};

void main() {
  final summary = find.byKey(const Key('credits.summary'));
  final notEnough = find.byKey(const Key('credits.notEnough'));

  /// Opens [route] with credits launched ([credits]), or not launched (null:
  /// the server answers 404, like today's).
  Future<FakeHttpAdapter> open(
    WidgetTester tester,
    String route, {
    Map<String, dynamic>? credits,
    Routed routes = const {},
  }) async {
    final api = bookingApi({
      ApiPaths.myProfile: (_) => FakeResponse(200, myProfileJson()),
      if (credits != null) ApiPaths.credits: (_) => FakeResponse(200, credits),
      ...routes,
    });
    await pumpApp(
      tester,
      storage: signedInStorage(),
      adapter: api,
      goTo: route,
    );
    return api;
  }

  Future<void> chooseDuration(WidgetTester tester, String label) async {
    await tapOn(tester, find.byKey(const Key('time.duration')));
    await tester.pumpAndSettle();
    await tester.tap(find.text(label).last);
    await tester.pumpAndSettle();
  }

  test('amounts have no useless decimals', () {
    expect([10, 1, 0.5, 1.25, 0.125, 0].map(formatAmount), [
      '10',
      '1',
      '0.5',
      '1.25',
      '0.125',
      '0',
    ]);
    expect(formatCredits(1), '1 credit');
    expect(formatCredits(1.5), '1.5 credits');
  });

  group('Before the launch', () {
    testWidgets('the profile shows no credits', (tester) async {
      final api = await open(tester, Routes.myProfile);
      expect(api.count(ApiPaths.credits), 1);
      expect(find.text('Maya F.'), findsOneWidget);
      expect(find.textContaining('redit'), findsNothing);
    });

    testWidgets('an error is not mistaken for launched credits', (
      tester,
    ) async {
      await open(
        tester,
        Routes.myProfile,
        routes: {ApiPaths.credits: (_) => const FakeResponse(500)},
      );
      expect(find.text('Maya F.'), findsOneWidget);
      expect(find.textContaining('redit'), findsNothing);
    });

    testWidgets('requests and sessions are free, without a price', (
      tester,
    ) async {
      await open(
        tester,
        Routes.requestToLearn(otherUserId),
        routes: {
          // Today's server doesn't send a price.
          ApiPaths.learningRequest(requestId): (_) =>
              FakeResponse(200, requestJson()),
          ApiPaths.session(sessionId): (_) => FakeResponse(
            200,
            sessionJson(iAmTeacher: false, proposal: proposalJson(byMe: false)),
          ),
        },
      );
      expect(find.byKey(const Key('request.send')), findsOneWidget);
      expect(find.byKey(const Key('request.price')), findsNothing);

      for (final route in [
        Routes.learningRequest(requestId),
        Routes.session(sessionId),
      ]) {
        router(tester).go(route);
        await settle(tester);
        expect(find.text('Duration'), findsOneWidget);
        expect(find.textContaining('rice'), findsNothing);
        expect(find.textContaining('redit'), findsNothing);
      }
    });

    testWidgets('the history says that credits are not available yet', (
      tester,
    ) async {
      await open(tester, Routes.creditHistory);
      expect(
        find.text('Learning credits aren’t available yet.'),
        findsOneWidget,
      );
    });
  });

  group('Profile', () {
    testWidgets('shows available and held credits, also on a small phone '
        'with large text', (tester) async {
      await open(
        tester,
        Routes.myProfile,
        credits: creditsJson(available: 8.5, held: 1.5),
        routes: {
          ApiPaths.creditTransactions: (_) => FakeResponse(200, pageJson([])),
        },
      );
      Finder inSummary(String text) =>
          find.descendant(of: summary, matching: find.text(text));
      expect(inSummary('8.5'), findsOneWidget);
      expect(inSummary('Available credits'), findsOneWidget);
      expect(inSummary('1.5'), findsOneWidget);
      expect(inSummary('Held credits'), findsOneWidget);

      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await tester.pumpAndSettle(); // An overflow would fail the test.

      await tapOn(tester, find.byKey(const Key('credits.history')));
      await settle(tester);
      expect(find.text('No credit changes yet.'), findsOneWidget);
    });

    testWidgets('a failed refresh shows no outdated balance, and a retry', (
      tester,
    ) async {
      var offline = false;
      await open(
        tester,
        Routes.myProfile,
        routes: {
          ApiPaths.credits: (_) => offline
              ? const FakeResponse.offline()
              : FakeResponse(200, creditsJson()),
        },
      );
      expect(summary, findsOneWidget);

      offline = true;
      await tester.fling(find.text('Maya F.'), const Offset(0, 400), 1000);
      await settle(tester);
      expect(summary, findsNothing);
      expect(find.byKey(const Key('credits.error')), findsOneWidget);

      offline = false;
      await tapOn(tester, find.byKey(const Key('credits.retry')));
      await settle(tester);
      expect(summary, findsOneWidget);
    });
  });

  group('Credit history', () {
    testWidgets('shows what each change was, with its sign and session', (
      tester,
    ) async {
      await open(
        tester,
        Routes.creditHistory,
        credits: creditsJson(),
        routes: {
          ApiPaths.creditTransactions: (_) => FakeResponse(
            200,
            pageJson([
              transactionJson('TRANSFER', 0.5, 0),
              transactionJson('SETTLEMENT', 0, -1),
              transactionJson('REFUND', 0.125, -0.125),
              transactionJson('RELEASE', 0.25, -0.25),
              transactionJson('RESERVATION', -1.5, 1.5),
              transactionJson('INITIAL_GRANT', 10, 0, session: false),
              transactionJson('SOMETHING_NEW', 2, 0, session: false),
            ]),
          ),
          ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
        },
      );
      for (final (type, label, amount) in [
        ('TRANSFER', 'Received from the learner', '+0.5'),
        ('SETTLEMENT', 'Paid to the teacher', '−1 held'),
        ('REFUND', 'Refund', '+0.125'),
        ('RELEASE', 'Returned for a shorter session', '+0.25'),
        ('RESERVATION', 'Reserved for a session', '−1.5'),
        ('INITIAL_GRANT', 'Starting credits', '+10'),
        ('SOMETHING_NEW', 'Credit change', '+2'),
      ]) {
        final tile = find.byKey(Key('credit.$type'));
        for (final text in [label, amount]) {
          expect(
            find.descendant(of: tile, matching: find.text(text)),
            findsOneWidget,
          );
        }
      }
      expect(find.textContaining('Python · Mar 1, 2030'), findsNWidgets(5));

      await tapOn(tester, find.byKey(const Key('credit.RESERVATION')));
      await settle(tester);
      expect(find.text('You’re teaching Python'), findsOneWidget);
    });

    testWidgets('loads more pages, and offers a retry after an error', (
      tester,
    ) async {
      var offline = true;
      await open(
        tester,
        Routes.creditHistory,
        credits: creditsJson(),
        routes: {
          ApiPaths.creditTransactions: (r) => offline
              ? const FakeResponse.offline()
              : FakeResponse(
                  200,
                  pageJson(
                    [
                      r.query['page'] == 1
                          ? transactionJson('REFUND', 1, -1)
                          : transactionJson('RESERVATION', -1, 1),
                    ],
                    page: r.query['page'] as int,
                    total: 21,
                  ),
                ),
        },
      );
      expect(find.text("Couldn't load your credit history"), findsOneWidget);
      offline = false;
      await tapOn(tester, find.byKey(const Key('error.retry')));
      await settle(tester);
      expect(find.byKey(const Key('credit.REFUND')), findsOneWidget);

      await tapOn(tester, find.byKey(const Key('paged.loadMore')));
      await settle(tester);
      expect(find.byKey(const Key('credit.RESERVATION')), findsOneWidget);
    });
  });

  group('Learning request', () {
    testWidgets('shows the price for the chosen duration, and warns', (
      tester,
    ) async {
      await open(
        tester,
        Routes.requestToLearn(otherUserId),
        credits: creditsJson(available: 1, held: 0),
      );
      expect(find.text('Price (1 credit per hour)'), findsOneWidget);
      expect(find.text('1 credit'), findsOneWidget);
      expect(
        find.textContaining(
          'You have 1 credit available. Sending the request is free: the price '
          'is reserved only when',
        ),
        findsOneWidget,
      );
      expect(notEnough, findsNothing);

      await chooseDuration(tester, '1 h 15 min');
      expect(find.text('1.25 credits'), findsOneWidget);
      expect(notEnough, findsOneWidget);
      // Only a warning: credits can be earned until the teacher answers.
      final send = find.descendant(
        of: find.byKey(const Key('request.send')),
        matching: find.byType(FilledButton),
      );
      expect(tester.widget<FilledButton>(send).enabled, isTrue);
    });

    testWidgets('the learner sees the price of a sent request', (tester) async {
      await open(
        tester,
        Routes.learningRequest(requestId),
        credits: creditsJson(available: 0.5),
        routes: {
          ApiPaths.learningRequest(requestId): (_) => FakeResponse(200, {
            ...requestJson(iAmRecipient: false),
            'creditCost': 1,
          }),
        },
      );
      expect(
        find.text('Price · reserved when the request is accepted'),
        findsOneWidget,
      );
      expect(notEnough, findsOneWidget);
    });

    testWidgets('accepting shows the price, and the server’s refusal', (
      tester,
    ) async {
      const refusal =
          "The learner doesn't have enough learning credits for this session.";
      final api = await open(
        tester,
        Routes.learningRequest(requestId),
        credits: creditsJson(available: 0),
        routes: {
          ApiPaths.learningRequest(requestId): (_) =>
              FakeResponse(200, {...requestJson(), 'creditCost': 1}),
          ApiPaths.learningRequestAction(requestId, 'accept'): (_) =>
              FakeResponse(409, errorJson(409, 'NOT_ENOUGH_CREDITS', refusal)),
        },
      );
      expect(notEnough, findsNothing); // The teacher doesn't pay.
      await tapOn(tester, find.byKey(const Key('requestDetail.accept')));
      await settle(tester);
      expect(find.textContaining('Leo K. pays 1 credit'), findsOneWidget);
      await tapOn(tester, find.byKey(const Key('acceptRequest.confirm')));
      await settle(tester);
      expect(api.count(ApiPaths.learningRequestAction(requestId, 'accept')), 1);
      expect(find.text(refusal), findsOneWidget);
      expect(find.text('Session booked.'), findsNothing);
    });
  });

  group('Session', () {
    Map<String, dynamic> paid({
      bool iAmTeacher = false,
      String status = 'SCHEDULED',
      num? newPrice,
    }) => {
      ...sessionJson(
        iAmTeacher: iAmTeacher,
        status: status,
        cancelledBy: status == 'CANCELLED' ? otherUserId : null,
      ),
      'creditCost': 1,
      if (newPrice != null) ...{
        'proposal': {...proposalJson(byMe: false), 'creditCost': newPrice},
        'canRespondToProposal': true,
      },
    };

    Future<void> openSession(
      WidgetTester tester,
      Map<String, dynamic> session, {
      num available = 9,
      String? route,
    }) => open(
      tester,
      route ?? Routes.session(sessionId),
      credits: creditsJson(available: available),
      routes: {ApiPaths.session(sessionId): (_) => FakeResponse(200, session)},
    );

    testWidgets('shows the held price, but none when cancelled', (
      tester,
    ) async {
      await openSession(tester, paid());
      expect(
        find.text('Price · held until the session is completed'),
        findsOneWidget,
      );
      expect(find.text('1 credit'), findsOneWidget);
      expect(notEnough, findsNothing);
    });

    testWidgets('shows no price when cancelled', (tester) async {
      await openSession(tester, paid(status: 'CANCELLED'));
      expect(find.textContaining('Price'), findsNothing);
    });

    testWidgets('a proposed time shows its price, also when accepting', (
      tester,
    ) async {
      await openSession(tester, paid(newPrice: 1.5), available: 0.5);
      const change = 'The price changes from 1 credit to 1.5 credits.';
      expect(find.textContaining(change), findsOneWidget);
      expect(notEnough, findsNothing); // 0.5 more is exactly enough.
      await tapOn(
        tester,
        find.byKey(const Key('sessionDetail.acceptProposal')),
      );
      await settle(tester);
      expect(find.textContaining(change), findsNWidgets(2));
    });

    testWidgets('warns only the learner about an unaffordable new time', (
      tester,
    ) async {
      await openSession(tester, paid(newPrice: 1.5), available: 0.25);
      expect(notEnough, findsOneWidget);
    });

    testWidgets('the teacher gets no warning about the learner', (
      tester,
    ) async {
      await openSession(
        tester,
        paid(newPrice: 1.5, iAmTeacher: true),
        available: 0,
      );
      expect(find.textContaining('The price changes'), findsOneWidget);
      expect(notEnough, findsNothing);
    });

    testWidgets('proposing a longer time shows the new price', (tester) async {
      await openSession(
        tester,
        paid(),
        available: 0.5,
        route: Routes.rescheduleSession(sessionId),
      );
      expect(find.text('Price at the new time (now 1 credit)'), findsOneWidget);
      await chooseDuration(tester, '1 h 45 min');
      expect(find.text('1.75 credits'), findsOneWidget);
      expect(notEnough, findsOneWidget);
    });

    testWidgets('sessions from before the launch stay free', (tester) async {
      await openSession(tester, {
        ...paid(),
        'creditCost': 0,
      }, route: Routes.rescheduleSession(sessionId));
      expect(find.byKey(const Key('reschedule.submit')), findsOneWidget);
      expect(find.textContaining('Price'), findsNothing);
    });
  });
}
