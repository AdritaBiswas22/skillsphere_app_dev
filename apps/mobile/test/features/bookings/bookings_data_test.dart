import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show ProviderListenable;
import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/core/utils/date_time_format.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';
import 'package:skillsphere/features/learning_requests/application/booking_providers.dart';
import 'package:skillsphere/features/learning_requests/data/bookings_repository.dart';
import 'package:skillsphere/features/learning_requests/data/learning_request_models.dart';
import 'package:skillsphere/features/sessions/data/session_models.dart';
import 'package:skillsphere/features/sessions/presentation/widgets/booking_widgets.dart';

import '../../helpers/booking_fixtures.dart';
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/test_container.dart';

void main() {
  Future<ProviderContainer> signedIn(FakeHttpAdapter api) async {
    final container = ProviderContainer(
      overrides: fakeOverrides(storage: signedInStorage(), adapter: api),
    );
    addTearDown(container.dispose);
    expect(await settledAuthState(container), isA<Authenticated>());
    return container;
  }

  void keepAlive(ProviderContainer c, ProviderListenable<Object?> p) =>
      c.listen(p, (_, _) {}, fireImmediately: true);

  Future<void> until(bool Function() condition) async {
    for (var i = 0; i < 300; i++) {
      if (condition()) return;
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    fail('condition never became true');
  }

  group('models', () {
    test('a request knows the other student and the allowed actions', () {
      final received = LearningRequest.fromJson(requestJson());
      expect(received.iAmRecipient, isTrue);
      expect(received.other.displayName, 'Leo K.');
      expect(received.status, LearningRequestStatus.pending);
      expect(received.proposedStartsAt, futureStart);
      expect(
        [received.canAccept, received.canReject, received.canCancel],
        [true, true, false],
      );

      final sent = LearningRequest.fromJson(requestJson(iAmRecipient: false));
      expect(sent.other.displayName, 'Leo K.');
      expect(
        [sent.canAccept, sent.canReject, sent.canCancel],
        [false, false, true],
      );
    });

    test('a session exposes role, proposal and completion state', () {
      final s = LearningSession.fromJson(
        sessionJson(proposal: proposalJson(byMe: false)),
      );
      expect(s.iAmTeacher, isTrue);
      expect(s.other.displayName, 'Leo K.');
      expect(s.proposal!.durationMinutes, 90);
      expect(s.proposal!.proposedByMe, isFalse);
      expect(s.canRespondToProposal, isTrue);
      expect(
        LearningSession.fromJson(sessionJson(hasEnded: true)).needsCompletion,
        isTrue,
      );
      expect(
        LearningSession.fromJson(
          sessionJson(status: 'CANCELLED', cancelledBy: otherUserId),
        ).cancellationReason,
        'Exam that day',
      );
    });

    test('unknown statuses are rejected as unexpected data', () {
      expect(() => SessionStatus.fromApi('LOST'), throwsFormatException);
      expect(
        () => LearningRequestStatus.fromApi('MAYBE'),
        throwsFormatException,
      );
    });

    test(
      'a chosen local time is sent as a whole-minute UTC instant with the zone',
      () {
        final local = DateTime(2030, 3, 4, 18, 30);
        final json = SessionTimeChoice(
          start: local,
          durationMinutes: 45,
          timezone: 'Asia/Dhaka',
        ).toJson();
        expect(json['startsAt'], local.toUtc().toIso8601String());
        expect((json['startsAt']! as String).endsWith('Z'), isTrue);
        expect(json['durationMinutes'], 45);
        expect(json['timezone'], 'Asia/Dhaka');
      },
    );
  });

  group('scheduling rules', () {
    final now = DateTime(2030, 3, 1, 12);

    test('the start must be in the future and within a year', () {
      expect(
        validateSessionStart(now.subtract(const Duration(minutes: 5)), now),
        'Choose a time in the future.',
      );
      expect(validateSessionStart(now, now), 'Choose a time in the future.');
      expect(
        validateSessionStart(now.add(const Duration(days: 400)), now),
        isNotNull,
      );
      expect(
        validateSessionStart(now.add(const Duration(hours: 2)), now),
        isNull,
      );
    });

    test(
      'durations are 15 to 240 minutes in 15-minute steps and read naturally',
      () {
        expect(sessionDurations.first, 15);
        expect(sessionDurations.last, 240);
        expect(sessionDurations, hasLength(16));
        expect(BookingFormat.duration(45), '45 min');
        expect(BookingFormat.duration(60), '1 h');
        expect(BookingFormat.duration(150), '2 h 30 min');
      },
    );
  });

  group('BookingsRepository', () {
    test(
      'sends a request with the chosen skill, time and trimmed optional text',
      () async {
        final api = bookingApi({
          ApiPaths.learningRequests: (_) =>
              FakeResponse(201, requestJson(iAmRecipient: false)),
        });
        final container = await signedIn(api);
        await container
            .read(bookingsRepositoryProvider)
            .sendRequest(
              recipientId: otherUserId,
              skillId: skillPython,
              time: SessionTimeChoice(
                start: futureStart.toLocal(),
                durationMinutes: 60,
                timezone: 'Europe/London',
              ),
              location: '   ',
              message: '  Hello!  ',
            );
        final post = api.requests.singleWhere(
          (r) => r.path == ApiPaths.learningRequests,
        );
        expect(post.method, 'POST');
        expect(post.authorization, 'Bearer $accessToken1');
        expect(post.data, {
          'recipientId': otherUserId,
          'skillId': skillPython,
          'startsAt': futureStart.toIso8601String(),
          'durationMinutes': 60,
          'timezone': 'Europe/London',
          'message': 'Hello!',
        });
      },
    );

    test(
      'lists, filters and acts on requests and sessions at the right paths',
      () async {
        final api = bookingApi({
          ApiPaths.learningRequestAction(requestId, 'accept'): (_) =>
              FakeResponse(200, {
                'request': requestJson(
                  status: 'ACCEPTED',
                  sessionId: sessionId,
                ),
                'session': sessionJson(),
              }),
          ApiPaths.sessionAction(sessionId, 'cancel'): (_) => FakeResponse(
            200,
            sessionJson(status: 'CANCELLED', cancelledBy: myUserId),
          ),
          ApiPaths.sessionAction(sessionId, 'reschedule'): (_) => FakeResponse(
            200,
            sessionJson(proposal: proposalJson(byMe: true)),
          ),
        });
        final container = await signedIn(api);
        final repo = container.read(bookingsRepositoryProvider);

        await repo.listRequests(
          RequestBox.sent,
          status: LearningRequestStatus.pending,
          page: 2,
        );
        expect(api.requests.last.path, ApiPaths.sentRequests);
        expect(api.requests.last.query, {
          'status': 'PENDING',
          'page': 2,
          'pageSize': 20,
        });

        final session = await repo.acceptRequest(requestId);
        expect(session.id, sessionId);
        expect(api.requests.last.method, 'PATCH');

        await repo.cancelSession(sessionId, reason: ' sick ');
        expect(api.requests.last.data, {'reason': 'sick'});

        final moved = await repo.proposeReschedule(
          sessionId,
          SessionTimeChoice(
            start: futureStart.toLocal(),
            durationMinutes: 30,
            timezone: 'UTC',
          ),
        );
        expect(moved.proposal!.proposedByMe, isTrue);
        expect(api.requests.last.data, {
          'startsAt': futureStart.toIso8601String(),
          'durationMinutes': 30,
          'timezone': 'UTC',
        });

        await repo.listSessions(SessionView.completed);
        expect(api.requests.last.query, {
          'view': 'completed',
          'page': 1,
          'pageSize': 20,
        });
      },
    );

    test('server conflicts arrive as ApiException with the code', () async {
      final api = bookingApi({
        ApiPaths.learningRequestAction(requestId, 'accept'): (_) =>
            FakeResponse(
              409,
              errorJson(
                409,
                'SESSION_CONFLICT',
                'This time now overlaps another scheduled session for you or the requester.',
              ),
            ),
      });
      final container = await signedIn(api);
      await expectLater(
        container.read(bookingsRepositoryProvider).acceptRequest(requestId),
        throwsA(
          isA<ApiException>().having((e) => e.code, 'code', 'SESSION_CONFLICT'),
        ),
      );
    });
  });

  group('providers and actions', () {
    test('an action refreshes lists, details and the home summary', () async {
      var accepted = false;
      final api = bookingApi({
        ApiPaths.receivedRequests: (_) => FakeResponse(
          200,
          pageJson([
            requestJson(status: accepted ? 'ACCEPTED' : 'PENDING'),
          ], total: accepted ? 0 : 1),
        ),
        ApiPaths.learningRequestAction(requestId, 'accept'): (_) {
          accepted = true;
          return FakeResponse(200, {
            'request': requestJson(status: 'ACCEPTED', sessionId: sessionId),
            'session': sessionJson(),
          });
        },
      });
      final container = await signedIn(api);
      final list = requestListProvider((
        box: RequestBox.received,
        status: null,
      ));
      keepAlive(container, list);
      keepAlive(container, pendingReceivedCountProvider);
      await until(() => !container.read(list).loading);
      expect(await container.read(pendingReceivedCountProvider.future), 1);

      await container.read(bookingActionsProvider).acceptRequest(requestId);

      await until(
        () =>
            container.read(list).items.firstOrNull?.status ==
            LearningRequestStatus.accepted,
      );
      expect(await container.read(pendingReceivedCountProvider.future), 0);
    });

    test('a conflict also refreshes (the data changed elsewhere)', () async {
      final api = bookingApi({
        ApiPaths.learningRequestAction(requestId, 'accept'): (_) =>
            FakeResponse(
              409,
              errorJson(
                409,
                'REQUEST_NOT_PENDING',
                'This request is already cancelled.',
              ),
            ),
      });
      final container = await signedIn(api);
      keepAlive(container, pendingReceivedCountProvider);
      await container.read(pendingReceivedCountProvider.future);
      final before = api.count(ApiPaths.receivedRequests);

      await expectLater(
        container.read(bookingActionsProvider).acceptRequest(requestId),
        throwsA(isA<ApiException>()),
      );
      await until(() => api.count(ApiPaths.receivedRequests) > before);
    });

    test('the next session prefers one that has not ended', () async {
      final api = bookingApi({
        ApiPaths.sessions: (_) => FakeResponse(
          200,
          pageJson([
            sessionJson(id: 'ended', hasEnded: true),
            sessionJson(id: 'soon'),
          ]),
        ),
      });
      final container = await signedIn(api);
      expect((await container.read(nextSessionProvider.future))!.id, 'soon');
    });

    test('nothing is loaded while signed out', () async {
      final api = bookingApi();
      final container = ProviderContainer(
        overrides: fakeOverrides(storage: InMemoryTokenStorage(), adapter: api),
      );
      addTearDown(container.dispose);
      await settledAuthState(container);
      await expectLater(
        container.read(nextSessionProvider.future),
        throwsA(isA<ApiException>()),
      );
      expect(api.count(ApiPaths.sessions), 0);
    });
  });
}
