import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/network/api_guard.dart';
import '../../auth/application/auth_controller.dart';
import '../../discovery/application/discovery_providers.dart';
import '../../discovery/data/discovery_models.dart';
import '../../profile/application/profile_providers.dart';
import '../../sessions/data/session_models.dart';
import '../data/bookings_repository.dart';
import '../data/learning_request_models.dart';

const _signedOut = ApiException(
  type: ApiErrorType.unauthorized,
  message: 'Please sign in.',
);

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
      return ref.watch(bookingsRepositoryProvider).fetchRequest(id);
    }, retry: noAutomaticRetry);

/// How many received requests are waiting for an answer (home screen badge).
final pendingReceivedCountProvider = FutureProvider.autoDispose<int>((
  ref,
) async {
  if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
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
      return ref.watch(bookingsRepositoryProvider).fetchSession(id);
    }, retry: noAutomaticRetry);

/// The next scheduled session, or null (home screen summary).
final nextSessionProvider = FutureProvider.autoDispose<LearningSession?>((
  ref,
) async {
  if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
  final page = await ref
      .watch(bookingsRepositoryProvider)
      .listSessions(SessionView.upcoming, size: 5);
  // Prefer one that hasn't ended yet; otherwise one waiting for completion.
  for (final session in page.items) {
    if (!session.hasEnded) return session;
  }
  return page.items.isEmpty ? null : page.items.first;
}, retry: noAutomaticRetry);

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
/// sees the new state immediately. (The other participant sees it when
/// their screens load or are pulled to refresh; push notifications come later.)
class BookingActions {
  BookingActions(this._ref);

  final Ref _ref;

  BookingsRepository get _repo => _ref.read(bookingsRepositoryProvider);

  Future<LearningRequest> sendRequest({
    required String recipientId,
    required String skillId,
    required SessionTimeChoice time,
    String? location,
    String? message,
  }) => _then(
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

  /// Runs the action; on success (and also on a 409, which means the data
  /// changed elsewhere) refreshes everything booking-related.
  Future<T> _then<T>(Future<T> action) async {
    try {
      final result = await action;
      refreshAll();
      return result;
    } on ApiException catch (error) {
      if (error.type == ApiErrorType.conflict) refreshAll();
      rethrow;
    }
  }

  void refreshAll() {
    _ref.invalidate(requestListProvider);
    _ref.invalidate(requestDetailProvider);
    _ref.invalidate(pendingReceivedCountProvider);
    _ref.invalidate(sessionListProvider);
    _ref.invalidate(sessionDetailProvider);
    _ref.invalidate(nextSessionProvider);
  }
}

final bookingActionsProvider = Provider<BookingActions>(BookingActions.new);
