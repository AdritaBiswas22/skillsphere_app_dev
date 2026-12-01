import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api_paths.dart';
import '../../../core/network/api_guard.dart';
import '../../../core/network/dio_client.dart';
import 'skill_models.dart';

/// Talks to the backend's skills endpoints. Every failure is an `ApiException`.
/// Uses the shared API client, so access tokens are attached and refreshed automatically.
class SkillsRepository {
  SkillsRepository(this._dio);

  final Dio _dio;

  static const defaultPageSize = 20;

  /// `GET /skills/categories`: active categories in display order.
  Future<List<SkillCategory>> fetchCategories() => guardApi(() async {
    final response = await _dio.get<List<dynamic>>(ApiPaths.skillCategories);
    return [
      for (final item in response.data ?? const [])
        SkillCategory.fromJson(item as Map<String, dynamic>),
    ];
  });

  /// `GET /skills`: search the catalogue by name and/or category.
  Future<SkillPage> searchSkills({
    String? search,
    String? categoryId,
    int page = 1,
    int pageSize = defaultPageSize,
  }) => guardApi(() async {
    final text = search?.trim() ?? '';
    final response = await _dio.get<Map<String, dynamic>>(
      ApiPaths.skills,
      queryParameters: {
        if (text.isNotEmpty) 'search': text,
        'categoryId': ?categoryId,
        'page': page,
        'pageSize': pageSize,
      },
    );
    return SkillPage.fromJson(response.data ?? const {});
  });

  /// `GET /skills/me`.
  Future<MySkills> fetchMySkills() => guardApi(() async {
    final response = await _dio.get<Map<String, dynamic>>(ApiPaths.mySkills);
    return MySkills.fromJson(response.data ?? const {});
  });

  /// `POST /skills/me`.
  Future<SkillListing> addListing({
    required String skillId,
    required SkillType type,
    required ProficiencyLevel level,
    String? description,
  }) => guardApi(() async {
    final text = description?.trim() ?? '';
    final response = await _dio.post<Map<String, dynamic>>(
      ApiPaths.mySkills,
      data: {
        'skillId': skillId,
        'type': type.apiValue,
        'level': level.apiValue,
        if (text.isNotEmpty) 'description': text,
      },
    );
    return SkillListing.fromJson(response.data ?? const {});
  });

  /// `PATCH /skills/me/:id`. Only level and description can change;
  /// an empty description clears it.
  Future<SkillListing> updateListing(
    String listingId, {
    required ProficiencyLevel level,
    required String? description,
  }) => guardApi(() async {
    final text = description?.trim() ?? '';
    final response = await _dio.patch<Map<String, dynamic>>(
      ApiPaths.mySkill(listingId),
      data: {
        'level': level.apiValue,
        'description': text.isEmpty ? null : text,
      },
    );
    return SkillListing.fromJson(response.data ?? const {});
  });

  /// `DELETE /skills/me/:id`. Removes only the student's listing.
  Future<void> removeListing(String listingId) => guardApi(() async {
    await _dio.delete<void>(ApiPaths.mySkill(listingId));
  });
}

final skillsRepositoryProvider = Provider<SkillsRepository>(
  (ref) => SkillsRepository(ref.watch(dioProvider)),
);
