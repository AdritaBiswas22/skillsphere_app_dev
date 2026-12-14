import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart' show AppLifecycleState, Widget;

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/utils/clock.dart';
import '../../auth/application/auth_controller.dart';
import '../../chat/application/chat_connection.dart';
import '../../sessions/data/session_models.dart';
import '../data/audio_routes.dart';
import '../data/video_access.dart';
import '../data/video_call_engine.dart';
import '../data/video_repository.dart';

enum CallPhase {
  /// No call.
  idle,

  /// Waiting for the backend's answer.
  joining,

  /// Connecting, connected or reconnecting (see [CallSnapshot.connection]).
  inCall,

  /// LiveKit gave up reconnecting; the app tries again by itself (see
  /// [VideoCallState.rejoinAttempt]).
  rejoining,

  /// The call ended without the student leaving it (see [VideoCallState.end]).
  ended,
}

/// How long the app waits before each attempt to get back into the room after
/// LiveKit gave up. LiveKit itself already tried for up to about a minute.
const rejoinDelays = [
  Duration(seconds: 2),
  Duration(seconds: 5),
  Duration(seconds: 10),
];

/// At most this many rounds of [rejoinDelays] in [_rejoinWindow]: a connection
/// that keeps breaking ends as "Connection failed" instead of trying forever.
const _rejoinRounds = 3;
const _rejoinWindow = Duration(minutes: 10);

/// An entry pass is used again only while it is valid this much longer.
const _accessMargin = Duration(seconds: 30);

/// Why the student can't enter the video class now.
class JoinRefusal {
  const JoinRefusal(this.message, {this.sessionChanged = false});

  /// Safe to show to the student.
  final String message;

  /// The session itself may have changed: reload it.
  final bool sessionChanged;
}

class VideoCallState {
  const VideoCallState({
    this.phase = CallPhase.idle,
    this.sessionId,
    this.otherName = '',
    this.snapshot = const CallSnapshot(),
    this.end,
    this.refusal,
    this.rejoinAttempt = 0,
    this.otherLeft = false,
    this.audio = const AudioRouteState(),
    this.micProblem,
    this.cameraProblem,
  });

  final CallPhase phase;
  final String? sessionId;

  /// The other student's display name.
  final String otherName;
  final CallSnapshot snapshot;
  final CallEnd? end;

  /// Set when the backend refused to let the student back in, for example
  /// after a reported problem. Safe to show.
  final String? refusal;

  /// 1 to [rejoinDelays].length while [CallPhase.rejoining].
  final int rejoinAttempt;

  /// The other student was here and is gone (left, or lost the connection).
  final bool otherLeft;

  /// Where the sound actually goes (Android; unknown elsewhere).
  final AudioRouteState audio;
  final MediaProblem? micProblem;
  final MediaProblem? cameraProblem;

  bool get isActive =>
      phase == CallPhase.joining ||
      phase == CallPhase.inCall ||
      phase == CallPhase.rejoining;

  VideoCallState _with({
    CallPhase? phase,
    CallSnapshot? snapshot,
    CallEnd? end,
    String? refusal,
    int? rejoinAttempt,
    bool? otherLeft,
    AudioRouteState? audio,
    required MediaProblem? micProblem,
    required MediaProblem? cameraProblem,
  }) => VideoCallState(
    phase: phase ?? this.phase,
    sessionId: sessionId,
    otherName: otherName,
    snapshot: snapshot ?? this.snapshot,
    end: end ?? this.end,
    refusal: refusal ?? this.refusal,
    rejoinAttempt: rejoinAttempt ?? this.rejoinAttempt,
    otherLeft: otherLeft ?? this.otherLeft,
    audio: audio ?? this.audio,
    micProblem: micProblem,
    cameraProblem: cameraProblem,
  );
}

/// The one video call of the app. It keeps LiveKit away from the screens:
/// they only read [VideoCallState] and call these methods.
///
/// The backend decides who may enter. The app only asks it, never creates a
/// room, and keeps the entry pass in memory for the moment of connecting.
///
/// Short connection problems are LiveKit's job: it reconnects to the same room
/// by itself ("Reconnecting…"). Only when it gives up, this tries again a few
/// times (see [rejoinDelays]), asking the backend for a new pass only when the
/// old one has expired or didn't work. After a reported problem the backend
/// then refuses everyone who wasn't in the room at that moment.
class VideoCallController extends Notifier<VideoCallState> {
  VideoCallEngine? _engine;
  StreamSubscription<CallSnapshot>? _changes;
  LearningSession? _session;
  VideoAccess? _access;

  /// Changes with every new call or leave: older async work then stops.
  int _generation = 0;

  /// The pause before the next attempt; leaving cancels it at once.
  Timer? _pauseTimer;
  Completer<void>? _pauseDone;
  final _rejoinRoundStarts = <DateTime>[];

  /// What the student chose (restored after getting back into the room).
  bool _wantMic = true;
  bool _wantCamera = true;

  /// The app is in the background (phone locked, another app in front).
  bool _inBackground = false;

  /// The camera was turned off because of that, and comes back on return.
  bool _cameraPaused = false;

  /// One camera or microphone change at a time; extra taps are ignored.
  bool _mediaBusy = false;

  /// The native audio listeners run only while connected: at most one.
  StreamSubscription<AudioRouteState>? _audioChanges;
  AudioRoutes? _routes;
  Future<void> _mediaQueue = Future.value();

  @override
  VideoCallState build() {
    // Signing out (or in as someone else) ends the call.
    ref.listen(currentUserIdProvider, (_, _) => unawaited(leave()));
    final lifecycle = ref.read(appLifecycleStatesProvider).listen(_onLifecycle);
    ref.onDispose(() {
      unawaited(lifecycle.cancel());
      _generation++;
      unawaited(_close());
    });
    return const VideoCallState();
  }

  /// Asks the backend for entry and starts connecting. Returns why that isn't
  /// possible, or null when the call screen can open. A second tap while the
  /// first one runs changes nothing.
  Future<JoinRefusal?> join(LearningSession session) async {
    if (state.isActive) {
      return state.sessionId == session.id
          ? null
          : const JoinRefusal(
              'You’re already in another video class. Leave it first.',
            );
    }
    final generation = ++_generation;
    await _close();
    _session = session;
    _access = null;
    _wantMic = true;
    _wantCamera = true;
    _cameraPaused = false;
    _rejoinRoundStarts.clear();
    state = VideoCallState(
      phase: CallPhase.joining,
      sessionId: session.id,
      otherName: session.other.displayName,
    );
    final VideoAccess access;
    try {
      // Join video class button: ask for the ticket
      // Ask our server for a ticket
      access = await ref.read(videoRepositoryProvider).join(session.id);
    } on ApiException catch (error) {
      if (generation == _generation) state = const VideoCallState();
      // Not allowed: give the reason back
      return JoinRefusal(
        videoJoinErrorText(error),
        sessionChanged: sessionMayHaveChanged(error),
      );
    }
    // Left or signed out in the meantime.
    if (generation != _generation) {
      return const JoinRefusal('The video class was closed.');
    }
    _access = access;
    // Connect to the video room with this ticket
    unawaited(_firstConnect(generation, access));
    return null;
  }

  /// "Try again" after "Connection failed": a new request to the backend.
  Future<void> retry() async {
    final session = _session;
    if (session == null || state.phase != CallPhase.ended) return;
    // join() moves on from "ended" by itself; resetting first would flash
    // "You're not in this video class" for a moment.
    final refusal = await join(session);
    if (refusal != null && state.phase == CallPhase.idle) {
      _session = session;
      state = VideoCallState(
        phase: CallPhase.ended,
        sessionId: session.id,
        otherName: session.other.displayName,
        end: CallEnd.failed,
        refusal: refusal.message,
      );
    }
  }

  // Microphone button: what it does
  Future<void> toggleMicrophone() => _userMedia(() async {
    final engine = _engine;
    if (engine == null) return;
    // The opposite of now
    final on = !state.snapshot.micOn;
    // Tell LiveKit to switch the microphone
    final problem = await engine.setMicrophone(on);
    if (_engine != engine) return;
    // It worked: remember my choice
    if (problem == null) _wantMic = on;
    state = state._with(
      // Not allowed by the phone? Show the help text
      micProblem: on ? problem : null,
      cameraProblem: state.cameraProblem,
    );
  });

  // Camera button: what it does
  Future<void> toggleCamera() => _userMedia(() async {
    final engine = _engine;
    if (engine == null) return;
    // The opposite of now
    final on = !state.snapshot.cameraOn;
    // Tell LiveKit to switch the camera
    final problem = await engine.setCamera(on);
    if (_engine != engine) return;
    // It worked: remember my choice
    if (problem == null) _wantCamera = on;
    state = state._with(
      micProblem: state.micProblem,
      // Not allowed by the phone? Show the help text
      cameraProblem: on ? problem : null,
    );
  });

  Future<void> switchCamera() =>
      _userMedia(() async => _engine?.switchCamera());

  /// With a headset connected: headset or loudspeaker. Without one:
  /// loudspeaker or earpiece. The screen shows the route the phone reports.
  Future<void> toggleSpeaker() => _userMedia(() async {
    final engine = _engine;
    if (engine == null) return;
    final audio = state.audio;
    if (audio.headset != null && audio.route != AudioRoute.unknown) {
      await engine.setSpeaker(true, force: audio.route != AudioRoute.speaker);
    } else {
      await engine.setSpeaker(!state.snapshot.speakerOn);
    }
    if (_engine == engine) await _readAudioRoute();
  });

  /// After the student has allowed access in the phone's settings. Android and
  /// iOS don't ask again after "Don't allow" was chosen for good, so this
  /// shows no new question then; it only checks again. It never runs by
  /// itself, so a student who said no is never asked over and over.
  Future<void> retryMedia() => _userMedia(() async {
    final engine = _engine;
    if (engine == null) return;
    final mic = state.micProblem == null
        ? null
        : await engine.setMicrophone(true);
    final camera = state.cameraProblem == null
        ? null
        : await engine.setCamera(true);
    if (_engine != engine) return;
    if (mic == null && state.micProblem != null) _wantMic = true;
    if (camera == null && state.cameraProblem != null) _wantCamera = true;
    state = state._with(micProblem: mic, cameraProblem: camera);
  });

  Widget? otherVideo() => _engine?.otherVideo();
  Widget? myVideo() => _engine?.myVideo();

  // Leave button: end the call
  /// Leaves the call and releases the camera and the microphone. The booked
  /// session stays as it is. Safe to call at any time, also while connecting
  /// or trying again.
  Future<void> leave() async {
    // The whole app is closing: onDispose has already let go of everything.
    if (!ref.mounted) return;
    // Stop all open tries to connect
    _generation++;
    _session = null;
    _access = null;
    _cameraPaused = false;
    // Forget the call
    state = const VideoCallState();
    // Let the camera and the microphone go
    await _close();
  }

  // ─────────────────────────── connecting ───────────────────────────

  Future<void> _firstConnect(int generation, VideoAccess access) async {
    if (await _connect(generation, access)) return;
    // This pass didn't work: the next attempt needs a new one.
    if (generation == _generation) {
      await _rejoin(generation, passFailed: true);
    }
  }

  /// One engine and one room connection at a time. True if it connected (or
  /// the call was left meanwhile, so there is nothing to retry).
  Future<bool> _connect(int generation, VideoAccess access) async {
    final session = _session;
    if (session == null || generation != _generation) return true;
    final engine = ref.read(videoCallEngineProvider)();
    _engine = engine;
    _changes = engine.changes.listen((snapshot) => _onChange(engine, snapshot));
    state = state._with(
      phase: CallPhase.inCall,
      snapshot: engine.snapshot,
      rejoinAttempt: 0,
      micProblem: null,
      cameraProblem: null,
    );
    try {
      await engine.connect(access, otherIdentity: session.other.userId);
    } on Object {
      // Never shown as it is: it could contain technical details.
      if (_engine == engine) await _close();
      return generation != _generation;
    }
    // The system asks for access here, when the student has chosen to join.
    await _queued(() async {
      final mic = _wantMic ? await engine.setMicrophone(true) : null;
      final camera = _wantCamera && !_inBackground
          ? await engine.setCamera(true)
          : null;
      if (_engine != engine) return;
      _cameraPaused = _wantCamera && _inBackground;
      state = state._with(micProblem: mic, cameraProblem: camera);
    });
    if (_engine == engine) await _watchAudio();
    return true;
  }

  /// LiveKit gave up, or the first connection failed: a few more attempts
  /// with pauses, then "Connection failed".
  Future<void> _rejoin(int generation, {required bool passFailed}) async {
    await _close();
    final now = ref.read(clockProvider)();
    _rejoinRoundStarts.removeWhere(
      (start) => now.difference(start) > _rejoinWindow,
    );
    if (_rejoinRoundStarts.length >= _rejoinRounds) {
      return _endWith(generation, CallEnd.failed);
    }
    _rejoinRoundStarts.add(now);

    var askBackend = passFailed;
    for (var attempt = 1; attempt <= rejoinDelays.length; attempt++) {
      if (generation != _generation) return;
      state = state._with(
        phase: CallPhase.rejoining,
        rejoinAttempt: attempt,
        snapshot: const CallSnapshot(connection: CallConnection.reconnecting),
        micProblem: null,
        cameraProblem: null,
      );
      await _pause(rejoinDelays[attempt - 1]);
      if (generation != _generation) return;

      final old = _access;
      final stillValid =
          old != null &&
          old.expiresAt.isAfter(ref.read(clockProvider)().add(_accessMargin));
      final VideoAccess access;
      if (!askBackend && stillValid) {
        access = old;
      } else {
        try {
          access = await ref.read(videoRepositoryProvider).join(_session!.id);
        } on ApiException catch (error) {
          if (generation != _generation) return;
          if (_worthRetrying(error)) continue;
          // The backend said no (cancelled, closed, absent at a reported
          // problem, ...): that is final.
          return _endWith(
            generation,
            CallEnd.failed,
            refusal: videoJoinErrorText(error),
          );
        }
        if (generation != _generation) return;
        _access = access;
      }
      if (await _connect(generation, access)) return;
      askBackend = true;
    }
    await _endWith(generation, CallEnd.failed);
  }

  static bool _worthRetrying(ApiException error) =>
      error.isConnectivityProblem ||
      error.type == ApiErrorType.server ||
      error.type == ApiErrorType.rateLimited;

  void _onChange(VideoCallEngine engine, CallSnapshot snapshot) {
    if (engine != _engine) return;
    final ended = snapshot.ended;
    if (ended == CallEnd.lost) {
      unawaited(_rejoin(_generation, passFailed: false));
      return;
    }
    if (ended != null) {
      unawaited(_endWith(_generation, ended));
      return;
    }
    final wasHere = state.snapshot.otherPresent;
    state = state._with(
      snapshot: snapshot,
      otherLeft: snapshot.otherPresent ? false : (wasHere || state.otherLeft),
      micProblem: state.micProblem,
      cameraProblem: state.cameraProblem,
    );
  }

  Future<void> _endWith(int generation, CallEnd end, {String? refusal}) async {
    if (generation != _generation) return;
    state = state._with(
      phase: CallPhase.ended,
      end: end,
      refusal: refusal,
      micProblem: null,
      cameraProblem: null,
    );
    await _close();
  }

  Future<void> _pause(Duration duration) {
    _cancelPause();
    final done = Completer<void>();
    _pauseDone = done;
    _pauseTimer = Timer(duration, done.complete);
    return done.future;
  }

  /// Ends a pause early. The attempt after it sees that the call was left.
  void _cancelPause() {
    _pauseTimer?.cancel();
    _pauseTimer = null;
    final done = _pauseDone;
    _pauseDone = null;
    if (done != null && !done.isCompleted) done.complete();
  }

  Future<void> _close() async {
    _cancelPause();
    await _unwatchAudio();
    final engine = _engine;
    _engine = null;
    await _changes?.cancel();
    _changes = null;
    await engine?.leave();
  }

  // ───────────────────────────── audio route ─────────────────────────────

  Future<void> _watchAudio() async {
    if (_audioChanges != null) return;
    final routes = ref.read(audioRoutesProvider);
    _routes = routes;
    _audioChanges = routes.changes.listen(_onAudio);
    await routes.watch(true);
    await _readAudioRoute();
  }

  Future<void> _unwatchAudio() async {
    final changes = _audioChanges;
    if (changes == null) return;
    _audioChanges = null;
    await changes.cancel();
    // Not through ref: this also runs while the controller is disposed. Not
    // awaited: nothing else has to wait for the native side.
    final routes = _routes;
    if (routes != null) unawaited(routes.watch(false));
  }

  Future<void> _readAudioRoute() async {
    final routes = _routes;
    if (_audioChanges == null || routes == null) return;
    _onAudio(await routes.current());
  }

  void _onAudio(AudioRouteState audio) {
    if (_audioChanges == null || !ref.mounted || !state.isActive) return;
    state = state._with(
      audio: audio,
      micProblem: state.micProblem,
      cameraProblem: state.cameraProblem,
    );
  }

  // ───────────────────────── background and media ─────────────────────────

  /// The notification shade and the app switcher only make the app
  /// "inactive": nothing changes. Locking the phone or opening another app
  /// stops the camera, because Android doesn't let an app in the background use
  /// it; it starts again on return. The call itself stays connected while
  /// Android keeps the app running.
  void _onLifecycle(AppLifecycleState lifecycle) {
    switch (lifecycle) {
      case AppLifecycleState.hidden || AppLifecycleState.paused:
        if (_inBackground) return;
        _inBackground = true;
        unawaited(
          _queued(() async {
            final engine = _engine;
            if (engine == null || !_inBackground) return;
            if (!state.snapshot.cameraOn) return;
            _cameraPaused = true;
            await engine.setCamera(false);
          }),
        );
      case AppLifecycleState.resumed:
        if (!_inBackground) return;
        _inBackground = false;
        unawaited(
          _queued(() async {
            final engine = _engine;
            if (engine == null || !_cameraPaused || _inBackground) return;
            _cameraPaused = false;
            final problem = await engine.setCamera(true);
            if (_engine != engine) return;
            state = state._with(
              micProblem: state.micProblem,
              cameraProblem: problem,
            );
          }),
        );
      case AppLifecycleState.inactive || AppLifecycleState.detached:
        break;
    }
  }

  /// A change the student asked for. Ignored while another one runs, so a
  /// double tap never starts the camera or the microphone twice.
  Future<void> _userMedia(Future<void> Function() change) async {
    if (_mediaBusy) return;
    _mediaBusy = true;
    try {
      await _queued(change);
    } finally {
      _mediaBusy = false;
    }
  }

  /// Camera and microphone changes run one after the other.
  Future<void> _queued(Future<void> Function() change) {
    final next = _mediaQueue.then((_) => change());
    _mediaQueue = next.catchError((Object _) {});
    return next;
  }
}

final videoCallProvider = NotifierProvider<VideoCallController, VideoCallState>(
  VideoCallController.new,
);

/// The student-facing reason why the backend refused entry. Never the raw
/// server text, which is written for developers.
String videoJoinErrorText(ApiException error) => switch (error.code) {
  'VIDEO_NOT_OPEN' =>
    'The video class opens 15 minutes before the session starts.',
  'VIDEO_CLOSED' =>
    'This video class has closed. It closes 15 minutes after the session ends.',
  'SESSION_NOT_SCHEDULED' => 'This session was cancelled or is already completed, so its video class is closed.',
  'SESSION_DISPUTED' => 'A problem was reported for this session. Only a student who was in the video class at that moment can return to it.',
  'SESSION_NOT_FOUND' => 'This session doesn’t exist or isn’t yours.',
  'VIDEO_UNAVAILABLE' =>
    'Video classes aren’t available right now. Please try again later.',
  _
      when error.isConnectivityProblem ||
          error.type == ApiErrorType.rateLimited ||
          error.type == ApiErrorType.unauthorized =>
    friendlyErrorText(error),
  _ => 'The video class couldn’t be opened. Please try again.',
};

/// Refusals after which the session itself may have changed (cancelled,
/// completed, disputed, moved or no longer yours): reload it.
bool sessionMayHaveChanged(ApiException error) =>
    error.type == ApiErrorType.conflict || error.type == ApiErrorType.notFound;
