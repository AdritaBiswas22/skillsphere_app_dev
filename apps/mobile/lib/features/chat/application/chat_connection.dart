import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/config/app_config.dart';
import '../../../core/errors/api_exception.dart';
import '../../../core/network/dio_client.dart';
import '../../../core/storage/token_storage.dart';
import '../../auth/application/auth_controller.dart';
import '../data/chat_models.dart';
import '../data/chat_socket.dart';

/// How the real Socket.IO transport is created. Tests replace it with a fake.
final chatTransportFactoryProvider = Provider<ChatTransportFactory>(
  (ref) => SocketIoChatTransport.new,
);

/// The app's lifecycle (resumed, hidden, paused ...) as a stream, from
/// Flutter's [AppLifecycleListener]. Tests replace it with their own stream.
final appLifecycleStatesProvider = Provider<Stream<AppLifecycleState>>((ref) {
  final states = StreamController<AppLifecycleState>.broadcast();
  final listener = AppLifecycleListener(onStateChange: states.add);
  ref.onDispose(() {
    listener.dispose();
    states.close();
  });
  return states.stream;
});

/// THE real-time chat connection of the app: exactly one Socket.IO socket per
/// signed-in session (this provider is app-wide and kept alive; screens only
/// read it, they never create sockets).
///
///  - Signed in -> connects; signed out (or another account) -> the socket is
///    disposed and, for a new account, a new one is created.
///  - App in the background -> disconnects; back in the foreground -> connects
///    again. Every time the socket (re)connects, [connected] fires so open
///    screens can catch up on what they missed (GET .../messages?afterSeq=).
///  - Tokens come from the existing TokenStorage and TokenRefresher (see
///    [ChatSocket]); nothing here logs them.
class ChatConnection extends Notifier<ChatConnectionState> {
  final _events = StreamController<ChatServerEvent>.broadcast();
  final _connected = StreamController<void>.broadcast();

  ChatSocket? _socket;
  final _subscriptions = <StreamSubscription<Object?>>[];
  bool _foreground = true;

  /// Server events, plus the local echo of this device's own sends and reads
  /// (the server does not send those back to the socket that caused them).
  Stream<ChatServerEvent> get events => _events.stream;

  /// Fires each time the socket becomes connected (first time and after every
  /// reconnect): the moment to fetch anything missed while offline.
  Stream<void> get connected => _connected.stream;

  bool get isConnected => _socket?.isConnected ?? false;

  @override
  ChatConnectionState build() {
    final userId = ref.watch(currentUserIdProvider);
    ref.onDispose(_teardown);
    if (userId == null) return ChatConnectionState.disconnected;

    final socket = ChatSocket(
      url: ChatSocketProtocol.url(ref.read(appConfigProvider).serverOrigin),
      storage: ref.read(tokenStorageProvider),
      refresher: ref.read(tokenRefresherProvider),
      onSessionEnded: () =>
          ref.read(authControllerProvider.notifier).onSessionExpired(),
      transportFactory: ref.read(chatTransportFactoryProvider),
    );
    _socket = socket;
    _foreground = true;
    _subscriptions
      ..add(socket.events.listen(_events.add))
      ..add(socket.states.listen(_onSocketState))
      ..add(ref.read(appLifecycleStatesProvider).listen(_onLifecycle));
    unawaited(socket.connect());
    return socket.state;
  }

  /// Connects now if signed in, in the foreground and not already connected
  /// (e.g. "Try again" after a failed connection). Never creates a second socket.
  Future<void> reconnect() async {
    if (_foreground) await _socket?.connect();
  }

  /// `message:send` over the socket. Throws ApiException CHAT_NOT_CONNECTED
  /// when not connected (callers then use HTTP instead).
  Future<SendMessageResult> sendMessage({
    required String conversationId,
    required String body,
    required String clientMessageId,
  }) {
    final socket = _socket;
    if (socket == null) return Future.error(_notConnected);
    return socket.sendMessage(
      conversationId: conversationId,
      body: body,
      clientMessageId: clientMessageId,
    );
  }

  /// `conversation:read` over the socket (same rules as [sendMessage]).
  Future<ReadState> markRead(String conversationId, int seq) {
    final socket = _socket;
    if (socket == null) return Future.error(_notConnected);
    return socket.markRead(conversationId, seq);
  }

  /// Tells every listener (conversation list, unread badge) about a change
  /// this device made itself: a message it sent, or messages it read.
  void publishLocal(ChatServerEvent event) {
    if (!_events.isClosed) _events.add(event);
  }

  static const _notConnected = ApiException(
    type: ApiErrorType.network,
    code: ChatSocketErrorCode.notConnected,
    message: 'Not connected to chat.',
  );

  void _onSocketState(ChatConnectionState next) {
    final wasConnected = state.isConnected;
    if (ref.mounted) state = next;
    if (next.isConnected && !wasConnected && !_connected.isClosed) {
      _connected.add(null);
    }
  }

  void _onLifecycle(AppLifecycleState lifecycle) {
    switch (lifecycle) {
      case AppLifecycleState.resumed:
        if (!_foreground) {
          _foreground = true;
          unawaited(_socket?.connect());
        }
      case AppLifecycleState.hidden ||
          AppLifecycleState.paused ||
          AppLifecycleState.detached:
        if (_foreground) {
          _foreground = false;
          _socket?.disconnect();
        }
      case AppLifecycleState.inactive:
        break; // brief (e.g. notification shade): keep the connection
    }
  }

  void _teardown() {
    for (final subscription in _subscriptions) {
      unawaited(subscription.cancel());
    }
    _subscriptions.clear();
    final socket = _socket;
    _socket = null;
    if (socket != null) unawaited(socket.dispose());
  }
}

/// App-wide (not auto-disposed): one connection for the whole signed-in session.
final chatConnectionProvider =
    NotifierProvider<ChatConnection, ChatConnectionState>(ChatConnection.new);
