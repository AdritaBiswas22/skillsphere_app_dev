import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../application/video_call_controller.dart';
import '../data/audio_routes.dart';
import '../data/screen_awake.dart';
import '../data/video_call_engine.dart';

/// The one-to-one video class of a session. It only shows a call that the
/// student started with "Join video class": opening it never joins by itself.
/// Leaving (button or back) ends the call, not the booked session.
///
/// While the call runs and this screen is in front, the display stays on. If
/// the screen goes away in any other way (for example signing out), the call
/// ends too, so the camera never keeps running unseen.
class VideoCallScreen extends ConsumerStatefulWidget {
  const VideoCallScreen({required this.sessionId, super.key});

  final String sessionId;

  @override
  ConsumerState<VideoCallScreen> createState() => _VideoCallScreenState();
}

class _VideoCallScreenState extends ConsumerState<VideoCallScreen> {
  late final ScreenAwake _awake;
  late final VideoCallController _controller;
  bool _showsCall = false;

  @override
  void initState() {
    super.initState();
    // Kept for dispose, where ref may no longer be used.
    _awake = ref.read(screenAwakeProvider);
    _controller = ref.read(videoCallProvider.notifier);
  }

  @override
  void dispose() {
    unawaited(_awake.keepOn(false));
    // Not during the tree's teardown: providers may not change then.
    if (_showsCall) scheduleMicrotask(() => unawaited(_controller.leave()));
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final call = ref.watch(videoCallProvider);
    final mine = call.sessionId == widget.sessionId;
    _showsCall = mine && call.phase != CallPhase.idle;
    // Only while this screen is in front, not under another one.
    final inFront = ModalRoute.of(context)?.isCurrent ?? true;
    final awake =
        inFront &&
        mine &&
        (call.phase == CallPhase.inCall || call.phase == CallPhase.rejoining);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_awake.keepOn(awake));
    });
    final sessionId = widget.sessionId;
    return PopScope(
      onPopInvokedWithResult: (didPop, _) {
        if (didPop && mine) unawaited(_controller.leave());
      },
      child: Scaffold(
        backgroundColor: Colors.black,
        body: SafeArea(
          child: !mine || call.phase == CallPhase.idle
              ? _Message(
                  key: const Key('call.notInCall'),
                  text: 'You’re not in this video class. Join it from the session screen.',
                  sessionId: sessionId,
                )
              : call.phase == CallPhase.ended
              ? _Message(
                  key: const Key('call.ended'),
                  text: call.refusal ?? endedText(call.end),
                  sessionId: sessionId,
                  // Trying again makes sense after a broken connection, not
                  // after the backend said no or closed the room.
                  onRetry: call.end == CallEnd.failed && call.refusal == null
                      ? _controller.retry
                      : null,
                )
              : _InCall(call: call, sessionId: sessionId),
        ),
      ),
    );
  }
}

/// The route the phone reports, for the status line (null if unknown).
String? routeName(AudioRoute route) => switch (route) {
  AudioRoute.bluetooth => 'Bluetooth',
  AudioRoute.wired => 'Headset',
  AudioRoute.speaker => 'Loudspeaker',
  AudioRoute.earpiece => 'Earpiece',
  AudioRoute.unknown => null,
};

/// The sound button shows where the sound goes now ...
IconData soundIcon(AudioRouteState audio, {required bool speakerOn}) =>
    switch (audio.route) {
      AudioRoute.bluetooth => Icons.bluetooth_audio_rounded,
      AudioRoute.wired => Icons.headset_rounded,
      AudioRoute.speaker => Icons.volume_up_rounded,
      AudioRoute.earpiece => Icons.phone_in_talk_rounded,
      AudioRoute.unknown =>
        speakerOn ? Icons.volume_up_rounded : Icons.phone_in_talk_rounded,
    };

/// ... and says what tapping it does. With a headset connected it switches
/// between the headset and the loudspeaker, otherwise between the
/// loudspeaker and the earpiece.
String soundAction(AudioRouteState audio, {required bool speakerOn}) {
  final headset = switch (audio.headset) {
    AudioRoute.bluetooth => 'the Bluetooth headset',
    AudioRoute.wired => 'the headset',
    _ => null,
  };
  return switch (audio.route) {
    AudioRoute.bluetooth || AudioRoute.wired => 'Use the loudspeaker',
    AudioRoute.speaker when headset != null => 'Use $headset',
    AudioRoute.speaker => 'Use the earpiece',
    AudioRoute.earpiece => 'Use the loudspeaker',
    AudioRoute.unknown =>
      speakerOn ? 'Use the earpiece' : 'Use the loudspeaker',
  };
}

/// Why the call ended, for the student.
String endedText(CallEnd? end) => switch (end) {
  CallEnd.closed => 'The video class has ended.',
  CallEnd.removed => 'You can no longer be in this video class.',
  CallEnd.otherDevice =>
    'You joined this video class on another device, so it ended here.',
  CallEnd.lost ||
  CallEnd.failed ||
  null => 'Connection failed. Check your internet connection and try again.',
};

// Leave button: back to the session page
/// Goes back to the session screen after the call is over.
Future<void> _backToSession(
  BuildContext context,
  WidgetRef ref,
  String sessionId,
) async {
  // End the call: camera and microphone off
  await ref.read(videoCallProvider.notifier).leave();
  if (!context.mounted) return;
  // Is there a page before? Go back to it
  if (context.canPop()) {
    context.pop();
  } else {
    // Else open the session page
    context.go(Routes.session(sessionId));
  }
}

class _Message extends ConsumerWidget {
  const _Message({
    required this.text,
    required this.sessionId,
    this.onRetry,
    super.key,
  });

  final String text;
  final String sessionId;
  final Future<void> Function()? onRetry;

  @override
  Widget build(BuildContext context, WidgetRef ref) => Center(
    child: Padding(
      padding: const EdgeInsets.all(AppSpacing.lg),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(
            Icons.videocam_off_rounded,
            color: Colors.white70,
            size: 48,
          ),
          const SizedBox(height: AppSpacing.md),
          Text(
            text,
            key: const Key('call.message'),
            textAlign: TextAlign.center,
            style: const TextStyle(color: Colors.white, fontSize: 16),
          ),
          const SizedBox(height: AppSpacing.lg),
          if (onRetry != null) ...[
            FilledButton(
              key: const Key('call.retry'),
              style: FilledButton.styleFrom(minimumSize: const Size(200, 48)),
              onPressed: onRetry,
              child: const Text('Try again'),
            ),
            const SizedBox(height: AppSpacing.sm),
          ],
          FilledButton(
            key: const Key('call.back'),
            style: FilledButton.styleFrom(minimumSize: const Size(200, 48)),
            onPressed: () => _backToSession(context, ref, sessionId),
            child: const Text('Back to session'),
          ),
        ],
      ),
    ),
  );
}

class _InCall extends ConsumerWidget {
  const _InCall({required this.call, required this.sessionId});

  final VideoCallState call;
  final String sessionId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.read(videoCallProvider.notifier);
    final snapshot = call.snapshot;
    final name = call.otherName;
    // The two video pictures
    // The big picture: the other student
    final otherVideo = snapshot.otherCameraOn ? controller.otherVideo() : null;
    // The small picture: me. Camera off means no picture
    final myVideo = snapshot.cameraOn ? controller.myVideo() : null;
    final blocked = call.micProblem != null || call.cameraProblem != null;

    return Stack(
      fit: StackFit.expand,
      children: [
        // The other student, as the main picture.
        if (otherVideo != null)
          KeyedSubtree(key: const Key('call.otherVideo'), child: otherVideo)
        else
          _OtherPlaceholder(
            name: name,
            text: snapshot.otherPresent
                ? '$name’s camera is off'
                : call.otherLeft
                ? '$name left or lost the connection. Waiting for them to come back…'
                : 'Waiting for $name to join…',
          ),
        Positioned(
          top: AppSpacing.md,
          left: AppSpacing.md,
          child: _StatusPill(call: call),
        ),
        // My own camera, small.
        Positioned(
          top: AppSpacing.md,
          right: AppSpacing.md,
          width: 104,
          height: 148,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(12),
            child: ColoredBox(
              color: Colors.white12,
              child: myVideo != null
                  ? KeyedSubtree(key: const Key('call.myVideo'), child: myVideo)
                  : const Center(
                      key: Key('call.myVideoOff'),
                      child: Icon(
                        Icons.videocam_off_rounded,
                        color: Colors.white70,
                      ),
                    ),
            ),
          ),
        ),
        Positioned(
          left: AppSpacing.md,
          right: AppSpacing.md,
          bottom: AppSpacing.md,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (blocked) ...[
                _PermissionNotice(call: call, onRetry: controller.retryMedia),
                const SizedBox(height: AppSpacing.md),
              ],
              _Controls(
                snapshot: snapshot,
                audio: call.audio,
                onMic: controller.toggleMicrophone,
                onCamera: controller.toggleCamera,
                onSwitch: controller.switchCamera,
                onSpeaker: controller.toggleSpeaker,
                onLeave: () => _backToSession(context, ref, sessionId),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _OtherPlaceholder extends StatelessWidget {
  const _OtherPlaceholder({required this.name, required this.text});

  final String name;
  final String text;

  @override
  Widget build(BuildContext context) => Center(
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        CircleAvatar(
          radius: 44,
          backgroundColor: Colors.white24,
          child: Text(
            name.isEmpty ? '?' : name.characters.first.toUpperCase(),
            style: const TextStyle(color: Colors.white, fontSize: 32),
          ),
        ),
        const SizedBox(height: AppSpacing.md),
        Text(
          text,
          key: const Key('call.otherState'),
          textAlign: TextAlign.center,
          style: const TextStyle(color: Colors.white, fontSize: 16),
        ),
      ],
    ),
  );
}

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.call});

  final VideoCallState call;

  @override
  Widget build(BuildContext context) {
    final snapshot = call.snapshot;
    final name = call.otherName;
    final (text, color) = call.phase == CallPhase.rejoining
        ? (
            'Reconnecting… (try ${call.rejoinAttempt} of ${rejoinDelays.length})',
            Colors.orange,
          )
        : switch (snapshot.connection) {
            CallConnection.connected => ('Connected', Colors.green),
            CallConnection.reconnecting => ('Reconnecting…', Colors.orange),
            CallConnection.disconnected => ('Disconnected', Colors.red),
            CallConnection.idle ||
            CallConnection.connecting => ('Connecting…', Colors.orange),
          };
    return Semantics(
      liveRegion: true,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: Colors.black54,
          borderRadius: BorderRadius.circular(20),
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.circle, size: 10, color: color),
              const SizedBox(width: 6),
              Text(
                text,
                key: const Key('call.status'),
                style: const TextStyle(color: Colors.white),
              ),
              if (routeName(call.audio.route) case final route?) ...[
                const SizedBox(width: 8),
                Text(
                  '· $route',
                  key: const Key('call.audioRoute'),
                  style: const TextStyle(color: Colors.white70),
                ),
              ],
              if (snapshot.otherPresent && !snapshot.otherMicOn) ...[
                const SizedBox(width: 8),
                Icon(
                  Icons.mic_off_rounded,
                  key: const Key('call.otherMuted'),
                  size: 16,
                  color: Colors.white70,
                  semanticLabel: '$name is muted',
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Explains a refused camera or microphone. Shown in the call, which goes on.
class _PermissionNotice extends StatelessWidget {
  const _PermissionNotice({required this.call, required this.onRetry});

  final VideoCallState call;
  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) {
    final denied =
        call.micProblem == MediaProblem.denied ||
        call.cameraProblem == MediaProblem.denied;
    final what = switch ((call.cameraProblem, call.micProblem)) {
      (_?, _?) => 'camera and microphone',
      (_?, null) => 'camera',
      _ => 'microphone',
    };
    final text = denied
        ? 'SkillSphere needs your $what so ${call.otherName} can see and hear '
              'you. You can still see and hear ${call.otherName}. To allow it, '
              'open your phone’s Settings › Apps › SkillSphere › Permissions, '
              'then tap Try again.'
        : 'Your $what couldn’t be started. It may be used by another app.';
    return DecoratedBox(
      decoration: BoxDecoration(
        color: Colors.black87,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              text,
              key: const Key('call.permission'),
              style: const TextStyle(color: Colors.white),
            ),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                key: const Key('call.retryMedia'),
                onPressed: onRetry,
                child: const Text('Try again'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Controls extends StatelessWidget {
  const _Controls({
    required this.snapshot,
    required this.audio,
    required this.onMic,
    required this.onCamera,
    required this.onSwitch,
    required this.onSpeaker,
    required this.onLeave,
  });

  final CallSnapshot snapshot;
  final AudioRouteState audio;
  final Future<void> Function() onMic;
  final Future<void> Function() onCamera;
  final Future<void> Function() onSwitch;
  final Future<void> Function() onSpeaker;
  final VoidCallback onLeave;

  @override
  Widget build(BuildContext context) {
    final connected = snapshot.connection == CallConnection.connected;
    Widget round({
      required Key key,
      required IconData icon,
      required String label,
      required VoidCallback? onPressed,
      Color? color,
    }) => Tooltip(
      message: label,
      child: IconButton.filled(
        key: key,
        onPressed: onPressed,
        iconSize: 28,
        style: IconButton.styleFrom(
          backgroundColor: color ?? Colors.white24,
          foregroundColor: Colors.white,
          minimumSize: const Size(56, 56),
        ),
        icon: Icon(icon, semanticLabel: label),
      ),
    );

    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceEvenly,
      children: [
        // Microphone button
        // “round” is a helper that makes a round button
        round(
          key: const Key('call.mic'),
          // The icon shows on or off
          icon: snapshot.micOn ? Icons.mic_rounded : Icons.mic_off_rounded,
          label: snapshot.micOn ? 'Mute microphone' : 'Unmute microphone',
          // Works only when the call is connected
          onPressed: connected ? onMic : null,
        ),
        // Camera button, Switch camera button, Speaker button and Leave button
        // 2: camera on or off
        round(
          key: const Key('call.camera'),
          icon: snapshot.cameraOn
              ? Icons.videocam_rounded
              : Icons.videocam_off_rounded,
          label: snapshot.cameraOn ? 'Turn camera off' : 'Turn camera on',
          onPressed: connected ? onCamera : null,
        ),
        // 3: front or back camera, only if the camera is on
        round(
          key: const Key('call.switchCamera'),
          icon: Icons.cameraswitch_rounded,
          label: 'Switch camera',
          onPressed: connected && snapshot.cameraOn ? onSwitch : null,
        ),
        // 4: loudspeaker or earpiece
        round(
          key: const Key('call.speaker'),
          icon: soundIcon(audio, speakerOn: snapshot.speakerOn),
          label: soundAction(audio, speakerOn: snapshot.speakerOn),
          onPressed: connected ? onSpeaker : null,
        ),
        // 5: leave. This button is red
        round(
          key: const Key('call.leave'),
          icon: Icons.call_end_rounded,
          label: 'Leave video class',
          onPressed: onLeave,
          color: Colors.red,
        ),
      ],
    );
  }
}
