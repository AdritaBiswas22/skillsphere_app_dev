import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/clock.dart';
import '../../../shared/widgets/async_views.dart';
import '../../../shared/widgets/student_avatar.dart';
import '../../auth/application/auth_controller.dart';
import '../../discovery/presentation/widgets/paged_list_footer.dart';
import '../application/conversations_controller.dart';
import '../data/chat_models.dart';
import 'chat_format.dart';
import 'widgets/chat_widgets.dart';

/// My conversations, most recent first. Everything comes from
/// [conversationsProvider] (paging + live updates); this screen only shows it.
class ConversationsScreen extends ConsumerWidget {
  const ConversationsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(conversationsProvider);
    final controller = ref.read(conversationsProvider.notifier);

    final Widget body;
    if (state.loading && state.items.isEmpty) {
      body = const LoadingView();
    } else if (state.error != null && state.items.isEmpty) {
      body = ErrorRetryView(
        title: "Couldn't load your messages",
        message: friendlyErrorText(state.error!),
        onRetry: controller.reload,
      );
    } else {
      body = RefreshIndicator(
        onRefresh: () => refreshQuietly(controller.reload()),
        child: state.items.isEmpty
            ? const _NoConversations()
            : NotificationListener<ScrollNotification>(
                onNotification: (n) => loadMoreOnScroll(n, controller.loadMore),
                child: ListView.separated(
                  key: const Key('conversations.list'),
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
                  itemCount: state.items.length + 1,
                  separatorBuilder: (_, index) => index < state.items.length - 1
                      ? const Divider(height: 1, indent: 76)
                      : const SizedBox.shrink(),
                  itemBuilder: (context, index) => index == state.items.length
                      ? PagedListFooter(
                          state: state,
                          onLoadMore: controller.loadMore,
                          noun: 'conversation',
                        )
                      : ReadableWidth(
                          child: ConversationTile(
                            conversation: state.items[index],
                          ),
                        ),
                ),
              ),
      );
    }

    return Scaffold(
      appBar: AppBar(title: const Text('Messages')),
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

class _NoConversations extends StatelessWidget {
  const _NoConversations();

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    // Scrollable, so pull-to-refresh also works on the empty state.
    return ListView(
      key: const Key('conversations.empty'),
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(AppSpacing.xl),
      children: [
        const SizedBox(height: AppSpacing.xl),
        Icon(Icons.forum_outlined, size: 56, color: scheme.onSurfaceVariant),
        const SizedBox(height: AppSpacing.md),
        Text(
          'No conversations yet',
          style: text.titleLarge,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: AppSpacing.sm),
        Text(
          'Start one with “Message” on a learning request, a session or a '
          'student’s profile.',
          style: text.bodyMedium?.copyWith(color: scheme.onSurfaceVariant),
          textAlign: TextAlign.center,
        ),
      ],
    );
  }
}

/// One row: avatar, name, last message preview, time and unread count.
class ConversationTile extends ConsumerWidget {
  const ConversationTile({required this.conversation, super.key});

  final Conversation conversation;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final me = ref.watch(currentUserIdProvider);
    final now = ref.watch(clockProvider)();
    // Conversation in the list
    // The last message of this conversation
    final last = conversation.lastMessage;
    // Are there unread messages? Then the text is bold
    final unread = conversation.unreadCount > 0;
    final name = conversation.participant.displayName;

    // The preview text. My own message starts with “You:”
    final preview = last == null
        ? 'No messages yet'
        : last.senderId == me
        ? 'You: ${last.body}'
        : last.body;
    final when = conversation.lastMessageAt ?? last?.createdAt;

    return InkWell(
      key: Key('conversation.${conversation.id}'),
      // On tap: open this chat
      onTap: () => context.push(Routes.chat(conversation.id)),
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpacing.md,
          vertical: AppSpacing.sm + AppSpacing.xs,
        ),
        child: Row(
          children: [
            StudentAvatar(
              name: name,
              imageUrl: conversation.participant.avatarUrl,
              radius: 24,
            ),
            const SizedBox(width: AppSpacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: text.titleMedium?.copyWith(
                            fontWeight: unread ? FontWeight.w700 : null,
                          ),
                        ),
                      ),
                      if (when != null) ...[
                        const SizedBox(width: AppSpacing.sm),
                        Text(
                          ChatFormat.listTime(context, when, now),
                          style: text.bodySmall?.copyWith(
                            color: unread
                                ? scheme.primary
                                : scheme.onSurfaceVariant,
                          ),
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 2),
                  Row(
                    children: [
                      if (!conversation.canSend) ...[
                        Icon(
                          Icons.lock_outline_rounded,
                          size: 14,
                          color: scheme.onSurfaceVariant,
                          semanticLabel: 'Read-only',
                        ),
                        const SizedBox(width: AppSpacing.xs),
                      ],
                      Expanded(
                        child: Text(
                          preview,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: text.bodyMedium?.copyWith(
                            color: unread
                                ? scheme.onSurface
                                : scheme.onSurfaceVariant,
                            fontWeight: unread ? FontWeight.w600 : null,
                          ),
                        ),
                      ),
                      if (unread) ...[
                        const SizedBox(width: AppSpacing.sm),
                        UnreadBadge(
                          key: Key('conversation.${conversation.id}.unread'),
                          count: conversation.unreadCount,
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
