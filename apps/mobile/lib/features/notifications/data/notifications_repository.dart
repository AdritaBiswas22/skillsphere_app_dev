import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api_paths.dart';
import '../../../core/network/api_guard.dart';
import '../../../core/network/dio_client.dart';
import '../../../core/utils/json.dart';
import '../../discovery/data/discovery_models.dart';
import 'app_notification.dart';

/// My notifications (apps/backend/src/modules/notifications). Every failure is
/// an `ApiException`.
class NotificationsRepository {
  NotificationsRepository(this._dio);

  final Dio _dio;

  static const pageSize = 20;

  /// Newest first.
  Future<PageResult<AppNotification>> list({int page = 1}) =>
      guardApi(() async {
        final response = await _dio.get<Map<String, dynamic>>(
          ApiPaths.notifications,
          queryParameters: {'page': page, 'pageSize': pageSize},
        );
        final json = response.data ?? const <String, dynamic>{};
        return PageResult(
          items: requireMapList(
            json,
            'items',
          ).map(AppNotification.fromJson).toList(),
          page: requireField<int>(json, 'page'),
          totalPages: requireField<int>(json, 'totalPages'),
          total: requireField<int>(json, 'total'),
        );
      });

  Future<int> unreadCount() => guardApi(() async {
    final response = await _dio.get<Map<String, dynamic>>(
      ApiPaths.notificationsUnreadCount,
    );
    return requireField<int>(response.data ?? const {}, 'unread');
  });

  Future<void> markRead(String id) =>
      guardApi(() => _dio.patch<void>(ApiPaths.notificationRead(id)));

  Future<void> markAllRead() =>
      guardApi(() => _dio.patch<void>(ApiPaths.notificationsReadAll));

  Future<void> delete(String id) =>
      guardApi(() => _dio.delete<void>(ApiPaths.notification(id)));

  /// Sends push notifications for this sign-in to the phone with [token].
  /// They stop by themselves when the student signs out.
  Future<void> registerDevice({
    required String token,
    required String platform,
  }) => guardApi(
    () => _dio.post<void>(
      ApiPaths.notificationDevices,
      data: {'token': token, 'platform': platform},
    ),
  );
}

final notificationsRepositoryProvider = Provider<NotificationsRepository>(
  (ref) => NotificationsRepository(ref.watch(dioProvider)),
);
