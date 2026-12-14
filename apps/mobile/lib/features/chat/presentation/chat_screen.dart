import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/clock.dart';
import '../../../core/utils/date_time_format.dart';
import '../../../shared/widgets/async_views.dart';
import '../../../shared/widgets/student_avatar.dart';
import '../../auth/application/auth_controller.dart';
import '../application/chat_thread_controller.dart';
import '../data/chat_models.dart';
import 'chat_format.dart';
import 'widgets/chat_widgets.dart';

/// The backend's explanation for read-only conversations (same wording as
/// ChatErrors.readOnly in the API), used until a send returns its own message.
const readOnlyExplanation =
    'This conversation is read-only: you no longer share an active learning '
    'request or session.';

/// One conversation. All state and actions live in [chatThreadProvider];
/// this screen only shows it and forwards taps.
class ChatScreen extends ConsumerWidget {
  const ChatScreen({required this.conversationId, super.key});

  final String conversationId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(chatThreadProvider(conversationId));
    final controller = ref.read(chatThreadProvider(conversationId).notifier);
    final participant = state.conversation?.participant;

    final Widget body;
    if (state.loading) {
      body = const LoadingView();
    } else if (state.error case final ApiException error) {
      body = error.type == ApiErrorType.notFound
          ? const _Unavailable()
          : ErrorRetryView(
              title: "Couldn't load this conversation",
              message: friendlyErrorText(error),
              onRetry: controller.retryLoad,
            );
    } else {
      body = Column(
        children: [
          Expanded(
            child: state.isEmpty
                ? _SayHello(name: participant?.displayName ?? 'them')
                : _MessageList(conversationId: conversationId, state: state),
          ),
          if (state.canSend)
            _Composer(conversationId: conversationId)
          else
            _ReadOnlyNotice(state: state),
        ],
      );
    }

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: participant == null
            ? const Text('Chat')
            : InkWell(
                key: const Key('chat.header'),
                borderRadius: BorderRadius.circular(AppRadius.field),
                onTap: () => context.push(Routes.student(participant.userId)),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: AppSpacing.xs),
                  child: Row(
                    children: [
                      StudentAvatar(
                        name: participant.displayName,
                        imageUrl: participant.avatarUrl,
                        radius: 18,
                      ),
                      const SizedBox(width: AppSpacing.sm + AppSpacing.xs),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              participant.displayName,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.titleMedium,
                            ),
                            if (participant.university?.name case final uni?)
                              Text(
                                uni,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.bodySmall
                                    ?.copyWith(
                                      color: Theme.of(context)
                                          .colorScheme
                                          .onSurfaceVariant,
                                    ),
                              ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
      ),
      body: SafeArea(
        child: Column(
          children: [
            const ChatConnectionBanner(),
            Expanded(child: body),
          ],
        ),
      ),
    );
  }
}

// ─────────────────────────────── message list ───────────────────────────────

sealed class _Entry {
  const _Entry();
}

final class _DayEntry extends _Entry {
  const _DayEntry(this.instant);
  final DateTime instant;
}

final class _MessageEntry extends _Entry {
  const _MessageEntry(this.message, {required this.grouped});
  final ChatMessage message;

  /// Same sender as the previous bubble, shortly after: drawn closer to it.
  final bool grouped;
}

final class _PendingEntry extends _Entry {
  const _PendingEntry(this.pending);
  final PendingMessage pending;
}

/// Chronological entries: day separators, confirmed messages (seq order),
/// then this device's unconfirmed messages.
List<_Entry> _entries(ChatThreadState state, String? me) {
  final entries = <_Entry>[];
  DateTime? lastTime;
  String? lastSender;
  void dayIfNeeded(DateTime time) {
    final previous = lastTime;
    if (previous == null || !ChatFormat.sameDay(previous, time)) {
      entries.add(_DayEntry(time));
      lastSender = null;
    }
  }

  for (final message in state.messages) {
    dayIfNeeded(message.createdAt);
    final grouped =
        lastSender == message.senderId &&
        message.createdAt.difference(lastTime!).inMinutes < 5;
    entries.add(_MessageEntry(message, grouped: grouped));
    lastTime = message.createdAt;
    lastSender = message.senderId;
  }
  for (final pending in state.pending) {
    dayIfNeeded(pending.createdAt);
    entries.add(_PendingEntry(pending));
    lastTime = pending.createdAt;
    lastSender = me;
  }
  return entries;
}

class _MessageList extends ConsumerWidget {
  const _MessageList({required this.conversationId, required this.state});

  final String conversationId;
  final ChatThreadState state;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final me = ref.watch(currentUserIdProvider);
    final now = ref.watch(clockProvider)();
    final controller = ref.read(chatThreadProvider(conversationId).notifier);
    final entries = _entries(state, me).reversed.toList();
    final showOlder =
        state.hasOlder || state.loadingOlder || state.olderError != null;

    return NotificationListener<ScrollNotification>(
      onNotification: (notification) {
        // reverse: true, so the oldest messages are at the max scroll extent.
        final metrics = notification.metrics;
        if (notification is ScrollUpdateNotification &&
            metrics.pixels >= metrics.maxScrollExtent - 200) {
          unawaited(controller.loadOlder());
        }
        return false;
      },
      child: ListView.builder(
        key: const Key('chat.messages'),
        reverse:
            true, // newest at the bottom, stays there when the keyboard opens
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpacing.md,
          vertical: AppSpacing.sm,
        ),
        itemCount: entries.length + (showOlder ? 1 : 0),
        itemBuilder: (context, index) {
          if (index == entries.length) {
            return _OlderMessages(state: state, onLoad: controller.loadOlder);
          }
          return ReadableWidth(
            child: switch (entries[index]) {
              _DayEntry(:final instant) => _DaySeparator(
                label: ChatFormat.dayLabel(context, instant, now),
              ),
              _MessageEntry(:final message, :final grouped) => MessageBubble(
                key: Key('message.${message.seq}'),
                body: message.body,
                time: message.createdAt,
                mine: message.senderId == me,
                status: state.statusOf(message, me),
                grouped: grouped,
              ),
              _PendingEntry(:final pending) => PendingBubble(
                key: Key('pending.${pending.clientMessageId}'),
                pending: pending,
                onRetry: () => controller.retry(pending.clientMessageId),
                onDiscard: () => controller.discard(pending.clientMessageId),
              ),
            },
          );
        },
      ),
    );
  }
}

class _OlderMessages extends StatelessWidget {
  const _OlderMessages({required this.state, required this.onLoad});

  final ChatThreadState state;
  final Future<void> Function() onLoad;

  @override
  Widget build(BuildContext context) {
    final Widget child;
    if (state.loadingOlder) {
      child = const SizedBox.square(
        dimension: 24,
        child: CircularProgressIndicator(
          strokeWidth: 2,
          semanticsLabel: 'Loading older messages',
        ),
      );
    } else if (state.olderError != null) {
      child = TextButton.icon(
        key: const Key('chat.olderRetry'),
        onPressed: onLoad,
        icon: const Icon(Icons.refresh_rounded),
        label: const Text("Couldn't load older messages. Try again"),
      );
    } else {
      child = TextButton(
        key: const Key('chat.loadOlder'),
        onPressed: onLoad,
        child: const Text('Load older messages'),
      );
    }
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
      child: Center(child: child),
    );
  }
}

class _DaySeparator extends StatelessWidget {
  const _DaySeparator({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.md),
      child: Center(
        child: Container(
          padding: const EdgeInsets.symmetric(
            horizontal: AppSpacing.sm + AppSpacing.xs,
            vertical: AppSpacing.xs,
          ),
          decoration: BoxDecoration(
            color: scheme.surfaceContainerHigh,
            borderRadius: BorderRadius.circular(AppRadius.field),
          ),
          child: Text(
            label,
            style: Theme.of(context).textTheme.labelSmall
                ?.copyWith(color: scheme.onSurfaceVariant),
          ),
        ),
      ),
    );
  }
}

// ─────────────────────────────── bubbles ───────────────────────────────

/// A confirmed message. Mine on the right in the brand colour, theirs on the
/// left; time in local time; Sent / Seen under my messages.
class MessageBubble extends StatelessWidget {
  const MessageBubble({
    required this.body,
    required this.time,
    required this.mine,
    this.status,
    this.grouped = false,
    this.footer,
    this.tone,
    super.key,
  });

  final String body;
  final DateTime time;
  final bool mine;
  final MessageStatus? status;
  final bool grouped;

  /// Replaces the time/status line (pending and failed bubbles).
  final Widget? footer;

  /// Background override (failed bubbles).
  final Color? tone;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final background =
        tone ?? (mine ? scheme.primary : scheme.surfaceContainerHighest);
    final foreground = tone != null
        ? scheme.onErrorContainer
        : (mine ? scheme.onPrimary : scheme.onSurface);
    const radius = Radius.circular(18);
    const tail = Radius.circular(6);

    return Padding(
      padding: EdgeInsets.only(top: grouped ? 2 : AppSpacing.sm),
      child: Align(
        alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxWidth: MediaQuery.sizeOf(context).width * 0.78,
          ),
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: background,
              borderRadius: BorderRadius.only(
                topLeft: radius,
                topRight: radius,
                bottomLeft: mine ? radius : tail,
                bottomRight: mine ? tail : radius,
              ),
            ),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 6),
              child: Column(
                crossAxisAlignment: mine
                    ? CrossAxisAlignment.end
                    : CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    body,
                    style: text.bodyLarge?.copyWith(color: foreground),
                  ),
                  const SizedBox(height: 2),
                  footer ??
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            BookingFormat.time(context, time),
                            style: text.labelSmall?.copyWith(
                              color: foreground.withValues(alpha: 0.75),
                            ),
                          ),
                          // Sent tick and Seen ticks
                          // Only under my own messages
                          if (status != null) ...[
                            const SizedBox(width: AppSpacing.xs),
                            Icon(
                              status == MessageStatus.seen
                                  // Seen: two ticks
                                  ? Icons.done_all_rounded
                                  // Sent: one tick
                                  : Icons.done_rounded,
                              size: 15,
                              color: foreground.withValues(alpha: 0.85),
                              // The word for a screen reader
                              semanticLabel: status == MessageStatus.seen
                                  ? 'Seen'
                                  : 'Sent',
                            ),
                          ],
                        ],
                      ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A message typed here that the server has not confirmed: "Sending…", or
/// "Not sent" with Retry (same clientMessageId) and Delete.
class PendingBubble extends StatelessWidget {
  const PendingBubble({
    required this.pending,
    required this.onRetry,
    required this.onDiscard,
    super.key,
  });

  final PendingMessage pending;
  final VoidCallback onRetry;
  final VoidCallback onDiscard;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final failed = pending.status == PendingStatus.failed;
    if (!failed) {
      return Opacity(
        opacity: 0.7,
        child: MessageBubble(
          body: pending.body,
          time: pending.createdAt,
          mine: true,
          footer: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.schedule_rounded,
                size: 14,
                color: scheme.onPrimary,
                semanticLabel: 'Sending',
              ),
              const SizedBox(width: AppSpacing.xs),
              Text(
                'Sending…',
                style: text.labelSmall?.copyWith(color: scheme.onPrimary),
              ),
            ],
          ),
        ),
      );
    }
    final reason = pending.error == null
        ? 'Not sent.'
        : 'Not sent. ${friendlyErrorText(pending.error!)}';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        MessageBubble(
          body: pending.body,
          time: pending.createdAt,
          mine: true,
          tone: scheme.errorContainer,
          footer: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.error_outline_rounded,
                size: 15,
                color: scheme.onErrorContainer,
              ),
              const SizedBox(width: AppSpacing.xs),
              Flexible(
                child: Text(
                  reason,
                  key: const Key('pending.reason'),
                  style: text.labelSmall?.copyWith(
                    color: scheme.onErrorContainer,
                  ),
                ),
              ),
            ],
          ),
        ),
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            // Retry button and Delete button of a message
            // Delete: remove it from the screen
            TextButton(
              key: const Key('pending.discard'),
              style: TextButton.styleFrom(minimumSize: const Size(48, 40)),
              onPressed: onDiscard,
              child: const Text('Delete'),
            ),
            // Retry, only if it can help
            if (pending.retryable)
              TextButton.icon(
                key: const Key('pending.retry'),
                style: TextButton.styleFrom(minimumSize: const Size(48, 40)),
                onPressed: onRetry,
                icon: const Icon(Icons.refresh_rounded, size: 18),
                label: const Text('Retry'),
              ),
          ],
        ),
      ],
    );
  }
}

// ─────────────────────────────── composer ───────────────────────────────

class _Composer extends ConsumerStatefulWidget {
  const _Composer({required this.conversationId});

  final String conversationId;

  @override
  ConsumerState<_Composer> createState() => _ComposerState();
}

class _ComposerState extends ConsumerState<_Composer> {
  final _text = TextEditingController();

  @override
  void initState() {
    super.initState();
    _text.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  // Send message button: what it does
  void _send() {
    final provider = chatThreadProvider(widget.conversationId);
    final before = ref.read(provider).pending.length;
    // Give the text to the controller
    unawaited(ref.read(provider.notifier).send(_text.text));
    // send() adds the pending bubble synchronously when it accepts the
    // message; only then is the typed text cleared.
    // Message accepted: empty the text field
    if (ref.read(provider).pending.length > before) _text.clear();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    // Send message button: check the text
    // Cut empty spaces at the start and the end
    final trimmed = _text.text.trim();
    final length = ChatFormat.length(trimmed);
    // More than 2,000 characters is too long
    final tooLong = length > ChatFormat.maxLength;
    // The button works only with a good text
    final canSend = trimmed.isNotEmpty && !tooLong;
    return Material(
      color: scheme.surface,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(
          AppSpacing.md,
          AppSpacing.sm,
          AppSpacing.sm,
          AppSpacing.sm,
        ),
        child: ReadableWidth(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                // Message text field and Send message button
                // The text field
                child: TextField(
                  key: const Key('chat.input'),
                  controller: _text,
                  minLines: 1,
                  maxLines: 5,
                  keyboardType: TextInputType.multiline,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(
                    hintText: 'Message',
                    isDense: true,
                    errorText: tooLong
                        ? 'Messages can be at most 2,000 characters ($length).'
                        : null,
                    counterText: !tooLong && length >= 1800
                        ? '$length / ${ChatFormat.maxLength}'
                        : null,
                  ),
                ),
              ),
              const SizedBox(width: AppSpacing.sm),
              Padding(
                padding: const EdgeInsets.only(bottom: 2),
                // The round Send button
                child: IconButton.filled(
                  key: const Key('chat.send'),
                  tooltip: 'Send',
                  // Empty text: the button is grey and off
                  onPressed: canSend ? _send : null,
                  icon: const Icon(Icons.send_rounded),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ReadOnlyNotice extends StatelessWidget {
  const _ReadOnlyNotice({required this.state});

  final ChatThreadState state;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    // Prefer the server's own words when a send was refused as read-only.
    String message = readOnlyExplanation;
    for (final pending in state.pending.reversed) {
      if (pending.error?.code == 'CONVERSATION_READ_ONLY') {
        message = pending.error!.message;
        break;
      }
    }
    return Material(
      key: const Key('chat.readOnly'),
      color: scheme.surfaceContainerLow,
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.md),
        child: Row(
          children: [
            Icon(Icons.lock_outline_rounded, color: scheme.onSurfaceVariant),
            const SizedBox(width: AppSpacing.sm + AppSpacing.xs),
            Expanded(
              child: Text(
                message,
                style: Theme.of(context).textTheme.bodyMedium
                    ?.copyWith(color: scheme.onSurfaceVariant),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SayHello extends StatelessWidget {
  const _SayHello({required this.name});

  final String name;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    return Center(
      key: const Key('chat.empty'),
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(AppSpacing.xl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.waving_hand_outlined, size: 48, color: scheme.primary),
            const SizedBox(height: AppSpacing.md),
            Text(
              'Say hello to $name',
              style: text.titleLarge,
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: AppSpacing.sm),
            Text(
              'Plan your session, share links or ask a question. '
              'Only the two of you can see these messages.',
              style: text.bodyMedium?.copyWith(color: scheme.onSurfaceVariant),
              textAlign: TextAlign.center,
            ),
          ],
        ),
      ),
    );
  }
}

class _Unavailable extends StatelessWidget {
  const _Unavailable();

  @override
  Widget build(BuildContext context) => Center(
    key: const Key('chat.unavailable'),
    child: Padding(
      padding: const EdgeInsets.all(AppSpacing.xl),
      child: Text(
        'This conversation isn’t available.',
        style: Theme.of(context).textTheme.titleMedium,
        textAlign: TextAlign.center,
      ),
    ),
  );
}
