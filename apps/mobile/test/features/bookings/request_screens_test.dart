import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/core/utils/clock.dart';

import '../../helpers/booking_fixtures.dart';
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';

void main() {
  late InMemoryTokenStorage storage;

  setUp(() => storage = signedInStorage());

  /// Leo teaches Python and Dart, so the skill must be chosen explicitly.
  Map<String, dynamic> leoTeachingTwo() => publicProfileJson(
    skills: mySkillsJson(
      teaching: [teachPython, listingJson('l-dart', dartJson)],
      learning: [],
    ),
  );

  group('Request to learn', () {
    testWidgets(
      'public profiles offer "Request to learn"; my own preview does not',
      (tester) async {
        final api = bookingApi({
          ApiPaths.publicProfile(myUserId): (_) =>
              FakeResponse(200, publicProfileJson(userId: myUserId)),
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: Routes.student(otherUserId),
        );
        expect(
          find.byKey(const Key('publicProfile.requestToLearn')),
          findsOneWidget,
        );

        router(tester).go(Routes.student(myUserId));
        await settle(tester);
        expect(
          find.byKey(const Key('publicProfile.requestToLearn')),
          findsNothing,
        );
      },
    );

    testWidgets(
      'sends a request after validation and confirmation, then shows it',
      (tester) async {
        final api = bookingApi({
          ApiPaths.publicProfile(otherUserId): (_) =>
              FakeResponse(200, leoTeachingTwo()),
          ApiPaths.learningRequests: (_) =>
              FakeResponse(201, requestJson(iAmRecipient: false)),
          ApiPaths.learningRequest(requestId): (_) =>
              FakeResponse(200, requestJson(iAmRecipient: false)),
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: Routes.student(otherUserId),
        );
        await tapOn(
          tester,
          find.byKey(const Key('publicProfile.requestToLearn')),
        );
        await settle(tester);
        expect(find.text('Ask Leo K. to teach you'), findsOneWidget);

        // No skill chosen yet (two to choose from).
        await tapOn(tester, find.byKey(const Key('request.send')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('request.skillError')), findsOneWidget);
        expect(
          api.requests.where((r) => r.path == ApiPaths.learningRequests),
          isEmpty,
        );

        await tapOn(
          tester,
          find.byKey(const Key('request.skill.$skillPython')),
        );
        await tester.pumpAndSettle();
        await tapOn(tester, find.byKey(const Key('time.duration')));
        await tester.pumpAndSettle();
        await tester.tap(find.text('1 h 30 min').last);
        await tester.pumpAndSettle();
        await typeInto(tester, 'request.location', 'Online (Zoom)');
        await typeInto(tester, 'request.message', 'Hi Leo!');
        await tapOn(tester, find.byKey(const Key('request.send')));
        await tester.pumpAndSettle();

        expect(find.text('Send request?'), findsOneWidget);
        await tester.tap(find.byKey(const Key('request.confirm')));
        await settle(tester);

        final post = api.requests.singleWhere(
          (r) => r.path == ApiPaths.learningRequests,
        );
        final body = post.data! as Map;
        expect(body['recipientId'], otherUserId);
        expect(body['skillId'], skillPython);
        expect(body['durationMinutes'], 90);
        expect(
          body['timezone'],
          'Europe/London',
        ); // the student's profile time zone
        expect(body['location'], 'Online (Zoom)');
        expect(body['message'], 'Hi Leo!');
        final start = DateTime.parse(body['startsAt'] as String);
        expect(start.isUtc, isTrue);
        expect(start.toLocal().hour, 18); // default: tomorrow 18:00 local

        expect(find.text('Request sent to Leo K..'), findsOneWidget);
        expect(find.text('Learning request'), findsOneWidget); // details screen
        expect(find.byKey(const Key('requestDetail.cancel')), findsOneWidget);
      },
    );

    testWidgets('a time that has passed is caught before sending', (
      tester,
    ) async {
      // The clock jumps 3 days ahead after the form opened: tomorrow 18:00 is now in the past.
      var now = DateTime.now();
      final api = bookingApi();
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.requestToLearn(otherUserId),
        overrides: [clockProvider.overrideWithValue(() => now)],
      );
      now = now.add(const Duration(days: 3));
      await tapOn(tester, find.byKey(const Key('request.send')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('time.error')), findsOneWidget);
      expect(find.text('Choose a time in the future.'), findsOneWidget);
      expect(
        api.requests.where((r) => r.path == ApiPaths.learningRequests),
        isEmpty,
      );
    });

    testWidgets("shows the server's reason when the request is refused", (
      tester,
    ) async {
      final api = bookingApi({
        ApiPaths.learningRequests: (_) => FakeResponse(
          409,
          errorJson(
            409,
            'REQUEST_ALREADY_PENDING',
            'You already have a pending request to this student for this skill.',
          ),
        ),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.requestToLearn(otherUserId),
      );

      await tapOn(tester, find.byKey(const Key('request.send')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('request.confirm')));
      await settle(tester);

      expect(find.byKey(const Key('request.error')), findsOneWidget);
      expect(
        find.text(
          'You already have a pending request to this student for this skill.',
        ),
        findsOneWidget,
      );
      expect(
        find.text('Request to learn'),
        findsOneWidget,
      ); // still on the form
    });
  });

  group('Requests lists', () {
    testWidgets(
      'received requests can be accepted (books and opens the session)',
      (tester) async {
        var accepted = false;
        final api = bookingApi({
          ApiPaths.receivedRequests: (_) => FakeResponse(
            200,
            pageJson([
              requestJson(
                status: accepted ? 'ACCEPTED' : 'PENDING',
                sessionId: accepted ? sessionId : null,
              ),
            ]),
          ),
          ApiPaths.learningRequestAction(requestId, 'accept'): (_) {
            accepted = true;
            return FakeResponse(200, {
              'request': requestJson(status: 'ACCEPTED', sessionId: sessionId),
              'session': sessionJson(),
            });
          },
          ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: Routes.learningRequests,
        );

        expect(find.text('Leo K. wants to learn Python'), findsOneWidget);
        expect(find.text('Pending'), findsWidgets);
        expect(find.textContaining('pandas'), findsOneWidget);

        await tapOn(tester, find.byKey(const Key('request.accept.$requestId')));
        await tester.pumpAndSettle();
        expect(find.text('Accept and book?'), findsOneWidget);
        await tester.tap(find.byKey(const Key('acceptRequest.confirm')));
        await settle(tester);

        expect(
          api.requests.where(
            (r) =>
                r.path == ApiPaths.learningRequestAction(requestId, 'accept'),
          ),
          hasLength(1),
        );
        expect(find.text('Session booked.'), findsOneWidget);
        expect(
          find.text('You’re teaching Python'),
          findsOneWidget,
        ); // session details
      },
    );

    testWidgets('a received request can be declined with a reason', (
      tester,
    ) async {
      final api = bookingApi({
        ApiPaths.receivedRequests: (_) =>
            FakeResponse(200, pageJson([requestJson()])),
        ApiPaths.learningRequestAction(requestId, 'reject'): (_) =>
            FakeResponse(
              200,
              requestJson(status: 'REJECTED', responseMessage: 'Busy'),
            ),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.learningRequests,
      );

      await tapOn(tester, find.byKey(const Key('request.reject.$requestId')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('rejectRequest.reason')),
        'Busy',
      );
      await tester.tap(find.byKey(const Key('rejectRequest.confirm')));
      await settle(tester);

      final reject = api.requests.singleWhere(
        (r) => r.path == ApiPaths.learningRequestAction(requestId, 'reject'),
      );
      expect(reject.data, {'reason': 'Busy'});
      expect(find.text('Request declined.'), findsOneWidget);
    });

    testWidgets(
      'sent requests show the status and can be cancelled after confirmation',
      (tester) async {
        final api = bookingApi({
          ApiPaths.sentRequests: (_) =>
              FakeResponse(200, pageJson([requestJson(iAmRecipient: false)])),
          ApiPaths.learningRequestAction(requestId, 'cancel'): (_) =>
              FakeResponse(
                200,
                requestJson(iAmRecipient: false, status: 'CANCELLED'),
              ),
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: Routes.learningRequestsWith(box: 'sent'),
        );

        expect(find.text('You asked Leo K. to teach Python'), findsOneWidget);
        expect(
          find.byKey(const Key('request.accept.$requestId')),
          findsNothing,
        );

        await tapOn(tester, find.byKey(const Key('request.cancel.$requestId')));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Back'));
        await tester.pumpAndSettle();
        expect(api.requests.where((r) => r.path.endsWith('/cancel')), isEmpty);

        await tapOn(tester, find.byKey(const Key('request.cancel.$requestId')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('cancelRequest.confirm')));
        await settle(tester);
        expect(
          api.requests.where((r) => r.path.endsWith('/cancel')),
          hasLength(1),
        );
        expect(find.text('Request cancelled.'), findsOneWidget);
      },
    );

    testWidgets(
      'status filters send the status to the server; empty and error states',
      (tester) async {
        var offline = false;
        final api = bookingApi({
          ApiPaths.receivedRequests: (r) => offline
              ? const FakeResponse.offline()
              : FakeResponse(
                  200,
                  pageJson(
                    r.query['status'] == 'ACCEPTED' ? [] : [requestJson()],
                  ),
                ),
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: Routes.learningRequests,
        );

        await tapOn(
          tester,
          find.byKey(const Key('requests.received.filter.ACCEPTED')),
        );
        await settle(tester);
        expect(api.requests.last.query['status'], 'ACCEPTED');
        expect(
          find.byKey(const Key('requests.received.empty')),
          findsOneWidget,
        );

        offline = true;
        await tapOn(
          tester,
          find.byKey(const Key('requests.received.filter.REJECTED')),
        );
        await settle(tester);
        expect(find.textContaining("Can't reach SkillSphere"), findsOneWidget);
      },
    );
  });

  group('Request details', () {
    testWidgets(
      'shows only the actions you may take, and links to the session once accepted',
      (tester) async {
        final api = bookingApi({
          ApiPaths.learningRequest(requestId): (_) => FakeResponse(
            200,
            requestJson(status: 'ACCEPTED', sessionId: sessionId),
          ),
          ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: Routes.learningRequest(requestId),
        );

        expect(
          find.text('Leo K. wants to learn Python from you'),
          findsOneWidget,
        );
        expect(find.text('Library, room 2'), findsOneWidget);
        expect(find.text('Europe/London'), findsOneWidget);
        expect(find.byKey(const Key('requestDetail.accept')), findsNothing);
        expect(find.byKey(const Key('requestDetail.reject')), findsNothing);
        expect(find.byKey(const Key('requestDetail.cancel')), findsNothing);

        await tapOn(tester, find.byKey(const Key('requestDetail.viewSession')));
        await settle(tester);
        expect(find.text('Session'), findsOneWidget);
      },
    );

    testWidgets('an expired request explains why it cannot be accepted', (
      tester,
    ) async {
      final api = bookingApi({
        ApiPaths.learningRequest(requestId): (_) =>
            FakeResponse(200, requestJson(isExpired: true)),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.learningRequest(requestId),
      );

      expect(find.byKey(const Key('requestDetail.expired')), findsOneWidget);
      expect(find.text('Time passed'), findsOneWidget);
      expect(find.byKey(const Key('requestDetail.accept')), findsNothing);
      expect(find.byKey(const Key('requestDetail.reject')), findsOneWidget);
    });

    testWidgets("someone else's request shows 'not found'", (tester) async {
      final api = bookingApi({
        ApiPaths.learningRequest(requestId): (_) => FakeResponse(
          404,
          errorJson(
            404,
            'LEARNING_REQUEST_NOT_FOUND',
            'Learning request not found.',
          ),
        ),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.learningRequest(requestId),
      );
      expect(find.byKey(const Key('requestDetail.notFound')), findsOneWidget);
    });
  });
}
