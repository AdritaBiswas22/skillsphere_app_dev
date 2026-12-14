import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/date_time_format.dart';
import '../../../shared/widgets/async_views.dart';
import '../../discovery/presentation/widgets/paged_list_footer.dart';
import '../../learning_requests/application/booking_providers.dart';
import '../data/credit_models.dart';

/// Every change of my learning credits, newest first.
class CreditHistoryScreen extends ConsumerWidget {
  const CreditHistoryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(creditHistoryProvider);
    final controller = ref.read(creditHistoryProvider.notifier);
    final error = state.error;

    final Widget body;
    if (state.loading && state.items.isEmpty) {
      body = const LoadingView();
    } else if (error is ApiException && error.type == ApiErrorType.notFound) {
      body = const _Message('Learning credits aren’t available yet.');
    } else if (error != null && state.items.isEmpty) {
      body = ErrorRetryView(
        title: "Couldn't load your credit history",
        message: friendlyErrorText(error),
        onRetry: controller.reload,
      );
    } else if (state.items.isEmpty) {
      body = const _Message('No credit changes yet.');
    } else {
      body = RefreshIndicator(
        onRefresh: () => refreshQuietly(controller.reload()),
        child: NotificationListener<ScrollNotification>(
          onNotification: (n) => loadMoreOnScroll(n, controller.loadMore),
          child: ListView.builder(
            physics: const AlwaysScrollableScrollPhysics(),
            itemCount: state.items.length + 1,
            itemBuilder: (context, index) => index == state.items.length
                ? PagedListFooter(
                    state: state,
                    onLoadMore: controller.loadMore,
                    noun: 'change',
                  )
                : ReadableWidth(child: _TransactionTile(state.items[index])),
          ),
        ),
      );
    }
    return Scaffold(
      appBar: AppBar(title: const Text('Credit history')),
      body: SafeArea(child: body),
    );
  }
}

class _Message extends StatelessWidget {
  const _Message(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(AppSpacing.lg),
      child: Text(
        text,
        key: const Key('creditHistory.message'),
        textAlign: TextAlign.center,
      ),
    ),
  );
}

class _TransactionTile extends StatelessWidget {
  const _TransactionTile(this.transaction);

  final CreditTransaction transaction;

  static IconData _icon(CreditTransactionType type) => switch (type) {
    CreditTransactionType.initialGrant => Icons.card_giftcard_rounded,
    CreditTransactionType.reservation => Icons.lock_clock_outlined,
    CreditTransactionType.release => Icons.lock_open_rounded,
    CreditTransactionType.refund => Icons.undo_rounded,
    CreditTransactionType.settlement => Icons.check_circle_outline_rounded,
    CreditTransactionType.transfer => Icons.school_outlined,
    CreditTransactionType.other => Icons.toll_outlined,
  };

  @override
  Widget build(BuildContext context) {
    final t = transaction;
    final scheme = Theme.of(context).colorScheme;
    // Credit history: plus or minus
    // Paying the teacher takes credits that were already held, so the
    // available credits don't change a second time.
    // Paid from the held credits?
    final fromHeld = t.availableChange == 0;
    // Then show the change of the held number
    final change = fromHeld ? t.heldChange : t.availableChange;
    // Plus or minus in front of the number
    final amount = '${change > 0 ? '+' : '−'}${formatAmount(change.abs())}';
    // Credit history: one line
    return ListTile(
      key: Key('credit.${t.id}'),
      // The icon for this kind of change
      leading: Icon(_icon(t.type), color: scheme.onSurfaceVariant),
      // The name of this change
      title: Text(t.type.label),
      subtitle: Text(
        [
          ?t.skillName,
          '${MaterialLocalizations.of(context).formatShortDate(t.createdAt.toLocal())}, '
              '${BookingFormat.time(context, t.createdAt)}',
        ].join(' · '),
      ),
      trailing: Text(
        // The number on the right
        fromHeld ? '$amount held' : amount,
        style: Theme.of(context).textTheme.titleMedium?.copyWith(
          // Plus is coloured
          color: change > 0 ? scheme.primary : scheme.onSurface,
          fontWeight: FontWeight.w600,
        ),
      ),
      // Starting credits have no session, so no tap
      onTap: t.sessionId == null
          ? null
          // On tap: open the session of this change
          : () => context.push(Routes.session(t.sessionId!)),
    );
  }
}
