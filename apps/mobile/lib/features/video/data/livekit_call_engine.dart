import 'dart:async';

import 'package:livekit_client/livekit_client.dart';
import 'package:material_ui/material_ui.dart' show ValueKey, Widget;

import 'video_access.dart';
import 'video_call_engine.dart';

/// A video call with LiveKit. The room already exists: the backend created it,
/// and this only enters it with the backend's entry pass. Nothing here prints
/// or keeps the entry pass, and errors are never shown as they are.
class LiveKitCallEngine implements VideoCallEngine {
  Room? _room;
  EventsListener<RoomEvent>? _events;
  String _otherIdentity = '';
  CameraPosition _camera = CameraPosition.front;
  CallEnd? _ended;
  bool _speakerChanged = false;
  CallSnapshot _snapshot = const CallSnapshot();
  final _changes = StreamController<CallSnapshot>.broadcast();

  @override
  CallSnapshot get snapshot => _snapshot;

  @override
  Stream<CallSnapshot> get changes => _changes.stream;

  @override
  Future<void> connect(
    VideoAccess access, {
    required String otherIdentity,
  }) async {
    _otherIdentity = otherIdentity;
    final room = Room(
      roomOptions: const RoomOptions(adaptiveStream: true, dynacast: true),
    );
    _room = room;
    _events = room.createListener()
      ..listen((event) {
        if (event is RoomDisconnectedEvent) _ended = _endFor(event.reason);
        _update();
      });
    _update();
    await room.connect(access.url, access.token);
    _update();
  }

  // Microphone button: the LiveKit function
  @override
  // The only place that talks to LiveKit
  Future<MediaProblem?> setMicrophone(bool on) =>
      // A ready function of LiveKit
      _media((me) => me.setMicrophoneEnabled(on));

  @override
  Future<MediaProblem?> setCamera(bool on) =>
      _media((me) => me.setCameraEnabled(on));

  @override
  Future<void> switchCamera() async {
    final track = _room?.localParticipant
        ?.getTrackPublicationBySource(TrackSource.camera)
        ?.track;
    if (track is! LocalVideoTrack) return;
    final next = _camera.switched();
    try {
      await track.setCameraPosition(next);
      _camera = next;
    } on Object {
      // A phone with one camera: it stays as it is.
    }
    _update();
  }

  @override
  Future<void> setSpeaker(bool on, {bool force = false}) async {
    if (_room == null) return;
    try {
      await AudioManager.instance.setSpeakerOutputPreferred(on, force: force);
      _speakerChanged = !on || force;
    } on Object {
      // Not supported here: the sound stays where it is.
    }
    _update();
  }

  @override
  Widget? otherVideo() => switch (_cameraOf(_other)) {
    final VideoTrack track => VideoTrackRenderer(
      track,
      key: ValueKey('other-${track.sid}'),
      fit: VideoViewFit.cover,
    ),
    null => null,
  };

  @override
  Widget? myVideo() => switch (_cameraOf(_room?.localParticipant)) {
    final VideoTrack track => VideoTrackRenderer(
      track,
      key: ValueKey('me-${track.sid}'),
      fit: VideoViewFit.cover,
    ),
    null => null,
  };

  @override
  Future<void> leave() async {
    final room = _room;
    _room = null;
    // First, so that leaving doesn't count as a lost connection.
    await _events?.dispose();
    _events = null;
    if (room != null) {
      try {
        // Also stops the camera and the microphone.
        await room.disconnect();
      } finally {
        await room.dispose();
      }
    }
    // The setting belongs to the phone's audio, not to this room: the next
    // call starts on the loudspeaker again.
    if (_speakerChanged) {
      _speakerChanged = false;
      try {
        await AudioManager.instance.setSpeakerOutputPreferred(true);
      } on Object {
        // Nothing to undo.
      }
    }
    if (!_changes.isClosed) await _changes.close();
  }

  RemoteParticipant? get _other => _room?.remoteParticipants[_otherIdentity];

  /// Only a camera that sends a picture; never a screen share.
  static VideoTrack? _cameraOf(Participant? participant) {
    final publication = participant?.getTrackPublicationBySource(
      TrackSource.camera,
    );
    final track = publication?.track;
    return publication == null || publication.muted || track is! VideoTrack
        ? null
        : track;
  }

  Future<MediaProblem?> _media(
    Future<Object?> Function(LocalParticipant me) change,
  ) async {
    final me = _room?.localParticipant;
    if (me == null) return MediaProblem.unavailable;
    try {
      await change(me);
      return null;
    } on Object catch (error) {
      return _problemOf(error);
    } finally {
      _update();
    }
  }

  /// Android answers "NotAllowedError", iOS "permission is not granted".
  static MediaProblem _problemOf(Object error) {
    final text = error.toString().toLowerCase();
    return text.contains('notallowed') ||
            text.contains('permission') ||
            text.contains('denied')
        ? MediaProblem.denied
        : MediaProblem.unavailable;
  }

  static CallEnd? _endFor(DisconnectReason? reason) => switch (reason) {
    DisconnectReason.clientInitiated => null,
    DisconnectReason.roomDeleted => CallEnd.closed,
    DisconnectReason.participantRemoved => CallEnd.removed,
    DisconnectReason.duplicateIdentity => CallEnd.otherDevice,
    _ => CallEnd.lost,
  };

  void _update() {
    final room = _room;
    if (room == null || _changes.isClosed) return;
    final other = _other;
    final me = room.localParticipant;
    _snapshot = CallSnapshot(
      connection: switch (room.connectionState) {
        ConnectionState.connecting => CallConnection.connecting,
        ConnectionState.connected => CallConnection.connected,
        ConnectionState.reconnecting => CallConnection.reconnecting,
        ConnectionState.disconnected =>
          _ended == null
              ? CallConnection.connecting
              : CallConnection.disconnected,
      },
      otherPresent: other != null,
      otherCameraOn: _cameraOf(other) != null,
      otherMicOn: other?.isMicrophoneEnabled() ?? false,
      micOn: me?.isMicrophoneEnabled() ?? false,
      cameraOn: me?.isCameraEnabled() ?? false,
      speakerOn: AudioManager.instance.isSpeakerOutputPreferred,
      speakerForced: AudioManager.instance.isSpeakerOutputForced,
      ended: _ended,
    );
    _changes.add(_snapshot);
  }
}
