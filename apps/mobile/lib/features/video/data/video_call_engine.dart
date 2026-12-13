import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart' show Widget;

import 'livekit_call_engine.dart';
import 'video_access.dart';

enum CallConnection { idle, connecting, connected, reconnecting, disconnected }

/// Why a call ended without the student leaving it.
enum CallEnd {
  /// The room was closed: the session was cancelled or its time is over.
  closed,

  /// The student may no longer be in the room.
  removed,

  /// The same student entered the room on another phone.
  otherDevice,

  /// LiveKit gave up reconnecting. The app then tries again by itself.
  lost,

  /// The call couldn't be connected, also after trying again.
  failed,
}

/// Why the camera or the microphone couldn't start.
enum MediaProblem {
  /// The student didn't allow it (now, or earlier in the phone's settings).
  denied,

  /// The phone has none, or another app uses it.
  unavailable,
}

/// The call as the screen shows it.
class CallSnapshot {
  const CallSnapshot({
    this.connection = CallConnection.idle,
    this.otherPresent = false,
    this.otherCameraOn = false,
    this.otherMicOn = false,
    this.micOn = false,
    this.cameraOn = false,
    this.speakerOn = true,
    this.speakerForced = false,
    this.ended,
  });

  final CallConnection connection;

  /// Whether the other student of the session is in the room.
  final bool otherPresent;
  final bool otherCameraOn;
  final bool otherMicOn;

  /// My own microphone and camera.
  final bool micOn;
  final bool cameraOn;

  /// Sound from the loudspeaker. When off, from the earpiece. A wired or
  /// Bluetooth headset is used instead of either, when the phone allows it.
  final bool speakerOn;

  /// The loudspeaker is used even though a headset is connected.
  final bool speakerForced;

  /// Set when LiveKit ended the call.
  final CallEnd? ended;
}

/// One video call. The app uses LiveKit ([LiveKitCallEngine]); tests use a
/// fake, because there is no camera, microphone or LiveKit server in tests.
abstract interface class VideoCallEngine {
  CallSnapshot get snapshot;

  /// A new snapshot after every change.
  Stream<CallSnapshot> get changes;

  /// Enters the room with the backend's entry pass. Throws if that fails.
  /// Only the participant [otherIdentity] (the other student) is shown.
  Future<void> connect(VideoAccess access, {required String otherIdentity});

  /// Null when it worked; otherwise why the microphone couldn't start.
  Future<MediaProblem?> setMicrophone(bool on);

  /// Null when it worked; otherwise why the camera couldn't start.
  Future<MediaProblem?> setCamera(bool on);

  /// Front to back camera and back. Does nothing on a phone with one camera.
  Future<void> switchCamera();

  /// Prefers the loudspeaker ([on]) or the earpiece. A connected headset is
  /// still used first, unless [force] puts the loudspeaker before it.
  Future<void> setSpeaker(bool on, {bool force = false});

  /// The other student's camera, or null while it's off.
  Widget? otherVideo();

  /// My own camera, or null while it's off.
  Widget? myVideo();

  /// Leaves the room, stops the camera and the microphone, and releases
  /// everything. Safe to call more than once.
  Future<void> leave();
}

/// Creates the engine for each new call. Tests replace it with a fake.
final videoCallEngineProvider = Provider<VideoCallEngine Function()>(
  (ref) => LiveKitCallEngine.new,
);
