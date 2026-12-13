import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api_paths.dart';
import '../../../core/network/api_guard.dart';
import '../../../core/network/dio_client.dart';
import 'video_access.dart';

/// Asks the backend for entry to a session's video class. The backend decides
/// who may enter: only the teacher and the learner, at the right time, and
/// after a reported problem only a student who was in the room then.
class VideoRepository {
  VideoRepository(this._dio);

  final Dio _dio;

  /// Every failure is an `ApiException` with the backend's code, for example
  /// VIDEO_NOT_OPEN or SESSION_DISPUTED.
  Future<VideoAccess> join(String sessionId) => guardApi(() async {
    final response = await _dio.post<Map<String, dynamic>>(
      ApiPaths.videoJoin(sessionId),
    );
    return VideoAccess.fromJson(response.data ?? const {});
  });
}

final videoRepositoryProvider = Provider<VideoRepository>(
  (ref) => VideoRepository(ref.watch(dioProvider)),
);
