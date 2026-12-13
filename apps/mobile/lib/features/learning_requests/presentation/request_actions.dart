import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/utils/date_time_format.dart';
import '../../credits/data/credit_models.dart';
import '../../sessions/presentation/widgets/booking_widgets.dart';
import '../application/booking_providers.dart';
import '../data/learning_request_models.dart';

/// Accept, decline and cancel, with confirmations and clear feedback.
/// Shared by the request list and the request details screen.
abstract final class RequestActionFlows {
  /// Accepting books the session; on success opens it.
  static Future<void> accept(
    BuildContext context,
    WidgetRef ref,
    LearningRequest request,
  ) async {
    final confirmed = await confirmBookingAction(
      context,
      title: 'Accept and book?',
      message:
          'This books a ${request.skill.name} session with ${request.requester.displayName} on '
          '${BookingFormat.range(context, request.proposedStartsAt, request.proposedEndsAt)}. '
          'It will appear in both of your sessions.'
          '${request.creditCost == 0 ? '' : ' ${request.requester.displayName} pays ${formatCredits(request.creditCost)}, '
                    'which stay held until the session is completed.'}',
      confirmLabel: 'Accept',
      confirmKey: const Key('acceptRequest.confirm'),
    );
    if (!confirmed || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    try {
      final session = await ref
          .read(bookingActionsProvider)
          .acceptRequest(request.id);
      messenger.showSnackBar(const SnackBar(content: Text('Session booked.')));
      router.push(Routes.session(session.id));
    } on ApiException catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyErrorText(error))));
    }
  }

  static Future<void> reject(
    BuildContext context,
    WidgetRef ref,
    LearningRequest request,
  ) async {
    final reason = await askOptionalReason(
      context,
      title: 'Decline this request?',
      message: '${request.requester.displayName} will see that you declined.',
      confirmLabel: 'Decline',
      fieldKey: const Key('rejectRequest.reason'),
      confirmKey: const Key('rejectRequest.confirm'),
    );
    if (reason == null || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref
          .read(bookingActionsProvider)
          .rejectRequest(request.id, reason: reason);
      messenger.showSnackBar(
        const SnackBar(content: Text('Request declined.')),
      );
    } on ApiException catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyErrorText(error))));
    }
  }

  static Future<void> cancel(
    BuildContext context,
    WidgetRef ref,
    LearningRequest request,
  ) async {
    final confirmed = await confirmBookingAction(
      context,
      title: 'Cancel this request?',
      message:
          '${request.recipient.displayName} will no longer be able to accept it.',
      confirmLabel: 'Cancel request',
      confirmKey: const Key('cancelRequest.confirm'),
      destructive: true,
    );
    if (!confirmed || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(bookingActionsProvider).cancelRequest(request.id);
      messenger.showSnackBar(
        const SnackBar(content: Text('Request cancelled.')),
      );
    } on ApiException catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyErrorText(error))));
    }
  }
}
