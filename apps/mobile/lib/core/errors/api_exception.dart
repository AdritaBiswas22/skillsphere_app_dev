import 'package:dio/dio.dart';

/// What kind of failure happened, so the UI can react without parsing text.
enum ApiErrorType {
  /// No connection to the server (offline, server down, wrong address).
  network,

  /// The server did not answer in time.
  timeout,

  /// 400 / 422: the request was rejected (see [ApiException.details]).
  validation,

  /// 401: not logged in, or the session ended.
  unauthorized,

  /// 403: logged in but not allowed (e.g. EMAIL_NOT_VERIFIED).
  forbidden,

  /// 404
  notFound,

  /// 409
  conflict,

  /// 429: too many requests; wait and retry.
  rateLimited,

  /// 5xx
  server,

  /// The request was cancelled by the app.
  cancelled,

  /// Anything else, including responses the app could not understand.
  unknown,
}

/// The single error type the rest of the app deals with.
///
/// Built from the backend's error format:
/// `{ statusCode, error, code?, message: string | string[], path, timestamp }`.
class ApiException implements Exception {
  const ApiException({
    required this.type,
    required this.message,
    this.statusCode,
    this.code,
    this.details = const [],
  });

  /// Converts any error thrown by Dio into an [ApiException].
  factory ApiException.fromDioException(DioException error) {
    switch (error.type) {
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.sendTimeout:
      case DioExceptionType.receiveTimeout:
      case DioExceptionType.transformTimeout:
        return const ApiException(
          type: ApiErrorType.timeout,
          message: 'The server took too long to respond. Please try again.',
        );
      case DioExceptionType.connectionError:
        return const ApiException(
          type: ApiErrorType.network,
          message: "Can't reach SkillSphere. Check your internet connection.",
        );
      case DioExceptionType.cancel:
        return const ApiException(
          type: ApiErrorType.cancelled,
          message: 'The request was cancelled.',
        );
      case DioExceptionType.badCertificate:
        return const ApiException(
          type: ApiErrorType.network,
          message: 'Secure connection to the server failed.',
        );
      case DioExceptionType.badResponse:
      case DioExceptionType.unknown:
        final response = error.response;
        if (response == null) {
          return ApiException(
            type: error.error is ApiException
                ? (error.error! as ApiException).type
                : ApiErrorType.network,
            message: "Can't reach SkillSphere. Check your internet connection.",
          );
        }
        return ApiException.fromResponse(response.statusCode, response.data);
    }
  }

  /// Builds an exception from an HTTP status and the backend's error body.
  factory ApiException.fromResponse(int? statusCode, Object? body) {
    String? code;
    var messages = <String>[];
    if (body is Map) {
      final rawCode = body['code'];
      if (rawCode is String && rawCode.isNotEmpty) code = rawCode;
      final rawMessage = body['message'];
      if (rawMessage is String && rawMessage.isNotEmpty) {
        messages = [rawMessage];
      } else if (rawMessage is List) {
        messages = rawMessage.whereType<String>().toList();
      }
    }
    final type = _typeForStatus(statusCode);
    return ApiException(
      type: type,
      statusCode: statusCode,
      code: code,
      message: messages.isNotEmpty ? messages.first : _fallbackMessage(type),
      details: messages,
    );
  }

  final ApiErrorType type;

  /// A message that is safe to show to the user.
  final String message;
  final int? statusCode;

  /// Machine-readable backend code, e.g. `EMAIL_NOT_VERIFIED`.
  final String? code;

  /// Every message from the backend (validation errors can contain several).
  final List<String> details;

  bool get isAuthFailure =>
      type == ApiErrorType.unauthorized || type == ApiErrorType.forbidden;

  bool get isConnectivityProblem =>
      type == ApiErrorType.network || type == ApiErrorType.timeout;

  static ApiErrorType _typeForStatus(int? status) {
    if (status == null) return ApiErrorType.unknown;
    if (status == 400 || status == 422) return ApiErrorType.validation;
    if (status == 401) return ApiErrorType.unauthorized;
    if (status == 403) return ApiErrorType.forbidden;
    if (status == 404) return ApiErrorType.notFound;
    if (status == 409) return ApiErrorType.conflict;
    if (status == 429) return ApiErrorType.rateLimited;
    if (status >= 500) return ApiErrorType.server;
    return ApiErrorType.unknown;
  }

  static String _fallbackMessage(ApiErrorType type) => switch (type) {
    ApiErrorType.unauthorized => 'Please sign in again.',
    ApiErrorType.forbidden => "You don't have permission to do that.",
    ApiErrorType.rateLimited =>
      'Too many attempts. Please wait a moment and try again.',
    ApiErrorType.server =>
      'Something went wrong on our side. Please try again.',
    ApiErrorType.notFound => 'Not found.',
    _ => 'Something went wrong. Please try again.',
  };

  @override
  String toString() =>
      'ApiException(type: $type, status: $statusCode, code: $code, message: $message)';
}
