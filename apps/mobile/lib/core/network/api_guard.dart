import 'package:dio/dio.dart';

import '../errors/api_exception.dart';

/// Runs an API call and turns every failure into an [ApiException], so
/// repositories never leak Dio or parsing errors to the UI.
Future<T> guardApi<T>(Future<T> Function() call) async {
  try {
    return await call();
  } on DioException catch (error) {
    throw ApiException.fromDioException(error);
  } on FormatException {
    throw _unexpected;
  } on TypeError {
    // A field had an unexpected type (e.g. a server/app version mismatch).
    throw _unexpected;
  }
}

const _unexpected = ApiException(
  type: ApiErrorType.unknown,
  message: 'Unexpected response from the server.',
);

/// Riverpod retry policy: never retry automatically. Screens show the error
/// with a "Try again" button instead (and the API client already refreshes
/// expired tokens on its own).
Duration? noAutomaticRetry(int retryCount, Object error) => null;
