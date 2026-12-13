import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api_paths.dart';
import '../../../core/network/api_guard.dart';
import '../../../core/network/dio_client.dart';
import 'profile_models.dart';

/// Talks to the backend's profile endpoints. Every failure is an `ApiException`.
class ProfileRepository {
  ProfileRepository(this._dio);

  final Dio _dio;

  /// `GET /profiles/me`.
  Future<MyProfile> fetchMyProfile() => guardApi(() async {
    final response = await _dio.get<Map<String, dynamic>>(ApiPaths.myProfile);
    return MyProfile.fromJson(response.data ?? const {});
  });

  /// `PATCH /profiles/me` with only the fields that changed
  /// (`null` clears an optional field). Returns the updated profile.
  Future<MyProfile> updateMyProfile(Map<String, Object?> changes) =>
      guardApi(() async {
        final response = await _dio.patch<Map<String, dynamic>>(
          ApiPaths.myProfile,
          data: changes,
        );
        return MyProfile.fromJson(response.data ?? const {});
      });

  /// `PUT /profiles/me/avatar` with a PNG picture. The bytes are sent as they
  /// are, so the API client can send them again after refreshing the sign-in.
  Future<MyProfile> uploadAvatar(
    Uint8List png, {
    ProgressCallback? onProgress,
    CancelToken? cancelToken,
  }) => guardApi(() async {
    final response = await _dio.put<Map<String, dynamic>>(
      ApiPaths.myAvatar,
      data: png,
      options: Options(
        contentType: 'image/png',
        sendTimeout: const Duration(minutes: 2),
      ),
      onSendProgress: onProgress,
      cancelToken: cancelToken,
    );
    return MyProfile.fromJson(response.data ?? const {});
  });

  /// `DELETE /profiles/me/avatar`.
  Future<MyProfile> removeAvatar() => guardApi(() async {
    final response = await _dio.delete<Map<String, dynamic>>(ApiPaths.myAvatar);
    return MyProfile.fromJson(response.data ?? const {});
  });

  /// `GET /profiles/:userId`. Hidden or unknown profiles fail with a 404 `ApiException`.
  Future<PublicProfile> fetchPublicProfile(String userId) => guardApi(() async {
    final response = await _dio.get<Map<String, dynamic>>(
      ApiPaths.publicProfile(userId),
    );
    return PublicProfile.fromJson(response.data ?? const {});
  });
}

final profileRepositoryProvider = Provider<ProfileRepository>(
  (ref) => ProfileRepository(ref.watch(dioProvider)),
);
