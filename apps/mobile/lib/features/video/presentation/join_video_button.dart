import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/clock.dart';
import '../../learning_requests/application/booking_providers.dart';
import '../../sessions/data/session_models.dart';
import '../application/video_call_controller.dart';
import '../domain/video_window.dart';

/// "Join video class" on the session screen, while the video class is open.
/// Showing it doesn't mean the student may enter: the backend decides when
/// the button is tapped. It also stays for a disputed session, because a
/// student who was in the room then may return.
class JoinVideoClassButton extends ConsumerStatefulWidget {
  const JoinVideoClassButton({required this.session, super.key});

  final LearningSession session;

  @override
  ConsumerState<JoinVideoClassButton> createState() =>
      _JoinVideoClassButtonState();
}

class _JoinVideoClassButtonState extends ConsumerState<JoinVideoClassButton> {
  Timer? _timer;
  bool _busy = false;

  LearningSession get s => widget.session;

  @override
  void initState() {
    super.initState();
    _planNextChange();
  }

  @override
  void didUpdateWidget(JoinVideoClassButton oldWidget) {
    super.didUpdateWidget(oldWidget);
    _planNextChange();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  /// Rebuilds exactly when the button has to appear or disappear.
  void _planNextChange() {
    _timer?.cancel();
    final now = ref.read(clockProvider)();
    final next = nextVideoWindowChange(s, now);
    if (next == null) return;
    var wait = next.difference(now) + const Duration(milliseconds: 50);
    // Long timers aren't reliable on every platform: check again tomorrow.
    if (wait > const Duration(days: 1)) wait = const Duration(days: 1);
    _timer = Timer(wait, () {
      if (!mounted) return;
      setState(() {});
      _planNextChange();
    });
  }

  Future<void> _join() async {
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    final refusal = await ref.read(videoCallProvider.notifier).join(s);
    if (!mounted) return;
    setState(() => _busy = false);
    if (refusal == null) {
      unawaited(context.push(Routes.videoCall(s.id)));
      return;
    }
    messenger.showSnackBar(
      SnackBar(
        key: const Key('joinVideo.refused'),
        content: Text(refusal.message),
      ),
    );
    if (refusal.sessionChanged) ref.invalidate(sessionDetailProvider(s.id));
  }

  @override
  Widget build(BuildContext context) {
    final call = ref.watch(videoCallProvider);
    final inThisCall = call.isActive && call.sessionId == s.id;
    final now = ref.watch(clockProvider)();
    if (!inThisCall && !isVideoClassOpen(s, now)) {
      return const SizedBox.shrink();
    }
    final joining = _busy || (inThisCall && call.phase == CallPhase.joining);
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.sm),
      child: FilledButton.icon(
        key: const Key('sessionDetail.joinVideo'),
        onPressed: joining ? null : _join,
        icon: joining
            ? const SizedBox.square(
                dimension: 18,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : const Icon(Icons.videocam_rounded),
        label: Text(
          joining
              ? 'Opening video class…'
              : inThisCall
              ? 'Return to video class'
              : 'Join video class',
        ),
      ),
    );
  }
}
