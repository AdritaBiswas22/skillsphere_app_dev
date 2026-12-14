import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api_paths.dart';
import '../../../core/network/api_guard.dart';
import '../../../core/network/dio_client.dart';
import '../../discovery/data/discovery_models.dart';
import '../../sessions/data/session_models.dart';
import 'learning_request_models.dart';

/// Learning requests and sessions through the shared API client (token +
/// refresh). Every failure is an `ApiException` with the backend's code
/// (e.g. SESSION_CONFLICT, REQUEST_ALREADY_PENDING).
class BookingsRepository {
  BookingsRepository(this._dio);

  final Dio _dio;

  static const pageSize = 20;

  // ─────────────────────────── requests ───────────────────────────

  Future<LearningRequest> sendRequest({
    required String recipientId,
    required String skillId,
    required SessionTimeChoice time,
    String? location,
    String? message,
  }) => guardApi(() async {
    // Send request button: call the server
    // Send a POST message to the address /learning-requests
    final response = await _dio.post<Map<String, dynamic>>(
      ApiPaths.learningRequests,
      data: {
        // The data in the message
        'recipientId': recipientId,
        'skillId': skillId,
        ...time.toJson(),
        if (location != null && location.trim().isNotEmpty)
          'location': location.trim(),
        if (message != null && message.trim().isNotEmpty)
          'message': message.trim(),
      },
    );
    // Turn the answer into a LearningRequest object
    return LearningRequest.fromJson(response.data ?? const {});
  });

  Future<PageResult<LearningRequest>> listRequests(
    RequestBox box, {
    LearningRequestStatus? status,
    int page = 1,
  }) => guardApi(() async {
    final response = await _dio.get<Map<String, dynamic>>(
      box == RequestBox.received
          ? ApiPaths.receivedRequests
          : ApiPaths.sentRequests,
      queryParameters: {
        'status': ?status?.apiValue,
        'page': page,
        'pageSize': pageSize,
      },
    );
    return requestPageFromJson(response.data ?? const {});
  });

  Future<LearningRequest> fetchRequest(String id) => guardApi(() async {
    final response = await _dio.get<Map<String, dynamic>>(
      ApiPaths.learningRequest(id),
    );
    return LearningRequest.fromJson(response.data ?? const {});
  });

  /// Accepting books the session; returns it.
  Future<LearningSession> acceptRequest(String id) => guardApi(() async {
    final response = await _dio.patch<Map<String, dynamic>>(
      ApiPaths.learningRequestAction(id, 'accept'),
    );
    final body = response.data ?? const {};
    return LearningSession.fromJson(body['session'] as Map<String, dynamic>);
  });

  Future<LearningRequest> rejectRequest(String id, {String? reason}) =>
      guardApi(() async {
        final response = await _dio.patch<Map<String, dynamic>>(
          ApiPaths.learningRequestAction(id, 'reject'),
          data: {
            if (reason != null && reason.trim().isNotEmpty)
              'reason': reason.trim(),
          },
        );
        return LearningRequest.fromJson(response.data ?? const {});
      });

  Future<LearningRequest> cancelRequest(String id) => guardApi(() async {
    final response = await _dio.patch<Map<String, dynamic>>(
      ApiPaths.learningRequestAction(id, 'cancel'),
    );
    return LearningRequest.fromJson(response.data ?? const {});
  });

  // ─────────────────────────── sessions ───────────────────────────

  Future<PageResult<LearningSession>> listSessions(
    SessionView view, {
    int page = 1,
    int size = pageSize,
  }) => guardApi(() async {
    final response = await _dio.get<Map<String, dynamic>>(
      ApiPaths.sessions,
      queryParameters: {'view': view.apiValue, 'page': page, 'pageSize': size},
    );
    return sessionPageFromJson(response.data ?? const {});
  });

  Future<LearningSession> fetchSession(String id) => guardApi(() async {
    final response = await _dio.get<Map<String, dynamic>>(ApiPaths.session(id));
    return LearningSession.fromJson(response.data ?? const {});
  });

  Future<LearningSession> proposeReschedule(
    String id,
    SessionTimeChoice time,
  ) => _sessionAction(id, 'reschedule', time.toJson());

  Future<LearningSession> acceptReschedule(String id) =>
      _sessionAction(id, 'reschedule/accept');

  Future<LearningSession> declineReschedule(String id) =>
      _sessionAction(id, 'reschedule/decline');

  Future<LearningSession> withdrawReschedule(String id) =>
      _sessionAction(id, 'reschedule/withdraw');

  Future<LearningSession> cancelSession(String id, {String? reason}) =>
      _sessionAction(id, 'cancel', {
        if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
      });

  Future<LearningSession> completeSession(String id) =>
      _sessionAction(id, 'complete');

  Future<LearningSession> reportProblem(String id, {required String reason}) =>
      _sessionAction(id, 'dispute', {
        if (reason.trim().isNotEmpty) 'reason': reason.trim(),
      });

  Future<LearningSession> _sessionAction(
    String id,
    String action, [
    Map<String, Object>? body,
  ]) => guardApi(() async {
    final response = await _dio.patch<Map<String, dynamic>>(
      ApiPaths.sessionAction(id, action),
      data: body,
    );
    return LearningSession.fromJson(response.data ?? const {});
  });
}

final bookingsRepositoryProvider = Provider<BookingsRepository>(
  (ref) => BookingsRepository(ref.watch(dioProvider)),
);
