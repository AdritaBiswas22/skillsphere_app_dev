import 'dart:developer' as developer;

import 'package:dio/dio.dart';

/// Logs one line per request and response, without anything sensitive.
///
/// Only the method, the path (WITHOUT query string), the status, the backend
/// error `code` and the duration are logged. Headers (Authorization), request
/// bodies (passwords, refresh tokens) and response bodies (tokens,
/// verification links) are never logged.
class SafeLogInterceptor extends Interceptor {
  SafeLogInterceptor({void Function(String line)? log})
    : _log = log ?? ((line) => developer.log(line, name: 'http'));

  static const _startKey = 'skillsphere.startedAt';
  final void Function(String line) _log;

  static String safePath(RequestOptions options) =>
      options.path.split('?').first;

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    options.extra[_startKey] = DateTime.now();
    _log('→ ${options.method} ${safePath(options)}');
    handler.next(options);
  }

  @override
  void onResponse(
    Response<dynamic> response,
    ResponseInterceptorHandler handler,
  ) {
    final options = response.requestOptions;
    _log(
      '← ${response.statusCode} ${options.method} ${safePath(options)} (${_elapsed(options)})',
    );
    handler.next(response);
  }

  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    final options = err.requestOptions;
    final data = err.response?.data;
    final code = data is Map && data['code'] is String
        ? ' code=${data['code']}'
        : '';
    final status = err.response?.statusCode?.toString() ?? err.type.name;
    _log(
      '✕ $status ${options.method} ${safePath(options)}$code (${_elapsed(options)})',
    );
    handler.next(err);
  }

  static String _elapsed(RequestOptions options) {
    final started = options.extra[_startKey];
    return started is DateTime
        ? '${DateTime.now().difference(started).inMilliseconds} ms'
        : '? ms';
  }
}
