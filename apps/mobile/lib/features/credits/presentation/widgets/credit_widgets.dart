import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../../core/router/app_router.dart';
import '../../../../core/theme/app_theme.dart';
import '../../../../shared/widgets/feedback.dart';
import '../../../learning_requests/application/booking_providers.dart';
import '../../data/credit_models.dart';

/// Shows [builder] only when the server confirmed that credits are launched.
/// Until then there is nothing to see, because every session is free.
class CreditsGate extends ConsumerWidget {
  const CreditsGate({required this.builder, super.key});

  final Widget Function(BuildContext context, Credits credits) builder;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final credits = ref.watch(creditsProvider);
    return credits.when(
      data: (value) =>
          value == null ? const SizedBox.shrink() : builder(context, value),
      // A value from before the error means that credits are launched.
      error: (_, _) => credits.value == null
          ? const SizedBox.shrink()
          : StatusBanner(
              key: const Key('credits.error'),
              message: "Couldn't load your learning credits.",
              action: TextButton(
                key: const Key('credits.retry'),
                onPressed: () => ref.invalidate(creditsProvider),
                child: const Text('Try again'),
              ),
            ),
      loading: () => const SizedBox.shrink(),
    );
  }
}

/// Available and held credits, with a link to the history ("My profile").
class CreditSummary extends StatelessWidget {
  const CreditSummary({super.key});

  // Credits card and Credit history button
  @override
  // Show the card only when credits are available
  Widget build(BuildContext context) => CreditsGate(
    builder: (context, credits) => Card(
      key: const Key('credits.summary'),
      elevation: 0,
      color: Theme.of(context).colorScheme.surfaceContainerLow,
      margin: const EdgeInsets.only(top: AppSpacing.md),
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.md),
        child: Column(
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  // The first number: I can spend these
                  child: _Amount(
                    credits.available,
                    'Available credits',
                    'You can spend these',
                  ),
                ),
                const SizedBox(width: AppSpacing.md),
                Expanded(
                  // The second number: reserved for booked sessions
                  child: _Amount(
                    credits.held,
                    'Held credits',
                    'Reserved for booked sessions',
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.sm),
            // The button below the numbers
            TextButton.icon(
              key: const Key('credits.history'),
              // On tap: open the history
              onPressed: () => context.push(Routes.creditHistory),
              icon: const Icon(Icons.history_rounded),
              label: const Text('Credit history'),
            ),
          ],
        ),
      ),
    ),
  );
}

class _Amount extends StatelessWidget {
  const _Amount(this.amount, this.label, this.hint);

  final num amount;
  final String label;
  final String hint;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return MergeSemantics(
      child: Column(
        children: [
          Text(formatAmount(amount), style: text.headlineMedium),
          Text(label, style: text.titleSmall, textAlign: TextAlign.center),
          Text(
            hint,
            style: text.bodySmall?.copyWith(
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
            textAlign: TextAlign.center,
          ),
        ],
      ),
    );
  }
}

/// Warns the learner when [amount] is more than their available credits.
class NotEnoughCreditsWarning extends StatelessWidget {
  const NotEnoughCreditsWarning({required this.amount, super.key});

  final num amount;

  @override
  Widget build(BuildContext context) {
    if (amount <= 0) return const SizedBox.shrink();
    return CreditsGate(
      builder: (context, credits) => amount <= credits.available
          ? const SizedBox.shrink()
          : Padding(
              padding: const EdgeInsets.only(top: AppSpacing.sm),
              child: StatusBanner(
                key: const Key('credits.notEnough'),
                message:
                    'Not enough credits: this needs ${formatAmount(amount)} available, '
                    'and you have ${formatAmount(credits.available)}. '
                    'It can only be accepted once you have enough.',
              ),
            ),
    );
  }
}
