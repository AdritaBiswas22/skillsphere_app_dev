import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api_paths.dart';
import '../../../core/network/api_guard.dart';
import '../../../core/network/dio_client.dart';
import 'review_models.dart';

/// Reviews of students. Every failure is an `ApiException`.
class ReviewsRepository {
  ReviewsRepository(this._dio);

  final Dio _dio;

  /// Reviews the other participant of a completed session.
  Future<void> submit(
    String sessionId, {
    required int rating,
    required String comment,
  }) => guardApi(
    // Publish review button: call the server
    // Send a POST message to the server
    () => _dio.post<void>(
      ApiPaths.sessionAction(sessionId, 'review'),
      data: {
        // The stars
        'rating': rating,
        // The comment, only if there is one
        if (comment.trim().isNotEmpty) 'comment': comment.trim(),
      },
    ),
  );

  /// The reviews a student received, newest first.
  Future<ReviewPage> received(String userId, {int page = 1}) =>
      guardApi(() async {
        final response = await _dio.get<Map<String, dynamic>>(
          ApiPaths.reviews(userId),
          queryParameters: {'page': page, 'pageSize': 10},
        );
        return ReviewPage.fromJson(response.data ?? const {});
      });
}

final reviewsRepositoryProvider = Provider<ReviewsRepository>(
  (ref) => ReviewsRepository(ref.watch(dioProvider)),
);
