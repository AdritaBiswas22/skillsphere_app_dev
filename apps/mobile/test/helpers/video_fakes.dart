import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/features/video/data/audio_routes.dart';
import 'package:skillsphere/features/video/data/video_access.dart';
import 'package:skillsphere/features/video/data/video_call_engine.dart';

/// Stands in for LiveKit, the camera and the microphone, which tests don't
/// have. It records what the app asks for, and the test plays LiveKit's part
/// with [update] and [end].
class FakeCallEngine implements VideoCallEngine {
  FakeCallEngine({this.micProblem, this.cameraProblem, this.connectError});

  /// What the next attempt to turn them on answers (null = it works).
  MediaProblem? micProblem;
  MediaProblem? cameraProblem;
  Object? connectError;

  /// Holds `connect` until completed, to see the "Connecting…" state.
  Completer<void>? connectGate;

  /// What the phone does when the sound button is tapped (see FakeAudioRoutes).
  void Function(bool on, bool force)? onSpeaker;

  /// Holds camera changes until completed, like a slow camera.
  Completer<void>? mediaGate;

  final connects = <({VideoAccess access, String otherIdentity})>[];
  final micRequests = <bool>[];
  final cameraRequests = <bool>[];
  int cameraSwitches = 0;
  final speakerRequests = <bool>[];
  final speakerForceRequests = <bool>[];
  int leaves = 0;

  CallSnapshot _snapshot = const CallSnapshot(
    connection: CallConnection.connecting,
  );
  final _changes = StreamController<CallSnapshot>.broadcast();

  @override
  CallSnapshot get snapshot => _snapshot;

  @override
  Stream<CallSnapshot> get changes => _changes.stream;

  /// Changes what LiveKit reports, like a real event would.
  void update({
    CallConnection? connection,
    bool? otherPresent,
    bool? otherCameraOn,
    bool? otherMicOn,
    bool? micOn,
    bool? cameraOn,
    bool? speakerOn,
  }) {
    final s = _snapshot;
    _emit(
      CallSnapshot(
        connection: connection ?? s.connection,
        otherPresent: otherPresent ?? s.otherPresent,
        otherCameraOn: otherCameraOn ?? s.otherCameraOn,
        otherMicOn: otherMicOn ?? s.otherMicOn,
        micOn: micOn ?? s.micOn,
        cameraOn: cameraOn ?? s.cameraOn,
        speakerOn: speakerOn ?? s.speakerOn,
      ),
    );
  }

  /// LiveKit ends the call (room closed, removed, ...).
  void end(CallEnd reason) => _emit(
    CallSnapshot(connection: CallConnection.disconnected, ended: reason),
  );

  void _emit(CallSnapshot snapshot) {
    _snapshot = snapshot;
    if (!_changes.isClosed) _changes.add(snapshot);
  }

  @override
  Future<void> connect(
    VideoAccess access, {
    required String otherIdentity,
  }) async {
    connects.add((access: access, otherIdentity: otherIdentity));
    await connectGate?.future;
    if (connectError != null) throw connectError!;
    update(connection: CallConnection.connected);
  }

  @override
  Future<MediaProblem?> setMicrophone(bool on) async {
    micRequests.add(on);
    if (on && micProblem != null) return micProblem;
    update(micOn: on);
    return null;
  }

  @override
  Future<MediaProblem?> setCamera(bool on) async {
    cameraRequests.add(on);
    await mediaGate?.future;
    if (on && cameraProblem != null) return cameraProblem;
    update(cameraOn: on);
    return null;
  }

  @override
  Future<void> switchCamera() async => cameraSwitches++;

  @override
  Future<void> setSpeaker(bool on, {bool force = false}) async {
    speakerRequests.add(on);
    speakerForceRequests.add(force);
    onSpeaker?.call(on, force);
    update(speakerOn: on);
  }

  @override
  Widget? otherVideo() => _snapshot.otherCameraOn
      ? const ColoredBox(key: Key('fake.otherVideo'), color: Colors.blue)
      : null;

  @override
  Widget? myVideo() => _snapshot.cameraOn
      ? const ColoredBox(key: Key('fake.myVideo'), color: Colors.green)
      : null;

  @override
  Future<void> leave() async {
    leaves++;
    if (!_changes.isClosed) await _changes.close();
  }
}

/// The backend's answer to a successful join (a fake entry pass).
/// [now] is the app's (test) clock: the pass is valid 5 minutes from then.
Map<String, dynamic> videoAccessJson({DateTime? now}) => {
  'url': 'wss://fake-video.example',
  'token': 'fake-video-pass-123',
  'expiresAt': (now ?? DateTime.now())
      .toUtc()
      .add(const Duration(minutes: 5))
      .toIso8601String(),
};

/// Stands in for the phone's audio routes (Android's call audio), which tests
/// don't have. The test plays the phone: it connects and removes headsets with
/// [set], and [onSpeaker] decides where the sound goes after a button tap.
class FakeAudioRoutes implements AudioRoutes {
  FakeAudioRoutes([this.state = const AudioRouteState()]);

  AudioRouteState state;
  final watchCalls = <bool>[];
  int listeners = 0;
  late final _changes = StreamController<AudioRouteState>.broadcast(
    onListen: () => listeners++,
    onCancel: () => listeners--,
  );

  @override
  Stream<AudioRouteState> get changes => _changes.stream;

  @override
  Future<AudioRouteState> current() async => state;

  @override
  Future<void> watch(bool on) async => watchCalls.add(on);

  /// The phone reports a change (headset connected, removed, route changed).
  void set(AudioRouteState next) {
    state = next;
    _changes.add(next);
  }
}
