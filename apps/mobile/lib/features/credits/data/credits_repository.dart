import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api_paths.dart';
import '../../../core/errors/api_exception.dart';
import '../../../core/network/api_guard.dart';
import '../../../core/network/dio_client.dart';
import '../../../core/utils/json.dart';
import '../../discovery/data/discovery_models.dart';
import 'credit_models.dart';

/// My learning credits. Every failure is an `ApiException`.
class CreditsRepository {
  CreditsRepository(this._dio);

  final Dio _dio;

  /// Null before credits are launched: the server doesn't have this endpoint
  /// then, and every session is free.
  Future<Credits?> fetchCredits() async {
    try {
      return await guardApi(() async {
        final response = await _dio.get<Map<String, dynamic>>(ApiPaths.credits);
        return Credits.fromJson(response.data ?? const {});
      });
    } on ApiException catch (error) {
      if (error.type == ApiErrorType.notFound) return null;
      rethrow;
    }
  }

  // Credit history: call the server
  /// Newest first.
  Future<PageResult<CreditTransaction>> history({int page = 1}) =>
      guardApi(() async {
        // Load one page with 20 lines
        final response = await _dio.get<Map<String, dynamic>>(
          ApiPaths.creditTransactions,
          // More pages come when I scroll down
          queryParameters: {'page': page, 'pageSize': 20},
        );
        final json = response.data ?? const <String, dynamic>{};
        return PageResult(
          items: requireMapList(
            json,
            'items',
          ).map(CreditTransaction.fromJson).toList(),
          page: requireField<int>(json, 'page'),
          totalPages: requireField<int>(json, 'totalPages'),
          total: requireField<int>(json, 'total'),
        );
      });
}

final creditsRepositoryProvider = Provider<CreditsRepository>(
  (ref) => CreditsRepository(ref.watch(dioProvider)),
);
