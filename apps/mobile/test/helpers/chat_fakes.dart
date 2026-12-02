import 'dart:async';

import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/features/chat/data/chat_models.dart';
import 'package:skillsphere/features/chat/data/chat_repository.dart';
import 'package:skillsphere/features/chat/data/chat_socket.dart';
import 'package:skillsphere/features/discovery/data/discovery_models.dart';

import 'chat_fixtures.dart';

/// Plays the server side of a Socket.IO connection. It never touches the
/// network and creates no timers, so it is also the inert default for tests.
class FakeTransport implements ChatTransport {
  FakeTransport({
    required this.url,
    required this.readToken,
    required this.callbacks,
  });

  final String url;
  final Future<String?> Function() readToken;
  final ChatTransportCallbacks callbacks;

  bool _connected = false;
  int connects = 0;
  int disconnects = 0;
  bool disposed = false;

  /// The token sent in each handshake (what `setAuthFn` would send).
  final List<String?> handshakeTokens = [];
  final List<
    ({String event, Map<String, dynamic> payload, void Function(Object?) ack})
  >
  emitted = [];

  @override
  bool get isConnected => _connected;

  @override
  void connect() {
    connects++;
    unawaited(readToken().then(handshakeTokens.add));
  }

  @override
  void disconnect() {
    disconnects++;
    _connected = false;
  }

  @override
  void dispose() {
    disposed = true;
    _connected = false;
  }

  @override
  void emitWithAck(
    String event,
    Map<String, dynamic> payload,
    void Function(Object? response) onAck,
  ) => emitted.add((event: event, payload: payload, ack: onAck));

  // ── server behaviour ──
  void accept() {
    _connected = true;
    callbacks.onConnect();
  }

  void reject(String code) {
    _connected = false;
    callbacks.onConnectError({
      'message': 'rejected',
      'data': {'code': code, 'message': 'rejected'},
    });
  }

  void networkError() => callbacks.onConnectError('SocketException: refused');

  void drop(String reason) {
    _connected = false;
    callbacks.onDisconnect(reason);
  }

  void push(String event, Object? data) => callbacks.onEvent(event, data);
}

/// Records every transport the app creates (normally exactly one).
class TransportRecorder {
  final List<FakeTransport> created = [];

  FakeTransport get last => created.last;

  ChatTransport create({
    required String url,
    required Future<String?> Function() readToken,
    required ChatTransportCallbacks callbacks,
  }) {
    final transport = FakeTransport(
      url: url,
      readToken: readToken,
      callbacks: callbacks,
    );
    created.add(transport);
    return transport;
  }
}

ChatMessage chatMessage(
  int seq, {
  String senderId = otherId,
  String body = '',
  String? clientMessageId,
}) => ChatMessage.fromJson(
  messageJson(
    seq: seq,
    senderId: senderId,
    body: body.isEmpty ? 'message $seq' : body,
    clientMessageId: clientMessageId,
  ),
);

/// A small in-memory chat server for ONE conversation, behind the
/// [ChatRepository] interface: real paging (beforeSeq / afterSeq / limit 30,
/// oldest first), gap-free seq numbers, clientMessageId de-duplication and
/// read watermarks capped at the latest message - like the backend.
class FakeChatRepository implements ChatRepository {
  FakeChatRepository({int existing = 0, this.canSend = true}) {
    for (var seq = 1; seq <= existing; seq++) {
      stored.add(chatMessage(seq));
    }
  }

  final List<ChatMessage> stored = [];
  bool canSend;
  int myRead = 0;
  int otherRead = 0;

  /// Every call, e.g. `messages(after: 3)`, `send`, `read(5)`.
  final List<String> log = [];

  /// Return an error to make the next matching call fail (`op` is the log
  /// entry's name: list, unread, open, get, messages, send, read).
  ApiException? Function(String op)? failWith;

  /// When set, sends wait until it completes (to observe the pending state).
  Completer<void>? sendGate;

  List<Conversation> conversations = [];
  int totalPages = 1;
  UnreadSummary unread = UnreadSummary.zero;

  int get lastSeq => stored.isEmpty ? 0 : stored.last.seq;

  void _maybeFail(String op) {
    final error = failWith?.call(op);
    if (error != null) throw error;
  }

  Conversation get conversation => Conversation.fromJson(
    conversationJson(
      lastSeq: lastSeq,
      unreadCount: lastSeq - myRead < 0 ? 0 : lastSeq - myRead,
      myLastReadSeq: myRead,
      otherLastReadSeq: otherRead,
      canSend: canSend,
      withLastMessage: stored.isNotEmpty,
      lastMessage: null,
      lastMessageAt: stored.isEmpty ? null : '2026-12-02T10:15:30.123Z',
    ),
  );

  /// Stores a message from the other student (as the server would).
  ChatMessage addFromOther() {
    final message = chatMessage(lastSeq + 1);
    stored.add(message);
    return message;
  }

  /// The server side of `message:send` / POST messages.
  SendMessageResult store(String body, String clientMessageId) {
    for (final m in stored) {
      if (m.clientMessageId == clientMessageId) {
        return SendMessageResult(message: m, duplicate: true);
      }
    }
    final message = chatMessage(
      lastSeq + 1,
      senderId: meId,
      body: body,
      clientMessageId: clientMessageId,
    );
    stored.add(message);
    myRead = message.seq;
    return SendMessageResult(message: message, duplicate: false);
  }

  /// When set, message-history requests wait until it completes.
  Completer<void>? messagesGate;

  /// When set, conversation-list requests wait until it completes.
  Completer<void>? listGate;

  @override
  Future<PageResult<Conversation>> listConversations({int page = 1}) async {
    log.add('list($page)');
    if (listGate != null) await listGate!.future;
    _maybeFail('list');
    const size = ChatRepository.conversationPageSize;
    final start = (page - 1) * size;
    return PageResult(
      items: conversations.skip(start).take(size).toList(),
      page: page,
      totalPages: totalPages,
      total: conversations.length,
    );
  }

  @override
  Future<UnreadSummary> unreadCount() async {
    log.add('unread');
    _maybeFail('unread');
    return unread;
  }

  @override
  Future<Conversation> openConversation(String participantId) async {
    log.add('open');
    _maybeFail('open');
    return conversation;
  }

  @override
  Future<Conversation> getConversation(String conversationId) async {
    log.add('get');
    _maybeFail('get');
    if (conversations.isNotEmpty) {
      return conversations.firstWhere(
        (c) => c.id == conversationId,
        orElse: () => conversation,
      );
    }
    return conversation;
  }

  @override
  Future<MessagePage> messages(
    String conversationId, {
    int? beforeSeq,
    int? afterSeq,
    int limit = ChatRepository.messagePageSize,
  }) async {
    if (messagesGate != null) await messagesGate!.future;
    log.add(
      afterSeq != null
          ? 'messages(after: $afterSeq)'
          : beforeSeq != null
          ? 'messages(before: $beforeSeq)'
          : 'messages(latest)',
    );
    _maybeFail('messages');
    List<ChatMessage> items;
    bool hasMore;
    if (afterSeq != null) {
      final newer = stored.where((m) => m.seq > afterSeq).toList();
      items = newer.take(limit).toList();
      hasMore = newer.length > limit;
    } else {
      final older = stored
          .where((m) => beforeSeq == null || m.seq < beforeSeq)
          .toList();
      items = older.length > limit
          ? older.sublist(older.length - limit)
          : older;
      hasMore = older.length > limit;
    }
    return MessagePage(
      items: items,
      hasMore: hasMore,
      lastSeq: lastSeq,
      myLastReadSeq: myRead,
      otherLastReadSeq: otherRead,
      canSend: canSend,
    );
  }

  @override
  Future<SendMessageResult> sendMessage(
    String conversationId, {
    required String body,
    required String clientMessageId,
  }) async {
    log.add('send');
    if (sendGate != null) await sendGate!.future;
    _maybeFail('send');
    return store(body, clientMessageId);
  }

  @override
  Future<ReadState> markRead(String conversationId, int seq) async {
    log.add('read($seq)');
    _maybeFail('read');
    final capped = seq > lastSeq ? lastSeq : seq;
    if (capped > myRead) myRead = capped;
    return ReadState(
      conversationId: conversationId,
      lastReadSeq: myRead,
      lastSeq: lastSeq,
      unreadCount: lastSeq - myRead,
    );
  }
}

/// Answers pending socket emits like the real server would, using [repo].
void serverAcks(FakeTransport transport, FakeChatRepository repo) {
  final pending = [...transport.emitted];
  transport.emitted.clear();
  for (final emit in pending) {
    if (emit.event == ChatSocketProtocol.messageSend) {
      final result = repo.store(
        emit.payload['body'] as String,
        emit.payload['clientMessageId'] as String,
      );
      emit.ack({
        'ok': true,
        'message': messageJson(
          seq: result.message.seq,
          senderId: meId,
          body: result.message.body,
          clientMessageId: result.message.clientMessageId,
          status: 'SENT',
        ),
        'duplicate': result.duplicate,
      });
    } else if (emit.event == ChatSocketProtocol.conversationRead) {
      final seq = emit.payload['seq'] as int;
      final capped = seq > repo.lastSeq ? repo.lastSeq : seq;
      if (capped > repo.myRead) repo.myRead = capped;
      repo.log.add('socket read($seq)');
      emit.ack({
        'ok': true,
        'read': {
          'conversationId': conversationId,
          'lastReadSeq': repo.myRead,
          'lastSeq': repo.lastSeq,
          'unreadCount': repo.lastSeq - repo.myRead,
        },
      });
    }
  }
}
