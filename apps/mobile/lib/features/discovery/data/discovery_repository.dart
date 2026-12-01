import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api_paths.dart';
import '../../../core/network/api_guard.dart';
import '../../../core/network/dio_client.dart';
import 'discovery_models.dart';

/// Talks to the discovery and universities endpoints through the shared API
/// client (token + refresh). Every failure is an `ApiException`.
class DiscoveryRepository {
  DiscoveryRepository(this._dio);

  final Dio _dio;

  static const pageSize = 20;

  /// `GET /discovery/students`.
  Future<PageResult<StudentCard>> searchStudents(
    DiscoveryFilters filters, {
    int page = 1,
  }) => guardApi(() async {
    final response = await _dio.get<Map<String, dynamic>>(
      ApiPaths.discoveryStudents,
      queryParameters: {
        ...filters.toQuery(),
        'page': page,
        'pageSize': pageSize,
      },
    );
    return studentPageFromJson(response.data ?? const {});
  });

  /// `GET /discovery/matches`.
  Future<MatchPage> fetchMatches({
    MatchDirection direction = MatchDirection.all,
    int page = 1,
  }) => guardApi(() async {
    final response = await _dio.get<Map<String, dynamic>>(
      ApiPaths.discoveryMatches,
      queryParameters: {
        'direction': direction.apiValue,
        'page': page,
        'pageSize': pageSize,
      },
    );
    return MatchPage.fromJson(response.data ?? const {});
  });

  /// `GET /universities`.
  Future<List<University>> fetchUniversities() => guardApi(() async {
    final response = await _dio.get<List<dynamic>>(ApiPaths.universities);
    return [
      for (final item in response.data ?? const [])
        University.fromJson(item as Map<String, dynamic>),
    ];
  });
}

final discoveryRepositoryProvider = Provider<DiscoveryRepository>(
  (ref) => DiscoveryRepository(ref.watch(dioProvider)),
);
