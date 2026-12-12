// Where a video class's sound goes: loudspeaker, earpiece, wired and
// Bluetooth headsets (Phase 11.5.6). Simulated: the phone's audio routes (a
// fake that the test changes like a phone would), LiveKit (a fake engine) and
// the backend. The Dart side of the native protocol is checked with a mocked
// platform channel. Real headsets on a real phone are not part of these tests.
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/core/utils/clock.dart';
import 'package:skillsphere/features/video/data/audio_routes.dart';
import 'package:skillsphere/features/video/data/screen_awake.dart';
import 'package:skillsphere/features/video/data/video_call_engine.dart';

import '../../helpers/booking_fixtures.dart';
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';
import '../../helpers/video_fakes.dart';

final _open = futureStart.subtract(const Duration(minutes: 10));
const _bluetooth = AudioRouteState(
  route: AudioRoute.bluetooth,
  headset: AudioRoute.bluetooth,
);
const _speakerOnly = AudioRouteState(route: AudioRoute.speaker);

void main() {
  late FakeAudioRoutes routes;
  late List<FakeCallEngine> made;

  setUp(() {
    routes = FakeAudioRoutes(_speakerOnly);
    made = [];
  });

  /// Like the phone: the loudspeaker when asked (also when forced), otherwise
  /// a connected headset first, then the earpiece.
  void phoneRoutes(bool on, bool force) {
    final headset = routes.state.headset;
    final route = force || (on && headset == null)
        ? AudioRoute.speaker
        : headset ?? AudioRoute.earpiece;
    routes.set(AudioRouteState(route: route, headset: headset));
  }

  Future<void> openSession(WidgetTester tester) async {
    await pumpApp(
      tester,
      storage: signedInStorage(),
      adapter: bookingApi({
        ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
        ApiPaths.videoJoin(sessionId): (_) =>
            FakeResponse(200, videoAccessJson(now: _open)),
      }),
      goTo: Routes.session(sessionId),
      overrides: [
        clockProvider.overrideWithValue(() => _open),
        screenAwakeProvider.overrideWithValue(ScreenAwake()),
        audioRoutesProvider.overrideWithValue(routes),
        videoCallEngineProvider.overrideWithValue(() {
          final engine = FakeCallEngine()..onSpeaker = phoneRoutes;
          made.add(engine);
          return engine;
        }),
      ],
    );
  }

  Future<void> join(WidgetTester tester) async {
    await tapOn(tester, find.byKey(const Key('sessionDetail.joinVideo')));
    await settle(tester);
    expect(find.text('Connected'), findsOneWidget);
  }

  String? routeLabel(WidgetTester tester) {
    final label = find.byKey(const Key('call.audioRoute'));
    return label.evaluate().isEmpty ? null : tester.widget<Text>(label).data;
  }

  Future<void> tapSound(WidgetTester tester) async {
    await tester.tap(find.byKey(const Key('call.speaker')));
    await tester.pumpAndSettle();
  }

  testWidgets('nothing about audio happens before joining a video class', (
    tester,
  ) async {
    await openSession(tester);
    expect(find.text('You’re teaching Python'), findsOneWidget);
    expect(routes.watchCalls, isEmpty);
    expect(routes.listeners, 0);

    await join(tester);
    expect(routes.watchCalls, [true]);
  });

  testWidgets(
    'a Bluetooth headset is shown and can be switched with the loudspeaker',
    (tester) async {
      routes.state = _bluetooth;
      await openSession(tester);
      await join(tester);
      expect(routeLabel(tester), '· Bluetooth');
      expect(find.byTooltip('Use the loudspeaker'), findsOneWidget);

      await tapSound(tester);
      expect(made.single.speakerForceRequests, [true]);
      expect(routeLabel(tester), '· Loudspeaker');
      expect(find.byTooltip('Use the Bluetooth headset'), findsOneWidget);

      await tapSound(tester);
      expect(made.single.speakerForceRequests, [true, false]);
      expect(routeLabel(tester), '· Bluetooth');
    },
  );

  testWidgets('a headset removed during the call: the loudspeaker takes over', (
    tester,
  ) async {
    routes.state = _bluetooth;
    await openSession(tester);
    await join(tester);

    routes.set(_speakerOnly); // The phone fell back to the loudspeaker.
    await tester.pumpAndSettle();
    expect(routeLabel(tester), '· Loudspeaker');
    // Without a headset the button is loudspeaker / earpiece again.
    expect(find.byTooltip('Use the earpiece'), findsOneWidget);
    await tapSound(tester);
    expect(made.single.speakerRequests, [false]);
    expect(routeLabel(tester), '· Earpiece');
    expect(made.single.micRequests, [true]); // The microphone is untouched.
  });

  testWidgets('a headset connected during the call is used and shown', (
    tester,
  ) async {
    await openSession(tester);
    await join(tester);
    expect(routeLabel(tester), '· Loudspeaker');

    routes.set(
      const AudioRouteState(route: AudioRoute.wired, headset: AudioRoute.wired),
    );
    await tester.pumpAndSettle();
    expect(routeLabel(tester), '· Headset');
    expect(find.byTooltip('Use the loudspeaker'), findsOneWidget);
  });

  testWidgets('loudspeaker and earpiece still work without a headset', (
    tester,
  ) async {
    await openSession(tester);
    await join(tester);
    await tapSound(tester);
    expect(routeLabel(tester), '· Earpiece');
    expect(find.byTooltip('Use the loudspeaker'), findsOneWidget);
    await tapSound(tester);
    expect(made.single.speakerRequests, [false, true]);
    expect(made.single.speakerForceRequests, [false, false]);
    expect(routeLabel(tester), '· Loudspeaker');

    // Mute still works next to it.
    await tester.tap(find.byKey(const Key('call.mic')));
    await tester.pumpAndSettle();
    expect(made.single.micRequests, [true, false]);
  });

  testWidgets('one set of audio listeners per call, none after leaving', (
    tester,
  ) async {
    await openSession(tester);
    await join(tester);
    expect(routes.listeners, 1);

    // LiveKit gives up and the app gets back in: still one set.
    made.last.end(CallEnd.lost);
    await settle(tester);
    expect(routes.listeners, 0);
    await tester.pump(const Duration(seconds: 2));
    await settle(tester);
    expect(find.text('Connected'), findsOneWidget);
    expect(routes.listeners, 1);
    expect(routes.watchCalls, [true, false, true]);

    await tester.tap(find.byKey(const Key('call.leave')));
    await settle(tester);
    expect(routes.listeners, 0);
    expect(routes.watchCalls, [true, false, true, false]);
  });

  test('the app declares no Bluetooth permission', () {
    // LiveKit's routing needs none on Android 12+ (and on Android 11 and
    // older it uses the install-time BLUETOOTH permission that LiveKit itself
    // declares). Nothing asks the student for "Nearby devices".
    final manifest = File('android/app/src/main/AndroidManifest.xml')
        .readAsStringSync();
    for (final permission in [
      'BLUETOOTH_CONNECT',
      'BLUETOOTH_SCAN',
      'BLUETOOTH_ADMIN',
      'ACCESS_FINE_LOCATION',
    ]) {
      expect(manifest, isNot(contains(permission)));
    }
  });

  group('Native protocol (mocked platform channel)', () {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel('skillsphere/audio');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    tearDown(() => messenger.setMockMethodCallHandler(channel, null));

    test(
      'reads the route reported by Android 12+ and by older Android',
      () async {
        final answers = [
          {'route': 'bluetooth', 'headset': 'bluetooth'}, // Android 12+
          {'route': 'speaker', 'headset': null}, // Android 11, no headset
          {'route': 'wired', 'headset': 'wired'}, // Android 11, wired
          {'route': null, 'headset': null}, // Call audio not started yet
        ];
        final calls = <String>[];
        messenger.setMockMethodCallHandler(channel, (call) async {
          calls.add('${call.method} ${call.arguments}');
          return call.method == 'state' ? answers.removeAt(0) : null;
        });
        final audio = AudioRoutes(channel);
        final states = [for (var i = 0; i < 4; i++) await audio.current()];
        expect(states.map((s) => (s.route, s.headset)), [
          (AudioRoute.bluetooth, AudioRoute.bluetooth),
          (AudioRoute.speaker, null),
          (AudioRoute.wired, AudioRoute.wired),
          (AudioRoute.unknown, null),
        ]);
        await audio.watch(true);
        await audio.watch(false);
        expect(calls.skip(4), ['watch true', 'watch false']);
      },
    );

    test(
      'passes on changes from Android, and copes without it (iOS)',
      () async {
        final audio = AudioRoutes(channel);
        final changes = <AudioRoute>[];
        final subscription = audio.changes.listen((s) => changes.add(s.route));
        await messenger.handlePlatformMessage(
          channel.name,
          channel.codec.encodeMethodCall(
            const MethodCall('changed', {'route': 'earpiece', 'headset': null}),
          ),
          (_) {},
        );
        await pumpEventQueue();
        expect(changes, [AudioRoute.earpiece]);
        await subscription.cancel();

        // No native part (iOS, tests): unknown, and nothing fails.
        expect((await audio.current()).route, AudioRoute.unknown);
        await audio.watch(true);
      },
    );
  });
}
