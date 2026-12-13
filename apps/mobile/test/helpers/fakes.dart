import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:skillsphere/core/storage/token_storage.dart';

/// Token strings that pass SecureTokenStorage's format check.
const accessToken1 = 'access-token-1-aaaaaaaa';
const accessToken2 = 'access-token-2-bbbbbbbb';
const refreshToken1 = 'refresh-token-1-cccccccc';
const refreshToken2 = 'refresh-token-2-dddddddd';

/// A request as the fake server saw it.
class RecordedRequest {
  RecordedRequest(
    this.method,
    this.path,
    this.authorization,
    this.data, {
    this.query = const {},
  });
  final String method;
  final String path;
  final String? authorization;
  final Object? data;

  /// Query parameters (e.g. `search`, `page` for GET /skills).
  final Map<String, dynamic> query;
}

/// What the fake server answers.
class FakeResponse {
  const FakeResponse(this.status, [this.body, this.delay = Duration.zero])
    : offline = false;
  const FakeResponse.offline([this.delay = Duration.zero])
    : status = 0,
      body = null,
      offline = true;

  final int status;
  final Object? body;
  final Duration delay;
  final bool offline;
}

/// Replaces the network for Dio: every request goes to [handler].
class FakeHttpAdapter implements HttpClientAdapter {
  FakeHttpAdapter(this.handler);

  final FutureOr<FakeResponse> Function(RecordedRequest request) handler;
  final List<RecordedRequest> requests = [];

  int count(String path) => requests.where((r) => r.path == path).length;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final auth = options.headers['Authorization'];
    final request = RecordedRequest(
      options.method,
      options.path,
      auth is String ? auth : null,
      options.data,
      query: Map.of(options.queryParameters),
    );
    requests.add(request);
    // Like a real connection: read what is sent (reports upload progress).
    if (options.data is Uint8List) await requestStream?.drain<void>();
    final response = await handler(request);
    if (response.delay > Duration.zero) {
      await Future<void>.delayed(response.delay);
    }
    if (response.offline) {
      throw DioException.connectionError(
        requestOptions: options,
        reason: 'fake: server unreachable',
      );
    }
    return ResponseBody.fromString(
      response.body == null ? '' : jsonEncode(response.body),
      response.status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// In-memory [TokenStorage] for tests.
class InMemoryTokenStorage implements TokenStorage {
  InMemoryTokenStorage({this.accessToken, this.refreshToken});

  String? accessToken;
  String? refreshToken;

  @override
  Future<String?> readAccessToken() async => accessToken;
  @override
  Future<String?> readRefreshToken() async => refreshToken;
  @override
  Future<void> saveAccessToken(String token) async => accessToken = token;
  @override
  Future<void> saveRefreshToken(String token) async => refreshToken = token;
  @override
  Future<void> saveTokens({
    required String accessToken,
    required String refreshToken,
  }) async {
    this.accessToken = accessToken;
    this.refreshToken = refreshToken;
  }

  @override
  Future<void> clear() async {
    accessToken = null;
    refreshToken = null;
  }
}

/// Backend-shaped JSON.
Map<String, dynamic> tokenPairJson(String access, String refresh) => {
  'tokenType': 'Bearer',
  'accessToken': access,
  'accessTokenExpiresIn': 900,
  'refreshToken': refresh,
  'refreshTokenExpiresAt': '2026-12-31T00:00:00.000Z',
};

Map<String, dynamic> userJson() => {
  'id': '01a2302e-0000-7000-8000-000000000001',
  'email': 'maya.fernandes@student.northbridge.example',
  'role': 'STUDENT',
  'status': 'ACTIVE',
  'emailVerifiedAt': '2026-12-01T00:00:00.000Z',
  'createdAt': '2026-12-01T00:00:00.000Z',
  'university': {
    'id': '01a2302e-0000-7000-8000-0000000000aa',
    'name': 'Northbridge University',
    'shortName': 'NBU',
  },
  'profile': {
    'fullName': 'Maya Fernandes',
    'displayName': 'Maya F.',
    'avatarUrl': null,
  },
};

Map<String, dynamic> errorJson(
  int status,
  String code, [
  String message = 'error',
]) => {
  'statusCode': status,
  'error': 'Error',
  'code': code,
  'message': message,
  'path': '/api/v1/test',
  'timestamp': '2026-12-01T00:00:00.000Z',
};
