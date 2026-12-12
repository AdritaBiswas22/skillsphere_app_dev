// Video classes in the app (Phase 11.5.5). Everything here runs with fakes:
// a fake backend, and a fake call engine instead of LiveKit, the camera and
// the microphone. A real call has to be tried on real phones.
import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/core/utils/clock.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';
import 'package:skillsphere/features/sessions/data/session_models.dart';
import 'package:skillsphere/features/sessions/presentation/session_details_screen.dart';
import 'package:skillsphere/features/video/application/video_call_controller.dart';
import 'package:skillsphere/features/video/data/video_access.dart';
import 'package:skillsphere/features/video/data/video_call_engine.dart';
import 'package:skillsphere/features/video/domain/video_window.dart';

import '../../helpers/booking_fixtures.dart';
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';
import '../../helpers/test_container.dart';
import '../../helpers/video_fakes.dart';

const _join = Key('sessionDetail.joinVideo');
final _start = futureStart;
final _end = futureStart.add(const Duration(hours: 1));

/// 10 minutes before the start: the video class is open.
final _open = _start.subtract(const Duration(minutes: 10));

Map<String, dynamic> _disputed() => {
  ...sessionJson(hasEnded: false),
  'hasStarted': true,
  'canCancel': false,
  'dispute': {'reportedByMe': false, 'reason': null},
};

void main() {
  late InMemoryTokenStorage storage;
  late FakeCallEngine engine;
  late int engines;

  setUp(() {
    storage = signedInStorage();
    engine = FakeCallEngine();
    engines = 0;
  });

  /// The session screen at [now], with a fake backend and the fake engine.
  Future<FakeHttpAdapter> openSession(
    WidgetTester tester, {
    DateTime? now,
    Map<String, dynamic>? session,
    FutureOr<FakeResponse> Function(RecordedRequest r)? join,
    String goTo = '',
  }) async {
    final api = bookingApi({
      ApiPaths.session(sessionId): (_) =>
          FakeResponse(200, session ?? sessionJson()),
      ApiPaths.videoJoin(sessionId):
          join ?? (_) => FakeResponse(200, videoAccessJson()),
    });
    await pumpApp(
      tester,
      storage: storage,
      adapter: api,
      goTo: goTo.isEmpty ? Routes.session(sessionId) : goTo,
      overrides: [
        clockProvider.overrideWithValue(() => now ?? _open),
        videoCallEngineProvider.overrideWithValue(() {
          engines++;
          return engine;
        }),
      ],
    );
    return api;
  }

  Future<void> joinCall(WidgetTester tester) async {
    await tapOn(tester, find.byKey(_join));
    await settle(tester);
  }

  int joinRequests(FakeHttpAdapter api) => api.requests
      .where(
        (r) => r.method == 'POST' && r.path == ApiPaths.videoJoin(sessionId),
      )
      .length;

  String? snackText(WidgetTester tester) {
    final bar = find.byKey(const Key('joinVideo.refused'));
    if (bar.evaluate().isEmpty) return null;
    return tester
        .widget<Text>(find.descendant(of: bar, matching: find.byType(Text)))
        .data;
  }

  group('Join button', () {
    testWidgets(
      'shows from 15 minutes before the start to 15 minutes after the end',
      (tester) async {
        for (final (now, shown) in [
          (_start.subtract(const Duration(minutes: 16)), false),
          (_start.subtract(videoClassMargin), true),
          (_end.add(const Duration(minutes: 14)), true),
          (_end.add(videoClassMargin), false),
        ]) {
          await openSession(tester, now: now);
          expect(
            find.byKey(_join),
            shown ? findsOneWidget : findsNothing,
            reason: '$now',
          );
          await tester.pumpWidget(const SizedBox());
        }
      },
    );

    testWidgets('is never shown for cancelled or completed sessions', (
      tester,
    ) async {
      for (final session in [
        sessionJson(status: 'CANCELLED', cancelledBy: otherUserId),
        sessionJson(status: 'COMPLETED', completedBy: myUserId, hasEnded: true),
      ]) {
        await openSession(tester, session: session);
        expect(find.text('You’re teaching Python'), findsOneWidget);
        expect(find.byKey(_join), findsNothing);
        await tester.pumpWidget(const SizedBox());
      }
    });

    testWidgets('stays for a disputed session: the backend decides', (
      tester,
    ) async {
      var present = false;
      final api = await openSession(
        tester,
        session: _disputed(),
        join: (_) => present
            ? FakeResponse(200, videoAccessJson())
            : const FakeResponse(409, {
                'message': 'A problem was reported for this session.',
                'code': 'SESSION_DISPUTED',
              }),
      );
      expect(find.byKey(const Key('sessionDetail.nextStep')), findsOneWidget);
      final loads = api.count(ApiPaths.session(sessionId));

      await joinCall(tester);
      expect(
        snackText(tester),
        contains('Only a student who was in the video class'),
      );
      expect(api.count(ApiPaths.session(sessionId)), greaterThan(loads));
      expect(engines, 0);

      // A student who was in the room gets a new entry pass.
      present = true;
      ScaffoldMessenger.of(tester.element(find.byType(SessionDetailsScreen)))
          .clearSnackBars();
      await joinCall(tester);
      expect(find.byKey(const Key('call.status')), findsOneWidget);
      expect(joinRequests(api), 2);
    });

    testWidgets('every refusal has a clear message, never the server text', (
      tester,
    ) async {
      var answer = const FakeResponse(500);
      await openSession(tester, join: (_) => answer);
      const serverText = 'Internal detail 42 for developers';
      final cases = {
        (409, 'VIDEO_NOT_OPEN'):
            'The video class opens 15 minutes before the session starts.',
        (409, 'SESSION_NOT_SCHEDULED'): 'This session was cancelled or is already completed, so its video class is closed.',
        (409, 'SESSION_DISPUTED'): 'A problem was reported for this session. Only a student who was in the video class at that moment can return to it.',
        (404, 'SESSION_NOT_FOUND'):
            'This session doesn’t exist or isn’t yours.',
        (503, 'VIDEO_UNAVAILABLE'):
            'Video classes aren’t available right now. Please try again later.',
        (409, 'VIDEO_CLOSED'): 'This video class has closed. It closes 15 minutes after the session ends.',
        (500, 'SOMETHING_NEW'):
            'The video class couldn’t be opened. Please try again.',
      };
      for (final MapEntry(key: (status, code), value: text) in cases.entries) {
        answer = FakeResponse(status, {'message': serverText, 'code': code});
        await joinCall(tester);
        expect(snackText(tester), text, reason: code);
        expect(find.textContaining('Internal detail'), findsNothing);
        ScaffoldMessenger.of(tester.element(find.byType(SessionDetailsScreen)))
            .clearSnackBars();
        await tester.pumpAndSettle();
      }

      answer = const FakeResponse.offline();
      await joinCall(tester);
      expect(snackText(tester), contains("Can't reach SkillSphere"));
      expect(engines, 0);
    });

    testWidgets('repeated taps send one request', (tester) async {
      final gate = Completer<void>();
      final api = await openSession(
        tester,
        join: (_) async {
          await gate.future;
          return FakeResponse(200, videoAccessJson());
        },
      );
      // The fake request needs frames and a moment of real time to arrive.
      // (pumpAndSettle would wait forever for the spinner.)
      Future<void> arrive() async {
        for (var i = 0; i < 5; i++) {
          await tester.pump(const Duration(milliseconds: 50));
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 20)),
          );
        }
      }

      await tapOn(tester, find.byKey(_join));
      await arrive();
      await tester.pump();
      expect(find.text('Opening video class…'), findsOneWidget);
      await tester.tap(find.byKey(_join), warnIfMissed: false);
      await tester.tap(find.byKey(_join), warnIfMissed: false);
      await arrive();
      await tester.pump();
      expect(joinRequests(api), 1);

      gate.complete();
      await settle(tester);
      expect(find.byKey(const Key('call.status')), findsOneWidget);
      expect(joinRequests(api), 1);
      expect(engine.connects, hasLength(1));
    });
  });

  group('Call screen', () {
    testWidgets(
      'connects with the backend’s pass, then asks for microphone and camera',
      (tester) async {
        engine.connectGate = Completer();
        await openSession(tester);
        await joinCall(tester);

        expect(find.text('Connecting…'), findsOneWidget);
        expect(find.text('Waiting for Leo K. to join…'), findsOneWidget);
        final (:access, :otherIdentity) = engine.connects.single;
        expect(access.url, 'wss://fake-video.example');
        expect(access.token, 'fake-video-pass-123');
        expect(otherIdentity, otherUserId);
        expect(engine.micRequests, isEmpty); // Not before connecting.

        engine.connectGate!.complete();
        await settle(tester);
        expect(find.text('Connected'), findsOneWidget);
        expect(engine.micRequests, [true]);
        expect(engine.cameraRequests, [true]);
        expect(find.byKey(const Key('fake.myVideo')), findsOneWidget);
        // The entry pass is never shown.
        expect(find.textContaining('fake-video-pass'), findsNothing);
      },
    );

    testWidgets(
      'the other student joining, turning the camera off and leaving',
      (tester) async {
        await openSession(tester);
        await joinCall(tester);
        expect(find.text('Waiting for Leo K. to join…'), findsOneWidget);

        engine.update(
          otherPresent: true,
          otherCameraOn: true,
          otherMicOn: true,
        );
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('fake.otherVideo')), findsOneWidget);
        expect(find.byKey(const Key('call.otherMuted')), findsNothing);

        engine.update(otherCameraOn: false, otherMicOn: false);
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('fake.otherVideo')), findsNothing);
        expect(find.text('Leo K.’s camera is off'), findsOneWidget);
        expect(find.byKey(const Key('call.otherMuted')), findsOneWidget);

        engine.update(otherPresent: false);
        await tester.pumpAndSettle();
        expect(
          find.text(
            'Leo K. left or lost the connection. Waiting for them to come back…',
          ),
          findsOneWidget,
        );

        engine.update(connection: CallConnection.reconnecting);
        await tester.pumpAndSettle();
        expect(find.text('Reconnecting…'), findsOneWidget);
      },
    );

    testWidgets('microphone, camera and camera switching', (tester) async {
      await openSession(tester);
      await joinCall(tester);

      await tester.tap(find.byKey(const Key('call.mic')));
      await tester.pumpAndSettle();
      expect(engine.micRequests, [true, false]);
      expect(find.byTooltip('Unmute microphone'), findsOneWidget);

      await tester.tap(find.byKey(const Key('call.switchCamera')));
      await tester.pumpAndSettle();
      expect(engine.cameraSwitches, 1);

      await tester.tap(find.byKey(const Key('call.camera')));
      await tester.pumpAndSettle();
      expect(engine.cameraRequests, [true, false]);
      expect(find.byKey(const Key('call.myVideoOff')), findsOneWidget);
      // No camera, nothing to switch.
      final switcher = tester.widget<IconButton>(
        find.byKey(const Key('call.switchCamera')),
      );
      expect(switcher.onPressed, isNull);

      await tester.tap(find.byKey(const Key('call.mic')));
      await tester.tap(find.byKey(const Key('call.camera')));
      await tester.pumpAndSettle();
      expect(engine.micRequests.last, isTrue);
      expect(engine.cameraRequests.last, isTrue);
    });

    testWidgets(
      'leaving disconnects and releases everything; the session stays',
      (tester) async {
        final api = await openSession(tester);
        await joinCall(tester);
        await tester.tap(find.byKey(const Key('call.leave')));
        await settle(tester);

        expect(engine.leaves, 1);
        expect(find.text('You’re teaching Python'), findsOneWidget);
        expect(find.text('Join video class'), findsOneWidget);
        expect(api.requests.where((r) => r.method == 'PATCH'), isEmpty);

        // The phone's back button leaves too.
        engine = FakeCallEngine();
        await joinCall(tester);
        await tester.binding.handlePopRoute();
        await settle(tester);
        expect(engine.leaves, 1);
        expect(find.text('Join video class'), findsOneWidget);
        expect(api.requests.where((r) => r.method == 'PATCH'), isEmpty);
      },
    );

    testWidgets(
      'a refused camera and microphone are explained; the call goes on',
      (tester) async {
        engine
          ..micProblem = MediaProblem.denied
          ..cameraProblem = MediaProblem.denied;
        await openSession(tester);
        await joinCall(tester);

        expect(find.text('Connected'), findsOneWidget);
        final notice = find.byKey(const Key('call.permission'));
        expect(
          tester.widget<Text>(notice).data,
          allOf(contains('camera and microphone'), contains('Settings')),
        );
        expect(engine.leaves, 0);
        // Asked once each, when joining; not again by itself.
        await tester.pumpAndSettle();
        expect(engine.micRequests, [true]);
        expect(engine.cameraRequests, [true]);

        // Allowed in the settings meanwhile.
        engine
          ..micProblem = null
          ..cameraProblem = null;
        await tester.tap(find.byKey(const Key('call.retryMedia')));
        await tester.pumpAndSettle();
        expect(notice, findsNothing);
        expect(engine.micRequests, [true, true]);
      },
    );

    testWidgets('a camera used by another app gets its own message', (
      tester,
    ) async {
      engine.cameraProblem = MediaProblem.unavailable;
      await openSession(tester);
      await joinCall(tester);
      expect(
        tester.widget<Text>(find.byKey(const Key('call.permission'))).data,
        'Your camera couldn’t be started. It may be used by another app.',
      );
    });

    testWidgets(
      'a room closed by the backend says why and lets go of LiveKit',
      (tester) async {
        await openSession(tester);
        await joinCall(tester);
        engine.end(CallEnd.closed);
        await settle(tester);

        expect(find.text('The video class has ended.'), findsOneWidget);
        expect(engine.leaves, 1);
        await tester.tap(find.byKey(const Key('call.back')));
        await settle(tester);
        expect(find.text('You’re teaching Python'), findsOneWidget);
      },
    );

    testWidgets('a failed connection is explained without details', (
      tester,
    ) async {
      engine.connectError = Exception('wss://x?access_token=secret failed');
      await openSession(tester);
      await joinCall(tester);
      await settle(tester);
      // It tries again by itself (see video_lifecycle_test.dart for the rest).
      expect(find.text('Reconnecting… (try 1 of 3)'), findsOneWidget);
      expect(find.textContaining('secret'), findsNothing);
      expect(engine.leaves, 1);
      await tester.tap(find.byKey(const Key('call.leave')));
      await settle(tester);
      expect(find.text('Join video class'), findsOneWidget);
    });

    testWidgets('opening the call screen directly never joins', (tester) async {
      final api = await openSession(tester, goTo: Routes.videoCall(sessionId));
      expect(find.byKey(const Key('call.notInCall')), findsOneWidget);
      expect(joinRequests(api), 0);
      expect(engines, 0);
    });
  });

  group('Rules without screens', () {
    final session = LearningSession.fromJson(sessionJson());

    test('the window is exact, and only scheduled sessions have one', () {
      expect(
        isVideoClassOpen(session, _start.subtract(videoClassMargin)),
        isTrue,
      );
      expect(
        isVideoClassOpen(
          session,
          _start
              .subtract(videoClassMargin)
              .subtract(const Duration(milliseconds: 1)),
        ),
        isFalse,
      );
      expect(isVideoClassOpen(session, _end.add(videoClassMargin)), isFalse);
      final cancelled = LearningSession.fromJson(
        sessionJson(status: 'CANCELLED', cancelledBy: myUserId),
      );
      expect(isVideoClassOpen(cancelled, _open), isFalse);
      expect(nextVideoWindowChange(cancelled, _open), isNull);
      expect(nextVideoWindowChange(session, _open), _end.add(videoClassMargin));
    });

    test('the entry pass is never part of a printed value', () {
      final access = VideoAccess.fromJson(videoAccessJson());
      expect(access.token, 'fake-video-pass-123');
      expect(access.toString(), isNot(contains('fake-video-pass')));
    });

    test('unknown refusals never repeat the server text', () {
      const error = ApiException(
        type: ApiErrorType.validation,
        message: 'sessionId must be a UUID',
        code: 'INVALID_ID',
        statusCode: 400,
      );
      expect(videoJoinErrorText(error), isNot(contains('UUID')));
    });
  });

  test('signing out ends the call', () async {
    final container = ProviderContainer(
      overrides: [
        ...fakeOverrides(
          storage: storage,
          adapter: bookingApi({
            ApiPaths.videoJoin(sessionId): (_) =>
                FakeResponse(200, videoAccessJson()),
          }),
        ),
        videoCallEngineProvider.overrideWithValue(() => engine),
      ],
    );
    addTearDown(container.dispose);
    // Like the call screen, which watches the call while it runs.
    container.listen(videoCallProvider, (_, _) {});
    expect(await settledAuthState(container), isA<Authenticated>());
    final refusal = await container
        .read(videoCallProvider.notifier)
        .join(LearningSession.fromJson(sessionJson()));
    expect(refusal, isNull);
    await pumpEventQueue();
    expect(container.read(videoCallProvider).phase, CallPhase.inCall);

    await container.read(authControllerProvider.notifier).logout();
    await pumpEventQueue();
    expect(engine.leaves, 1);
    expect(container.read(videoCallProvider).phase, CallPhase.idle);
  });
}
