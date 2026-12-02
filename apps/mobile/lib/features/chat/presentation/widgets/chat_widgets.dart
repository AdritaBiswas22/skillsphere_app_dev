import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../../core/errors/api_exception.dart';
import '../../../../core/errors/friendly_error.dart';
import '../../../../core/router/app_router.dart';
import '../../../../core/theme/app_theme.dart';
import '../../application/chat_connection.dart';
import '../../data/chat_repository.dart';
import '../../data/chat_socket.dart';

/// The other student's avatar: their initial, like everywhere else in the app.
class ChatAvatar extends StatelessWidget {
  const ChatAvatar({required this.name, this.radius = 22, super.key});

  final String name;
  final double radius;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return CircleAvatar(
      radius: radius,
      backgroundColor: scheme.primaryContainer,
      child: Text(
        name.isEmpty ? '?' : name.characters.first.toUpperCase(),
        style: TextStyle(
          color: scheme.onPrimaryContainer,
          fontSize: radius * 0.8,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

/// A small count bubble; nothing at all for 0. Its size always comes from
/// the count (22 × 22 circle for one digit, a pill for more), never from the
/// space around it - so it also stays round in a tall slot such as a
/// ListTile's trailing row.
class UnreadBadge extends StatelessWidget {
  const UnreadBadge({required this.count, super.key});

  final int count;

  @override
  Widget build(BuildContext context) {
    if (count <= 0) return const SizedBox.shrink();
    final scheme = Theme.of(context).colorScheme;
    final label = count > 99 ? '99+' : '$count';
    return Semantics(
      label: '$count unread',
      excludeSemantics: true,
      child: Container(
        constraints: const BoxConstraints(minWidth: 22, minHeight: 22),
        padding: const EdgeInsets.symmetric(horizontal: 6),
        decoration: BoxDecoration(
          color: scheme.primary,
          borderRadius: BorderRadius.circular(11),
        ),
        // Centres the count without filling the available space (a
        // Container `alignment` would grow to the parent's height).
        child: Center(
          widthFactor: 1,
          heightFactor: 1,
          child: Text(
            label,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: scheme.onPrimary,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ),
    );
  }
}

/// A thin notice when live updates are interrupted. It describes THIS app's
/// connection, never whether the other student is online. Hidden while
/// connected and during the very first connection attempt.
class ChatConnectionBanner extends ConsumerWidget {
  const ChatConnectionBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final connection = ref.watch(chatConnectionProvider);
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;

    final String message;
    final bool canRetry;
    switch (connection) {
      case ChatConnectionState(status: ChatConnectionStatus.connected):
      case ChatConnectionState(
        status: ChatConnectionStatus.connecting,
        errorCode: null,
      ):
        return const SizedBox.shrink();
      case ChatConnectionState(status: ChatConnectionStatus.connecting):
        message = 'Reconnecting… New messages will appear when you’re back.';
        canRetry = false;
      case ChatConnectionState(
        errorCode: ChatSocketProtocol.tooManyConnections,
      ):
        message =
            'Live chat is open on too many devices. Messages still send, '
            'but new ones may arrive late.';
        canRetry = true;
      case ChatConnectionState():
        message = 'Live updates are off. Messages still send.';
        canRetry = true;
    }
    return Material(
      key: const Key('chat.connectionBanner'),
      color: scheme.surfaceContainerHigh,
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpacing.md,
          vertical: AppSpacing.xs,
        ),
        child: Row(
          children: [
            Icon(
              Icons.wifi_off_rounded,
              size: 18,
              color: scheme.onSurfaceVariant,
            ),
            const SizedBox(width: AppSpacing.sm),
            Expanded(
              child: Semantics(
                liveRegion: true,
                child: Text(
                  message,
                  style: text.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ),
            ),
            if (canRetry)
              TextButton(
                key: const Key('chat.reconnect'),
                style: TextButton.styleFrom(minimumSize: const Size(48, 40)),
                onPressed: () =>
                    ref.read(chatConnectionProvider.notifier).reconnect(),
                child: const Text('Retry'),
              ),
          ],
        ),
      ),
    );
  }
}

/// "Message" on profiles, requests and sessions: asks the backend for the
/// conversation with [participantId] (the backend decides whether chatting is
/// allowed) and opens it. Repeated taps are ignored while it's working.
class MessageButton extends ConsumerStatefulWidget {
  const MessageButton({required this.participantId, super.key});

  final String participantId;

  @override
  ConsumerState<MessageButton> createState() => _MessageButtonState();
}

class _MessageButtonState extends ConsumerState<MessageButton> {
  bool _busy = false;

  Future<void> _open() async {
    if (_busy) return;
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    try {
      final conversation = await ref
          .read(chatRepositoryProvider)
          .openConversation(widget.participantId);
      if (!mounted) return;
      await router.push(Routes.chat(conversation.id));
    } on ApiException catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyErrorText(error))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => OutlinedButton.icon(
    onPressed: _busy ? null : _open,
    icon: _busy
        ? const SizedBox.square(
            dimension: 18,
            child: CircularProgressIndicator(strokeWidth: 2),
          )
        : const Icon(Icons.chat_bubble_outline_rounded),
    label: Text(_busy ? 'Opening chat…' : 'Message'),
  );
}
