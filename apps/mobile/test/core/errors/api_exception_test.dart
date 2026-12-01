import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/errors/api_exception.dart';

DioException _badResponse(int status, Object? body) {
  final options = RequestOptions(path: '/test');
  return DioException(
    requestOptions: options,
    type: DioExceptionType.badResponse,
    response: Response<Object?>(
      requestOptions: options,
      statusCode: status,
      data: body,
    ),
  );
}

void main() {
  test(
    'maps the backend error format, including the machine-readable code',
    () {
      final error = ApiException.fromDioException(
        _badResponse(403, {
          'statusCode': 403,
          'error': 'Forbidden',
          'code': 'EMAIL_NOT_VERIFIED',
          'message':
              'Please verify your university email address before logging in.',
          'path': '/api/v1/auth/login',
          'timestamp': '2026-12-01T00:00:00.000Z',
        }),
      );

      expect(error.type, ApiErrorType.forbidden);
      expect(error.statusCode, 403);
      expect(error.code, 'EMAIL_NOT_VERIFIED');
      expect(error.message, startsWith('Please verify'));
      expect(error.isAuthFailure, isTrue);
    },
  );

  test('keeps every validation message when the backend sends a list', () {
    final error = ApiException.fromDioException(
      _badResponse(400, {
        'message': [
          'email must be a valid email address',
          'password must be at least 12 characters long',
        ],
      }),
    );

    expect(error.type, ApiErrorType.validation);
    expect(error.details, hasLength(2));
    expect(error.message, 'email must be a valid email address');
  });

  test('maps status codes to types', () {
    final cases = {
      401: ApiErrorType.unauthorized,
      404: ApiErrorType.notFound,
      409: ApiErrorType.conflict,
      422: ApiErrorType.validation,
      429: ApiErrorType.rateLimited,
      500: ApiErrorType.server,
      503: ApiErrorType.server,
    };
    cases.forEach((status, type) {
      expect(
        ApiException.fromDioException(_badResponse(status, null)).type,
        type,
        reason: '$status',
      );
    });
  });

  test(
    'uses a friendly fallback message when the body is not the backend format',
    () {
      final error = ApiException.fromDioException(
        _badResponse(502, '<html>Bad gateway</html>'),
      );

      expect(error.type, ApiErrorType.server);
      expect(error.message, isNot(contains('html')));
      expect(error.code, isNull);
    },
  );

  test('maps timeouts, connection errors and cancellations', () {
    final options = RequestOptions(path: '/test');
    ApiErrorType typeOf(DioExceptionType t) => ApiException.fromDioException(
      DioException(requestOptions: options, type: t),
    ).type;

    expect(typeOf(DioExceptionType.connectionTimeout), ApiErrorType.timeout);
    expect(typeOf(DioExceptionType.receiveTimeout), ApiErrorType.timeout);
    expect(typeOf(DioExceptionType.connectionError), ApiErrorType.network);
    expect(typeOf(DioExceptionType.cancel), ApiErrorType.cancelled);
    expect(typeOf(DioExceptionType.unknown), ApiErrorType.network);
    expect(
      ApiException.fromDioException(
        DioException(
          requestOptions: options,
          type: DioExceptionType.connectionError,
        ),
      ).isConnectivityProblem,
      isTrue,
    );
  });
}
