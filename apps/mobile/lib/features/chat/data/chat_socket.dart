import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;

import '../../../core/errors/api_exception.dart';
import '../../../core/network/token_refresher.dart';
import '../../../core/storage/token_storage.dart';
import 'chat_models.dart';

/// Socket.IO protocol of the backend chat (apps/backend/src/modules/chat,
/// docs/CHAT_API.md): namespace `/chat` at the SERVER ROOT, default path
/// `/socket.io`, access token in the handshake `auth: { token }`.
abstract final class ChatSocketProtocol {
  static const namespace = '/chat';
  static const path = '/socket.io';

  // Client -> server (with acknowledgement)
  static const messageSend = 'message:send';
  static const conversationRead = 'conversation:read';

  // Server -> client
  static const messageNew = 'message:new';
  static const readUpdated = 'conversation:read';
  static const chatError = 'chat:error';
  static const notificationNew = 'notification:new';
  static const bookingsChanged = 'bookings:changed';

  /// Handshake / chat:error codes (backend AuthErrorCode + ChatErrorCode).
  static const authRequired = 'AUTH_REQUIRED';
  static const accessTokenExpired = 'ACCESS_TOKEN_EXPIRED';
  static const invalidAccessToken = 'INVALID_ACCESS_TOKEN';
  static const sessionRevoked = 'SESSION_REVOKED';
  static const tooManyConnections = 'TOO_MANY_CONNECTIONS';

  /// `<serverOrigin>/chat`, e.g. http://10.0.2.2:3000/chat.
  static String url(String serverOrigin) => '$serverOrigin$namespace';
}

/// Errors this client creates itself (never from the server).
abstract final class ChatSocketErrorCode {
  static const notConnected = 'CHAT_NOT_CONNECTED';
  static const ackTimeout = 'CHAT_ACK_TIMEOUT';
}

// ─────────────────────────────── transport ───────────────────────────────

/// What the transport reports back. Set once when it is created.
class ChatTransportCallbacks {
  const ChatTransportCallbacks({
    required this.onConnect,
    required this.onDisconnect,
    required this.onConnectError,
    required this.onEvent,
  });

  final void Function() onConnect;

  /// [reason] as reported by Socket.IO, e.g. "io server disconnect",
  /// "io client disconnect", "transport close", "ping timeout".
  final void Function(String reason) onDisconnect;

  /// A Map `{message, data: {code, message}}` when the server rejected the
  /// handshake; anything else for network problems.
  final void Function(Object? data) onConnectError;
  final void Function(String event, Object? data) onEvent;
}

/// The thin layer over a Socket.IO client, so [ChatSocket] can be tested
/// with a fake. Implementations must ask [readToken] for the access token on
/// EVERY connection attempt (including automatic reconnects).
abstract interface class ChatTransport {
  bool get isConnected;
  void connect();
  void disconnect();
  void dispose();
  void emitWithAck(
    String event,
    Map<String, dynamic> payload,
    void Function(Object? response) onAck,
  );
}

typedef ChatTransportFactory = ChatTransport Function({
  required String url,
  required Future<String?> Function() readToken,
  required ChatTransportCallbacks callbacks,
});

/// The real transport (package `socket_io_client`).
class SocketIoChatTransport implements ChatTransport {
  SocketIoChatTransport({
    required String url,
    required Future<String?> Function() readToken,
    required ChatTransportCallbacks callbacks,
  }) : socket = io.io(
         url,
         io.OptionBuilder()
             .setTransports(['websocket'])
             .setPath(ChatSocketProtocol.path)
             // Connect only when asked (ChatSocket.connect).
             .disableAutoConnect()
             // Never share a manager with another socket (own auth, own lifecycle).
             .enableForceNew()
             // Network drops: reconnect automatically with backoff.
             .enableReconnection()
             .setReconnectionDelay(1000)
             .setReconnectionDelayMax(10000)
             // Called on every connection attempt, so a refreshed token is used.
             // The token only goes into the handshake, never into logs or the URL.
             .setAuthFn((send) {
               readToken().then(
                 (token) => send({'token': token ?? ''}),
                 onError: (Object _) => send({'token': ''}),
               );
             })
             .build(),
       ) {
    socket
      ..onConnect((_) => callbacks.onConnect())
      ..onDisconnect((reason) => callbacks.onDisconnect('$reason'))
      ..onConnectError(callbacks.onConnectError);
    for (final event in const [
      ChatSocketProtocol.messageNew,
      ChatSocketProtocol.readUpdated,
      ChatSocketProtocol.chatError,
      ChatSocketProtocol.notificationNew,
      ChatSocketProtocol.bookingsChanged,
    ]) {
      socket.on(event, (data) => callbacks.onEvent(event, data));
    }
  }

  /// Exposed for configuration tests.
  @visibleForTesting
  final io.Socket socket;

  @override
  bool get isConnected => socket.connected;

  @override
  void connect() => socket.connect();

  @override
  void disconnect() => socket.disconnect();

  @override
  void dispose() => socket.dispose();

  @override
  void emitWithAck(
    String event,
    Map<String, dynamic> payload,
    void Function(Object? response) onAck,
  ) => socket.emitWithAck(event, payload, ack: (Object? data) => onAck(data));
}

// ─────────────────────────────── chat socket ───────────────────────────────

enum ChatConnectionStatus { disconnected, connecting, connected }

class ChatConnectionState {
  const ChatConnectionState(this.status, {this.errorCode});

  static const disconnected = ChatConnectionState(
    ChatConnectionStatus.disconnected,
  );

  final ChatConnectionStatus status;

  /// Why the last attempt failed, e.g. TOO_MANY_CONNECTIONS, SESSION_REVOKED,
  /// or `null` for a normal state. Network problems use [networkError].
  final String? errorCode;

  static const networkError = 'NETWORK';

  bool get isConnected => status == ChatConnectionStatus.connected;

  @override
  bool operator ==(Object other) =>
      other is ChatConnectionState &&
      other.status == status &&
      other.errorCode == errorCode;

  @override
  int get hashCode => Object.hash(status, errorCode);

  @override
  String toString() => 'ChatConnectionState($status, $errorCode)';
}

/// Parses a server -> client event; `null` for unknown or malformed payloads
/// (a bad event must never crash the app).
ChatServerEvent? parseChatServerEvent(String event, Object? data) {
  if (data is! Map) return null;
  final json = Map<String, dynamic>.from(data);
  try {
    return switch (event) {
      ChatSocketProtocol.messageNew => MessageNewEvent.fromJson(json),
      ChatSocketProtocol.readUpdated => ReadUpdatedEvent.fromJson(json),
      ChatSocketProtocol.chatError => ChatErrorEvent.fromJson(json),
      ChatSocketProtocol.notificationNew => const NotificationsChangedEvent(),
      ChatSocketProtocol.bookingsChanged => const BookingsChangedEvent(),
      _ => null,
    };
  } on FormatException {
    return null;
  } on TypeError {
    return null;
  }
}

/// The `code` of a handshake rejection (`connect_error` data), or `null`
/// for network-level errors.
String? connectErrorCode(Object? data) {
  if (data is! Map) return null;
  final inner = data['data'];
  if (inner is Map && inner['code'] is String) return inner['code'] as String;
  final code = data['code'];
  return code is String ? code : null;
}

/// One real-time chat connection for the signed-in user.
///
///  - [connect] / [disconnect] / [dispose] control it; [states] reports it.
///  - [events] delivers `message:new`, `conversation:read`, `chat:error`,
///    `notification:new` and `bookings:changed`.
///  - [sendMessage] / [markRead] wait for the server's acknowledgement
///    (at most [ackTimeout]); failures are [ApiException]s with the server's
///    code, or CHAT_NOT_CONNECTED / CHAT_ACK_TIMEOUT.
///  - An expired or invalid access token is refreshed through the app's single
///    [TokenRefresher] (no second refresh mechanism), then the socket
///    reconnects once with the new token. A revoked session signs the user out
///    through [onSessionEnded]. Tokens are never logged.
class ChatSocket {
  ChatSocket({
    required this._url,
    required this._storage,
    required this._refresher,
    required this._onSessionEnded,
    this._transportFactory = SocketIoChatTransport.new,
    this.ackTimeout = const Duration(seconds: 10),
  });

  final String _url;
  final TokenStorage _storage;
  final TokenRefresher _refresher;
  final void Function() _onSessionEnded;
  final ChatTransportFactory _transportFactory;
  final Duration ackTimeout;

  final _events = StreamController<ChatServerEvent>.broadcast();
  final _states = StreamController<ChatConnectionState>.broadcast();

  ChatTransport? _transport;
  ChatConnectionState _state = ChatConnectionState.disconnected;
  bool _wantConnected = false;
  bool _disposed = false;

  /// The access token used for the latest connection attempt (memory only).
  String? _lastToken;

  /// One token refresh per failed connection; reset after a successful connect.
  bool _authRetryUsed = false;
  Future<void>? _reauthenticating;

  Stream<ChatServerEvent> get events => _events.stream;
  Stream<ChatConnectionState> get states => _states.stream;
  ChatConnectionState get state => _state;
  bool get isConnected => _transport?.isConnected ?? false;

  /// Opens the connection (no-op if already connected or connecting).
  Future<void> connect() async {
    if (_disposed) return;
    if (_wantConnected && _state.status != ChatConnectionStatus.disconnected) {
      return;
    }
    if (await _storage.readAccessToken() == null) {
      _setState(ChatConnectionState.disconnected);
      return; // signed out: nothing to connect with
    }
    _wantConnected = true;
    _transport ??= _transportFactory(
      url: _url,
      readToken: _readToken,
      callbacks: ChatTransportCallbacks(
        onConnect: _handleConnect,
        onDisconnect: _handleDisconnect,
        onConnectError: _handleConnectError,
        onEvent: _handleEvent,
      ),
    );
    _setState(const ChatConnectionState(ChatConnectionStatus.connecting));
    _transport!.connect();
  }

  /// Closes the connection (it can be opened again with [connect]).
  void disconnect() {
    _wantConnected = false;
    _transport?.disconnect();
    _setState(ChatConnectionState.disconnected);
  }

  /// Closes everything; the object cannot be used afterwards.
  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    _wantConnected = false;
    _transport?.dispose();
    _transport = null;
    await _events.close();
    await _states.close();
  }

  /// `message:send`. Resolves with the stored message (`duplicate: true` when
  /// this clientMessageId had been stored before).
  Future<SendMessageResult> sendMessage({
    required String conversationId,
    required String body,
    required String clientMessageId,
  }) => _emit(ChatSocketProtocol.messageSend, {
    'conversationId': conversationId,
    'body': body,
    'clientMessageId': clientMessageId,
  }, SendMessageResult.fromJson);

  /// `conversation:read`. Resolves with my new read position.
  Future<ReadState> markRead(String conversationId, int seq) => _emit(
    ChatSocketProtocol.conversationRead,
    {'conversationId': conversationId, 'seq': seq},
    (json) =>
        ReadState.fromJson(Map<String, dynamic>.from(json['read'] as Map)),
  );

  // ─────────────────────────────── internals ───────────────────────────────

  Future<String?> _readToken() async {
    final token = await _storage.readAccessToken();
    _lastToken = token;
    return token;
  }

  Future<T> _emit<T>(
    String event,
    Map<String, dynamic> payload,
    T Function(Map<String, dynamic> json) parse,
  ) {
    final transport = _transport;
    if (_disposed || transport == null || !transport.isConnected) {
      return Future.error(
        const ApiException(
          type: ApiErrorType.network,
          code: ChatSocketErrorCode.notConnected,
          message: 'Not connected to chat.',
        ),
      );
    }
    final completer = Completer<T>();
    final timer = Timer(ackTimeout, () {
      if (!completer.isCompleted) {
        completer.completeError(
          const ApiException(
            type: ApiErrorType.timeout,
            code: ChatSocketErrorCode.ackTimeout,
            message: 'The server did not confirm in time.',
          ),
        );
      }
    });
    transport.emitWithAck(event, payload, (response) {
      timer.cancel();
      if (completer.isCompleted) return; // late answer after a timeout
      try {
        completer.complete(_parseAck(response, parse));
      } on ApiException catch (error) {
        completer.completeError(error);
      }
    });
    return completer.future;
  }

  T _parseAck<T>(Object? response, T Function(Map<String, dynamic>) parse) {
    if (response is! Map) throw _unexpectedAck;
    final json = Map<String, dynamic>.from(response);
    if (json['ok'] == true) {
      try {
        return parse(json);
      } on FormatException {
        throw _unexpectedAck;
      } on TypeError {
        throw _unexpectedAck;
      }
    }
    final error = json['error'];
    if (error is! Map) throw _unexpectedAck;
    final status = error['statusCode'];
    throw ApiException.fromResponse(status is int ? status : null, error);
  }

  static const _unexpectedAck = ApiException(
    type: ApiErrorType.unknown,
    message: 'Unexpected response from the server.',
  );

  void _handleConnect() {
    _authRetryUsed = false;
    _setState(const ChatConnectionState(ChatConnectionStatus.connected));
  }

  void _handleDisconnect(String reason) {
    if (_disposed) return;
    if (!_wantConnected || reason == 'io client disconnect') {
      _setState(ChatConnectionState.disconnected);
    } else if (reason == 'io server disconnect') {
      // The server closed it (after chat:error); _handleEvent decides what next.
      if (_reauthenticating == null) {
        _setState(ChatConnectionState.disconnected);
      }
    } else {
      // Transport lost (network): the client reconnects on its own.
      _setState(
        const ChatConnectionState(
          ChatConnectionStatus.connecting,
          errorCode: ChatConnectionState.networkError,
        ),
      );
    }
  }

  void _handleConnectError(Object? data) {
    if (_disposed || !_wantConnected) return;
    final code = connectErrorCode(data);
    switch (code) {
      case ChatSocketProtocol.accessTokenExpired ||
          ChatSocketProtocol.invalidAccessToken ||
          ChatSocketProtocol.authRequired:
        unawaited(_reauthenticate(code!));
      case ChatSocketProtocol.sessionRevoked:
        _endSession();
      case null:
        // Network-level failure: the client keeps retrying with backoff.
        _setState(
          const ChatConnectionState(
            ChatConnectionStatus.connecting,
            errorCode: ChatConnectionState.networkError,
          ),
        );
      default:
        // E.g. TOO_MANY_CONNECTIONS or INTERNAL_ERROR: the server refused this
        // connection; it is not retried automatically.
        _wantConnected = false;
        _setState(
          ChatConnectionState(
            ChatConnectionStatus.disconnected,
            errorCode: code,
          ),
        );
    }
  }

  void _handleEvent(String event, Object? data) {
    if (_disposed) return;
    final parsed = parseChatServerEvent(event, data);
    if (parsed == null) return;
    _events.add(parsed);
    if (parsed case ChatErrorEvent(:final code)) {
      if (code == ChatSocketProtocol.sessionRevoked) {
        _endSession();
      } else if (code == ChatSocketProtocol.accessTokenExpired) {
        unawaited(_reauthenticate(code));
      }
    }
  }

  /// Refreshes the access token once (single-flight, shared with the HTTP
  /// client) and reconnects with it.
  Future<void> _reauthenticate(String code) {
    return _reauthenticating ??= () async {
      try {
        if (_authRetryUsed) {
          _wantConnected = false;
          _setState(
            ChatConnectionState(
              ChatConnectionStatus.disconnected,
              errorCode: code,
            ),
          );
          return;
        }
        _authRetryUsed = true;
        _setState(const ChatConnectionState(ChatConnectionStatus.connecting));
        final outcome = await _refresher.refresh(failedAccessToken: _lastToken);
        if (_disposed || !_wantConnected) return;
        switch (outcome) {
          case RefreshSucceeded():
            _transport?.disconnect();
            _transport?.connect(); // the auth function reads the new token
          case RefreshRejected():
            // The refresher already cleared the tokens and signed the user out.
            _wantConnected = false;
            _setState(
              const ChatConnectionState(
                ChatConnectionStatus.disconnected,
                errorCode: ChatSocketProtocol.sessionRevoked,
              ),
            );
          case RefreshUnavailable():
            // Offline: try again on the next connect() (e.g. app resume).
            _wantConnected = false;
            _setState(
              const ChatConnectionState(
                ChatConnectionStatus.disconnected,
                errorCode: ChatConnectionState.networkError,
              ),
            );
        }
      } finally {
        _reauthenticating = null;
      }
    }();
  }

  void _endSession() {
    _wantConnected = false;
    _transport?.disconnect();
    _setState(
      const ChatConnectionState(
        ChatConnectionStatus.disconnected,
        errorCode: ChatSocketProtocol.sessionRevoked,
      ),
    );
    _onSessionEnded();
  }

  void _setState(ChatConnectionState next) {
    if (_disposed || next == _state) return;
    _state = next;
    _states.add(next);
  }
}
