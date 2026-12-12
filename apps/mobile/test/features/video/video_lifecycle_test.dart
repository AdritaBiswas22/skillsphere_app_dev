// Video calls when the app goes to the background, the connection breaks, or
// the student goes elsewhere (Phase 11.5.6). Simulated: LiveKit, the camera
// and the microphone (a fake engine), the backend (a fake server), the app
// lifecycle (a stream the test controls) and the display (a fake that records
// "keep the screen on"). Real phones are needed to see the real behaviour.
import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/app.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/core/utils/clock.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';
import 'package:skillsphere/features/video/data/screen_awake.dart';
import 'package:skillsphere/features/video/data/video_call_engine.dart';

import '../../helpers/booking_fixtures.dart';
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';
import '../../helpers/video_fakes.dart';

/// Records what the app asks the display to do.
class FakeScreenAwake extends ScreenAwake {
  final changes = <bool>[];

  @override
  bool get isOn => changes.isNotEmpty && changes.last;

  @override
  Future<void> keepOn(bool on) async {
    if (on != isOn) changes.add(on);
  }
}

const _join = Key('sessionDetail.joinVideo');
final _open = futureStart.subtract(const Duration(minutes: 10));
const _disputedAnswer = FakeResponse(409, {
  'message': 'A problem was reported for this session.',
  'code': 'SESSION_DISPUTED',
});

void main() {
  late InMemoryTokenStorage storage;
  late StreamController<AppLifecycleState> lifecycle;
  late FakeScreenAwake screen;
  late List<FakeCallEngine> made;
  late FakeCallEngine Function() nextEngine;
  late FakeResponse joinAnswer;
  late FakeHttpAdapter api;

  setUp(() {
    storage = signedInStorage();
    lifecycle = StreamController<AppLifecycleState>.broadcast();
    screen = FakeScreenAwake();
    made = [];
    nextEngine = FakeCallEngine.new;
    joinAnswer = FakeResponse(200, videoAccessJson(now: _open));
  });
  tearDown(() => lifecycle.close());

  FakeCallEngine current() => made.last;
  int joinRequests() =>
      api.requests.where((r) => r.path == ApiPaths.videoJoin(sessionId)).length;

  /// Signed in, on the session screen, then "Join video class" and connected.
  Future<void> inCall(WidgetTester tester) async {
    api = bookingApi({
      ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
      ApiPaths.videoJoin(sessionId): (_) => joinAnswer,
    });
    await pumpApp(
      tester,
      storage: storage,
      adapter: api,
      goTo: Routes.session(sessionId),
      lifecycle: lifecycle.stream,
      overrides: [
        clockProvider.overrideWithValue(() => _open),
        screenAwakeProvider.overrideWithValue(screen),
        videoCallEngineProvider.overrideWithValue(() {
          final engine = nextEngine();
          made.add(engine);
          return engine;
        }),
      ],
    );
    await tapOn(tester, find.byKey(_join));
    await settle(tester);
    expect(find.text('Connected'), findsOneWidget);
  }

  /// Fake time passes (the app's pauses), then real time for the fake server.
  Future<void> wait(WidgetTester tester, Duration duration) async {
    await tester.pump(duration);
    await settle(tester);
  }

  Future<void> send(WidgetTester tester, AppLifecycleState state) async {
    lifecycle.add(state);
    await tester.pumpAndSettle();
  }

  String status(WidgetTester tester) =>
      tester.widget<Text>(find.byKey(const Key('call.status'))).data!;

  group('Background', () {
    testWidgets(
      'the notification shade changes nothing; background stops the camera until the student returns',
      (tester) async {
        await inCall(tester);
        final engine = current();
        expect(engine.cameraRequests, [true]);

        await send(tester, AppLifecycleState.inactive); // Notification shade.
        await send(tester, AppLifecycleState.resumed);
        expect(engine.cameraRequests, [true]);

        // Phone locked or another app opened: hidden, then paused.
        await send(tester, AppLifecycleState.inactive);
        await send(tester, AppLifecycleState.hidden);
        await send(tester, AppLifecycleState.paused);
        expect(engine.cameraRequests, [true, false]);
        expect(engine.micRequests, [true]); // The call goes on.
        expect(engine.leaves, 0);

        await send(tester, AppLifecycleState.hidden);
        await send(tester, AppLifecycleState.inactive);
        await send(tester, AppLifecycleState.resumed);
        expect(engine.cameraRequests, [true, false, true]);
        expect(status(tester), 'Connected');
        expect(made, hasLength(1));
        expect(joinRequests(), 1);
      },
    );

    testWidgets('a camera the student turned off stays off after returning', (
      tester,
    ) async {
      await inCall(tester);
      final engine = current();
      await tester.tap(find.byKey(const Key('call.camera')));
      await tester.pumpAndSettle();
      expect(engine.cameraRequests, [true, false]);

      await send(tester, AppLifecycleState.paused);
      await send(tester, AppLifecycleState.resumed);
      expect(engine.cameraRequests, [true, false]);
    });
  });

  group('Reconnecting', () {
    testWidgets(
      'a short network loss is LiveKit’s job: same room, no new pass',
      (tester) async {
        await inCall(tester);
        final engine = current();
        engine.update(connection: CallConnection.reconnecting);
        await tester.pumpAndSettle();
        expect(status(tester), 'Reconnecting…');

        engine.update(connection: CallConnection.connected);
        await tester.pumpAndSettle();
        expect(status(tester), 'Connected');
        expect(made, hasLength(1));
        expect(joinRequests(), 1);
        expect(engine.leaves, 0);
      },
    );

    testWidgets(
      'when LiveKit gives up, the app gets back in with the same pass',
      (tester) async {
        await inCall(tester);
        final first = current();
        first.end(CallEnd.lost);
        await settle(tester);
        expect(status(tester), 'Reconnecting… (try 1 of 3)');
        expect(first.leaves, 1); // Released before anything new starts.
        expect(made, hasLength(1));

        await wait(tester, const Duration(seconds: 2));
        expect(made, hasLength(2));
        expect(joinRequests(), 1); // The pass was still valid.
        final second = current();
        expect(second.connects.single.otherIdentity, otherUserId);
        expect(second.micRequests, [true]);
        expect(second.cameraRequests, [true]);
        expect(status(tester), 'Connected');
      },
    );

    testWidgets(
      'after the last try: "Connection failed", Try again and a way out',
      (tester) async {
        await inCall(tester);
        nextEngine = () => FakeCallEngine(connectError: Exception('refused'));
        current().end(CallEnd.lost);
        await settle(tester);

        await wait(tester, const Duration(seconds: 2)); // Try 1: same pass.
        expect(joinRequests(), 1);
        expect(status(tester), 'Reconnecting… (try 2 of 3)');
        await wait(tester, const Duration(seconds: 5)); // Try 2: a new pass.
        expect(joinRequests(), 2);
        await wait(tester, const Duration(seconds: 10)); // Try 3: a new pass.
        expect(joinRequests(), 3);
        expect(
          find.text(
            'Connection failed. Check your internet connection and try again.',
          ),
          findsOneWidget,
        );
        expect(made.every((engine) => engine.leaves == 1), isTrue);

        // It doesn't go on by itself.
        await wait(tester, const Duration(minutes: 5));
        expect(joinRequests(), 3);
        expect(made, hasLength(4));

        nextEngine = FakeCallEngine.new;
        await tester.tap(find.byKey(const Key('call.retry')));
        await settle(tester);
        expect(status(tester), 'Connected');
        expect(joinRequests(), 4);
      },
    );

    testWidgets(
      'the backend refusing while getting back in is final (dispute)',
      (tester) async {
        await inCall(tester);
        // The student wasn't in the room when the problem was reported: the
        // backend revoked the pass and gives no new one.
        nextEngine = () => FakeCallEngine(connectError: Exception('401'));
        joinAnswer = _disputedAnswer;
        current().end(CallEnd.lost);
        await settle(tester);
        await wait(tester, const Duration(seconds: 2));
        await wait(tester, const Duration(seconds: 5));

        expect(
          find.textContaining('Only a student who was in the video class'),
          findsOneWidget,
        );
        expect(find.byKey(const Key('call.retry')), findsNothing);
        await wait(tester, const Duration(minutes: 1));
        expect(joinRequests(), 2);
        expect(made, hasLength(2));
      },
    );

    testWidgets('leaving while trying again stops everything', (tester) async {
      await inCall(tester);
      current().end(CallEnd.lost);
      await settle(tester);
      expect(status(tester), 'Reconnecting… (try 1 of 3)');

      await tester.tap(find.byKey(const Key('call.leave')));
      await settle(tester);
      expect(find.text('Join video class'), findsOneWidget);
      await wait(tester, const Duration(minutes: 1));
      expect(made, hasLength(1));
      expect(joinRequests(), 1);
      expect(screen.isOn, isFalse);
    });

    testWidgets('the other student losing the connection and coming back', (
      tester,
    ) async {
      await inCall(tester);
      final engine = current();
      engine.update(otherPresent: true, otherCameraOn: true);
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('fake.otherVideo')), findsOneWidget);

      engine.update(otherPresent: false, otherCameraOn: false);
      await tester.pumpAndSettle();
      expect(
        find.textContaining('left or lost the connection'),
        findsOneWidget,
      );
      expect(status(tester), 'Connected'); // My own connection is fine.

      engine.update(otherPresent: true, otherCameraOn: true);
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('fake.otherVideo')), findsOneWidget);
      expect(find.textContaining('left or lost'), findsNothing);
    });
  });

  group('Screen and resources', () {
    testWidgets('the screen stays on during the call, and only on its screen', (
      tester,
    ) async {
      await inCall(tester);
      expect(screen.changes, [true]);

      unawaited(router(tester).push(Routes.notifications));
      await settle(tester);
      expect(screen.isOn, isFalse);
      router(tester).pop();
      await settle(tester);
      expect(screen.isOn, isTrue);

      current().end(CallEnd.closed);
      await settle(tester);
      expect(find.text('The video class has ended.'), findsOneWidget);
      expect(screen.isOn, isFalse);
    });

    testWidgets('leaving releases everything and lets the screen sleep', (
      tester,
    ) async {
      await inCall(tester);
      await tester.tap(find.byKey(const Key('call.leave')));
      await settle(tester);
      expect(current().leaves, 1);
      expect(screen.changes, [true, false]);
      expect(api.requests.where((r) => r.method == 'PATCH'), isEmpty);
    });

    testWidgets('going elsewhere without leaving ends the call too', (
      tester,
    ) async {
      await inCall(tester);
      router(tester).go(Routes.home);
      await settle(tester);
      await settle(tester); // The release starts only after the screen is gone.
      expect(current().leaves, 1);
      expect(screen.isOn, isFalse);
      // Back on the session: nothing is still running.
      router(tester).go(Routes.session(sessionId));
      await settle(tester);
      expect(find.text('Join video class'), findsOneWidget);
    });

    testWidgets('signing out during a call ends it', (tester) async {
      await inCall(tester);
      final container = ProviderScope.containerOf(
        tester.element(find.byType(SkillSphereApp)),
      );
      await tester.runAsync(
        () => container.read(authControllerProvider.notifier).logout(),
      );
      await settle(tester);
      expect(current().leaves, 1);
      expect(screen.isOn, isFalse);
      expect(find.byKey(const Key('call.leave')), findsNothing);
    });

    testWidgets('double taps and repeated events never start anything twice', (
      tester,
    ) async {
      await inCall(tester);
      final engine = current()..mediaGate = Completer();
      await tester.tap(find.byKey(const Key('call.camera')));
      await tester.pump();
      await tester.tap(find.byKey(const Key('call.camera')));
      await tester.pump();
      engine.mediaGate!.complete();
      engine.mediaGate = null;
      await tester.pumpAndSettle();
      expect(engine.cameraRequests, [true, false]);

      await tester.tap(find.byKey(const Key('call.camera')));
      await tester.pumpAndSettle();
      await send(tester, AppLifecycleState.hidden);
      await send(tester, AppLifecycleState.paused);
      await send(tester, AppLifecycleState.paused);
      expect(engine.cameraRequests, [true, false, true, false]);
      expect(engine.connects, hasLength(1));
      expect(made, hasLength(1));
    });

    testWidgets('loudspeaker and earpiece', (tester) async {
      await inCall(tester);
      expect(find.byTooltip('Use the earpiece'), findsOneWidget);
      await tester.tap(find.byKey(const Key('call.speaker')));
      await tester.pumpAndSettle();
      expect(current().speakerRequests, [false]);
      expect(find.byTooltip('Use the loudspeaker'), findsOneWidget);
    });
  });
}
