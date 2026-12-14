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
    // Accept and book button: open the confirm window
    // Open the confirm window
    final confirmed = await confirmBookingAction(
      context,
      // The title
      title: 'Accept and book?',
      message:
          // The text: who, which skill and when
          'This books a ${request.skill.name} session with ${request.requester.displayName} on '
          '${BookingFormat.range(context, request.proposedStartsAt, request.proposedEndsAt)}. '
          'It will appear in both of your sessions.'
          // Show the price only if the session is not free
          '${request.creditCost == 0 ? '' : ' ${request.requester.displayName} pays ${formatCredits(request.creditCost)}, '
                    'which stay held until the session is completed.'}',
      // The text on the button
      confirmLabel: 'Accept',
      confirmKey: const Key('acceptRequest.confirm'),
    );
    // Back: stop here
    if (!confirmed || !context.mounted) return;
    // Accept and book button: book it and open the session
    // Remember the message bar and the router
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    try {
      // Send “accept” and wait for the new session
      final session = await ref
          .read(bookingActionsProvider)
          .acceptRequest(request.id);
      // It worked: show “Session booked.”
      messenger.showSnackBar(const SnackBar(content: Text('Session booked.')));
      // Open the page of the new session
      router.push(Routes.session(session.id));
    } on ApiException catch (error) {
      // It did not work, for example not enough credits: show the error
      messenger.showSnackBar(SnackBar(content: Text(friendlyErrorText(error))));
    }
  }

  static Future<void> reject(
    BuildContext context,
    WidgetRef ref,
    LearningRequest request,
  ) async {
    // Decline button: what it does
    // Open the window with a text field
    final reason = await askOptionalReason(
      context,
      title: 'Decline this request?',
      message: '${request.requester.displayName} will see that you declined.',
      confirmLabel: 'Decline',
      fieldKey: const Key('rejectRequest.reason'),
      confirmKey: const Key('rejectRequest.confirm'),
    );
    // Back: stop here
    if (reason == null || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      // Send “decline” and the reason
      await ref
          .read(bookingActionsProvider)
          .rejectRequest(request.id, reason: reason);
      // It worked: show “Request declined.”
      messenger.showSnackBar(
        const SnackBar(content: Text('Request declined.')),
      );
    } on ApiException catch (error) {
      // It did not work: show the error in simple words
      messenger.showSnackBar(SnackBar(content: Text(friendlyErrorText(error))));
    }
  }

  static Future<void> cancel(
    BuildContext context,
    WidgetRef ref,
    LearningRequest request,
  ) async {
    // Cancel request button: what it does
    // Ask first with the same confirm window
    final confirmed = await confirmBookingAction(
      context,
      title: 'Cancel this request?',
      message:
          '${request.recipient.displayName} will no longer be able to accept it.',
      confirmLabel: 'Cancel request',
      confirmKey: const Key('cancelRequest.confirm'),
      // destructive makes the button red
      destructive: true,
    );
    // Back: stop here
    if (!confirmed || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      // Send “cancel” to the server
      await ref.read(bookingActionsProvider).cancelRequest(request.id);
      // Show the small message
      messenger.showSnackBar(
        const SnackBar(content: Text('Request cancelled.')),
      );
    } on ApiException catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyErrorText(error))));
    }
  }
}
