import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/network/api_guard.dart';
import '../../auth/application/auth_controller.dart';
import '../../chat/application/chat_connection.dart';
import '../../chat/data/chat_models.dart';
import '../../credits/data/credit_models.dart';
import '../../credits/data/credits_repository.dart';
import '../../discovery/application/discovery_providers.dart';
import '../../discovery/data/discovery_models.dart';
import '../../profile/application/profile_providers.dart';
import '../../reviews/data/review_models.dart';
import '../../reviews/data/reviews_repository.dart';
import '../../sessions/data/session_models.dart';
import '../data/bookings_repository.dart';
import '../data/learning_request_models.dart';

const _signedOut = ApiException(
  type: ApiErrorType.unauthorized,
  message: 'Please sign in.',
);

/// Counts changes made by other students, and reconnects (which may have missed
/// some). Every view of requests and sessions that is open loads again each
/// time. One listener for all of them, removed together with the last view.
class BookingChanges extends Notifier<int> {
  @override
  int build() {
    // Live update when a booking changes
    // The live connection, the same one as for the chat
    final connection = ref.watch(chatConnectionProvider.notifier);
    // Count up. Every open list sees this and loads again
    void changed([Object? _]) => state++;
    // Listen for “a booking has changed”
    final subscriptions = [
      connection.events
          .where((event) => event is BookingsChangedEvent)
          .listen(changed),
      // Also load again when the connection is back
      connection.connected.listen(changed),
    ];
    ref.onDispose(() {
      for (final subscription in subscriptions) {
        unawaited(subscription.cancel());
      }
    });
    return 0;
  }
}

final bookingChangesProvider =
    NotifierProvider.autoDispose<BookingChanges, int>(BookingChanges.new);

// ─────────────────────────── learning requests ───────────────────────────

typedef RequestListKey = ({RequestBox box, LearningRequestStatus? status});

/// Received or sent requests, optionally filtered by status, with paging.
class RequestListController extends PagedListController<LearningRequest> {
  RequestListController(this.key);

  final RequestListKey key;

  @override
  PagedState<LearningRequest> build() {
    if (ref.watch(currentUserIdProvider) == null) {
      return const PagedState(error: _signedOut);
    }
    ref.listen(bookingChangesProvider, (_, _) => refreshInPlace());
    Future.microtask(reload);
    return const PagedState(loading: true);
  }

  @override
  Future<PageResult<LearningRequest>> fetchPage(int page) => ref
      .read(bookingsRepositoryProvider)
      .listRequests(key.box, status: key.status, page: page);
}

final requestListProvider = NotifierProvider.autoDispose
    .family<RequestListController, PagedState<LearningRequest>, RequestListKey>(
      RequestListController.new,
    );

final requestDetailProvider = FutureProvider.autoDispose
    .family<LearningRequest, String>((ref, id) {
      if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
      ref.listen(bookingChangesProvider, (_, _) => ref.invalidateSelf());
      return ref.watch(bookingsRepositoryProvider).fetchRequest(id);
    }, retry: noAutomaticRetry);

/// How many received requests are waiting for an answer (home screen badge).
final pendingReceivedCountProvider = FutureProvider.autoDispose<int>((
  ref,
) async {
  if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
  ref.listen(bookingChangesProvider, (_, _) => ref.invalidateSelf());
  final page = await ref
      .watch(bookingsRepositoryProvider)
      .listRequests(RequestBox.received, status: LearningRequestStatus.pending);
  return page.total;
}, retry: noAutomaticRetry);

// ─────────────────────────── sessions ───────────────────────────

class SessionListController extends PagedListController<LearningSession> {
  SessionListController(this.view);

  final SessionView view;

  @override
  PagedState<LearningSession> build() {
    if (ref.watch(currentUserIdProvider) == null) {
      return const PagedState(error: _signedOut);
    }
    ref.listen(bookingChangesProvider, (_, _) => refreshInPlace());
    Future.microtask(reload);
    return const PagedState(loading: true);
  }

  @override
  Future<PageResult<LearningSession>> fetchPage(int page) =>
      ref.read(bookingsRepositoryProvider).listSessions(view, page: page);
}

final sessionListProvider = NotifierProvider.autoDispose
    .family<SessionListController, PagedState<LearningSession>, SessionView>(
      SessionListController.new,
    );

final sessionDetailProvider = FutureProvider.autoDispose
    .family<LearningSession, String>((ref, id) {
      if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
      ref.listen(bookingChangesProvider, (_, _) => ref.invalidateSelf());
      return ref.watch(bookingsRepositoryProvider).fetchSession(id);
    }, retry: noAutomaticRetry);

/// The next scheduled session, or null (home screen summary).
final nextSessionProvider = FutureProvider.autoDispose<LearningSession?>((
  ref,
) async {
  if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
  ref.listen(bookingChangesProvider, (_, _) => ref.invalidateSelf());
  final page = await ref
      .watch(bookingsRepositoryProvider)
      .listSessions(SessionView.upcoming, size: 5);
  // Prefer one that hasn't ended yet; otherwise one waiting for completion.
  for (final session in page.items) {
    if (!session.hasEnded) return session;
  }
  return page.items.isEmpty ? null : page.items.first;
}, retry: noAutomaticRetry);

// ─────────────────────────── learning credits ───────────────────────────

// Credits card: load my credits
/// My credits, or null while credits aren't launched (every session is free).
/// Kept while signed in, so later errors aren't mistaken for "not launched".
final creditsProvider = FutureProvider<Credits?>((ref) {
  // Only for a signed-in student
  if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
  // A booking has changed: load the credits again
  ref.listen(bookingChangesProvider, (_, _) => ref.invalidateSelf());
  // Ask the server for my credits
  return ref.watch(creditsRepositoryProvider).fetchCredits();
}, retry: noAutomaticRetry);

/// Whether the server has confirmed the launch of credits and reviews.
final launchedProvider = Provider.autoDispose<bool>(
  (ref) => ref.watch(creditsProvider).value != null,
);

class CreditHistoryController extends PagedListController<CreditTransaction> {
  @override
  PagedState<CreditTransaction> build() {
    if (ref.watch(currentUserIdProvider) == null) {
      return const PagedState(error: _signedOut);
    }
    ref.listen(bookingChangesProvider, (_, _) => refreshInPlace());
    Future.microtask(reload);
    return const PagedState(loading: true);
  }

  @override
  Future<PageResult<CreditTransaction>> fetchPage(int page) =>
      ref.read(creditsRepositoryProvider).history(page: page);
}

final creditHistoryProvider =
    NotifierProvider.autoDispose<
      CreditHistoryController,
      PagedState<CreditTransaction>
    >(CreditHistoryController.new);

// ─────────────────────────── reviews ───────────────────────────

/// The reviews a student received. Loaded again each time a profile is opened,
/// because writers can hide or show their own profile.
class ReceivedReviewsController extends PagedListController<Review> {
  ReceivedReviewsController(this.userId);

  final String userId;

  @override
  PagedState<Review> build() {
    if (ref.watch(currentUserIdProvider) == null) {
      return const PagedState(error: _signedOut);
    }
    Future.microtask(reload);
    return const PagedState(loading: true);
  }

  @override
  Future<PageResult<Review>> fetchPage(int page) =>
      ref.read(reviewsRepositoryProvider).received(userId, page: page);
}

final receivedReviewsProvider = NotifierProvider.autoDispose
    .family<ReceivedReviewsController, PagedState<Review>, String>(
      ReceivedReviewsController.new,
    );

/// The time zone the student plans in: their profile time zone, loaded on
/// demand (not only when the profile screen was opened before).
/// Falls back to [fallback] if the profile can't be loaded.
Future<String> plannerTimezone(WidgetRef ref, {String fallback = 'UTC'}) async {
  try {
    return (await ref.read(myProfileProvider.future)).timezone;
  } on Object {
    return fallback;
  }
}

// ─────────────────────────── actions ───────────────────────────

/// Every booking action, followed by a refresh of all views that show
/// requests or sessions (lists, details, home summaries), so the student
/// sees the new state immediately. (The other participant gets a notification,
/// and their open screens update live, see [BookingChanges].)
class BookingActions {
  BookingActions(this._ref);

  final Ref _ref;

  BookingsRepository get _repo => _ref.read(bookingsRepositoryProvider);

  // Send request button: from the screen to the repository
  // The screen calls this function
  Future<LearningRequest> sendRequest({
    required String recipientId,
    required String skillId,
    required SessionTimeChoice time,
    String? location,
    String? message,
  }) => _then(
    // _then: run it, and then refresh all lists
    // Give the data to the repository
    _repo.sendRequest(
      recipientId: recipientId,
      skillId: skillId,
      time: time,
      location: location,
      message: message,
    ),
  );

  Future<LearningSession> acceptRequest(String id) =>
      _then(_repo.acceptRequest(id));

  Future<LearningRequest> rejectRequest(String id, {String? reason}) =>
      _then(_repo.rejectRequest(id, reason: reason));

  Future<LearningRequest> cancelRequest(String id) =>
      _then(_repo.cancelRequest(id));

  Future<LearningSession> proposeReschedule(
    String id,
    SessionTimeChoice time,
  ) => _then(_repo.proposeReschedule(id, time));

  Future<LearningSession> acceptReschedule(String id) =>
      _then(_repo.acceptReschedule(id));

  Future<LearningSession> declineReschedule(String id) =>
      _then(_repo.declineReschedule(id));

  Future<LearningSession> withdrawReschedule(String id) =>
      _then(_repo.withdrawReschedule(id));

  Future<LearningSession> cancelSession(String id, {String? reason}) =>
      _then(_repo.cancelSession(id, reason: reason));

  Future<LearningSession> completeSession(String id) =>
      _then(_repo.completeSession(id));

  Future<LearningSession> reportProblem(String id, {required String reason}) =>
      _then(_repo.reportProblem(id, reason: reason));

  Future<void> review(
    String sessionId, {
    required int rating,
    required String comment,
  }) => _then(
    _ref
        .read(reviewsRepositoryProvider)
        .submit(sessionId, rating: rating, comment: comment),
  );

  // All booking buttons: this runs after every button
  /// Runs the action; on success (and also on a 409, which means the data
  /// changed elsewhere) refreshes everything booking-related.
  Future<T> _then<T>(Future<T> action) async {
    try {
      // Wait for the answer of the server
      final result = await action;
      // Success: load all lists again
      refreshAll();
      return result;
    } on ApiException catch (error) {
      // Somebody changed it before me (409): also load again
      if (error.type == ApiErrorType.conflict) refreshAll();
      // Give the error to the screen, so the screen can show it
      rethrow;
    }
  }

  // All booking buttons: load the lists again
  // After every booking button this function runs
  void refreshAll() {
    // “invalidate” means: this data is old, load it again
    _ref.invalidate(requestListProvider);
    _ref.invalidate(requestDetailProvider);
    _ref.invalidate(pendingReceivedCountProvider);
    _ref.invalidate(sessionListProvider);
    // The session page
    _ref.invalidate(sessionDetailProvider);
    _ref.invalidate(nextSessionProvider);
    // The credits
    _ref.invalidate(creditsProvider);
    _ref.invalidate(creditHistoryProvider);
    _ref.invalidate(receivedReviewsProvider);
  }
}

final bookingActionsProvider = Provider<BookingActions>(BookingActions.new);
