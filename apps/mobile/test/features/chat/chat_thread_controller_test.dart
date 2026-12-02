import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart' show AppLifecycleState;
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/features/chat/application/chat_thread_controller.dart';
import 'package:skillsphere/features/chat/data/chat_models.dart';

import '../../helpers/chat_fakes.dart';
import '../../helpers/chat_fixtures.dart';
import '../../helpers/chat_harness.dart';

/// A `message:new` payload for a message the fake server stored.
Map<String, dynamic> eventFor(ChatMessage m, {int unread = 1}) => {
  'message': messageJson(seq: m.seq, senderId: m.senderId, body: m.body),
  'conversation': {
    'id': conversationId,
    'lastSeq': m.seq,
    'lastMessageAt': '2026-12-02T11:00:00.000Z',
    'unreadCount': unread,
  },
};

void main() {
  late ChatHarness h;

  ChatThreadState state() =>
      h.container.read(chatThreadProvider(conversationId));
  ChatThreadController thread() =>
      h.container.read(chatThreadProvider(conversationId).notifier);
  List<int> seqs() => state().messages.map((m) => m.seq).toList();

  /// Opens the thread (like the chat screen) and waits for the first load.
  Future<void> open({bool online = false}) async {
    if (online) await h.goOnline();
    h.container.listen(chatThreadProvider(conversationId), (_, _) {});
    await until(() => !state().loading);
  }

  tearDown(() => h.dispose());

  group('loading', () {
    test(
      'loads the conversation and the latest messages in seq order',
      () async {
        h = ChatHarness(repo: FakeChatRepository(existing: 3));
        h.container.listen(chatThreadProvider(conversationId), (_, _) {});
        expect(state().loading, isTrue);
        await open();
        expect(seqs(), [1, 2, 3]);
        expect(state().canSend, isTrue);
        expect(state().hasOlder, isFalse);
        expect(state().conversation?.participant.displayName, 'Maya F.');
        expect(h.repo.log.take(2), containsAll(['get', 'messages(latest)']));
      },
    );

    test('an empty conversation', () async {
      h = ChatHarness(repo: FakeChatRepository());
      await open();
      expect(state().isEmpty, isTrue);
      expect(state().newestSeq, 0);
    });

    test('an error, then a successful retry', () async {
      h = ChatHarness(repo: FakeChatRepository(existing: 2));
      h.repo.failWith = (op) => op == 'messages'
          ? const ApiException(type: ApiErrorType.network, message: 'offline')
          : null;
      await open();
      expect(state().error?.type, ApiErrorType.network);
      h.repo.failWith = null;
      await thread().retryLoad();
      expect(state().error, isNull);
      expect(seqs(), [1, 2]);
    });
  });

  group('older history', () {
    test(
      'pages back with beforeSeq (30 at a time), one request at a time',
      () async {
        h = ChatHarness(repo: FakeChatRepository(existing: 45));
        await open();
        expect(seqs().first, 16);
        expect(seqs(), hasLength(30));
        expect(state().hasOlder, isTrue);
        await Future.wait([thread().loadOlder(), thread().loadOlder()]);
        expect(h.repo.log.where((e) => e.startsWith('messages(before')), [
          'messages(before: 16)',
        ]);
        expect(seqs(), [
          for (var s = 1; s <= 45; s++) s,
        ]); // no gap, no duplicate
        expect(state().hasOlder, isFalse);
        await thread().loadOlder(); // nothing more: no request
        expect(
          h.repo.log.where((e) => e.startsWith('messages(before')),
          hasLength(1),
        );
      },
    );
  });

  group('ordering and duplicates', () {
    setUp(() => h = ChatHarness(repo: FakeChatRepository(existing: 3)));

    test('the same message delivered twice is stored once', () async {
      await open(online: true);
      final m = h.repo.addFromOther();
      h.transport
        ..push('message:new', eventFor(m))
        ..push('message:new', eventFor(m));
      await pump();
      expect(seqs(), [1, 2, 3, 4]);
    });

    test('an out-of-order message fills the gap with afterSeq; the late one is not duplicated', () async {
      await open(online: true);
      final m4 = h.repo.addFromOther();
      h.repo.addFromOther();
      final m6 = h.repo.addFromOther();
      h.transport.push('message:new', eventFor(m6)); // 4 and 5 skipped
      await until(() => seqs().length == 6);
      expect(h.repo.log, contains('messages(after: 3)'));
      expect(seqs(), [1, 2, 3, 4, 5, 6]);
      h.transport.push('message:new', eventFor(m4)); // arrives late
      await pump();
      expect(seqs(), [1, 2, 3, 4, 5, 6]);
    });

    test(
      'a large gap is fetched page by page until nothing is missing',
      () async {
        await open(online: true);
        for (var i = 0; i < 70; i++) {
          h.repo.addFromOther();
        }
        h.transport.push('message:new', eventFor(h.repo.stored.last));
        await until(() => seqs().length == 73);
        expect(h.repo.log.where((e) => e.startsWith('messages(after')), [
          'messages(after: 3)',
          'messages(after: 33)',
          'messages(after: 63)',
        ]);
        expect(seqs(), [for (var s = 1; s <= 73; s++) s]);
      },
    );
  });

  group('sending', () {
    setUp(() => h = ChatHarness(repo: FakeChatRepository(existing: 3)));

    test(
      'over the socket: pending at once, confirmed by the acknowledgement',
      () async {
        await open(online: true);
        final local = <ChatServerEvent>[];
        h.connection.events.listen(local.add);
        final sending = thread().send('  Hello Maya  ');
        expect(state().pending.single.body, 'Hello Maya');
        expect(state().pending.single.status, PendingStatus.sending);
        final emit = h.transport.emitted.single;
        expect(emit.event, 'message:send');
        expect(emit.payload, {
          'conversationId': conversationId,
          'body': 'Hello Maya',
          'clientMessageId': 'cmid-1',
        });
        serverAcks(h.transport, h.repo);
        await sending;
        expect(state().pending, isEmpty);
        expect(seqs(), [1, 2, 3, 4]);
        expect(state().messages.last.body, 'Hello Maya');
        expect(state().myLastReadSeq, 4); // my own message counts as read
        expect(
          state().statusOf(state().messages.last, meId),
          MessageStatus.sent,
        );
        // The conversation list is told about it (local echo).
        await pump(); // broadcast streams deliver on the next microtask
        expect(local.whereType<MessageNewEvent>().single.unreadCount, 0);
        expect(h.repo.log, isNot(contains('send'))); // not over HTTP
      },
    );

    test('a socket event for my message (other device) does not duplicate the bubble', () async {
      await open(online: true);
      final sending = thread().send('Hi');
      serverAcks(h.transport, h.repo);
      final mine = h.repo.stored.last;
      h.transport.push('message:new', eventFor(mine, unread: 0));
      await sending;
      await pump();
      expect(seqs(), [1, 2, 3, 4]);
      expect(state().pending, isEmpty);
    });

    test('over HTTP when the socket is not connected', () async {
      await open();
      await thread().send('offline socket');
      expect(h.repo.log, contains('send'));
      expect(state().pending, isEmpty);
      expect(state().messages.last.body, 'offline socket');
    });

    test(
      'a network failure can be retried with the SAME clientMessageId',
      () async {
        await open();
        h.repo.failWith = (op) => op == 'send'
            ? const ApiException(type: ApiErrorType.network, message: 'offline')
            : null;
        await thread().send('try me');
        final failed = state().pending.single;
        expect(failed.status, PendingStatus.failed);
        expect(failed.retryable, isTrue);
        expect(failed.clientMessageId, 'cmid-1');

        h.repo.failWith = null;
        await thread().retry('cmid-1');
        expect(state().pending, isEmpty);
        expect(state().messages.last.clientMessageId, 'cmid-1');
        expect(
          h.repo.stored.where((m) => m.clientMessageId == 'cmid-1'),
          hasLength(1),
        );
      },
    );

    test('a retry after the server already stored it returns the original (no duplicate)', () async {
      await open();
      h.repo.failWith = (op) => op == 'send'
          ? const ApiException(type: ApiErrorType.timeout, message: 'slow')
          : null;
      await thread().send('stored but unconfirmed');
      h.repo.store(
        'stored but unconfirmed',
        'cmid-1',
      ); // the server had it after all
      h.repo.failWith = null;
      await thread().retry('cmid-1');
      expect(seqs(), [1, 2, 3, 4]);
      expect(state().pending, isEmpty);
    });

    test('errors decide whether a retry is offered', () async {
      await open();
      final cases = <ApiException, bool>{
        const ApiException(
          type: ApiErrorType.rateLimited,
          statusCode: 429,
          code: 'RATE_LIMITED',
          message: 'slow down',
        ): true,
        const ApiException(
          type: ApiErrorType.server,
          statusCode: 500,
          message: 'boom',
        ): true,
        const ApiException(
          type: ApiErrorType.validation,
          statusCode: 400,
          message: 'body must not be blank',
        ): false,
        const ApiException(
          type: ApiErrorType.notFound,
          statusCode: 404,
          code: 'CONVERSATION_NOT_FOUND',
          message: 'gone',
        ): false,
        const ApiException(
          type: ApiErrorType.unauthorized,
          statusCode: 401,
          message: 'signed out',
        ): false,
      };
      for (final MapEntry(key: error, value: retryable) in cases.entries) {
        h.repo.failWith = (op) => op == 'send' ? error : null;
        await thread().send('x');
        expect(
          state().pending.last.retryable,
          retryable,
          reason: '${error.code ?? error.type}',
        );
      }
      // Non-retryable messages are not re-sent, and can be discarded.
      final sends = h.repo.log.where((e) => e == 'send').length;
      final notRetryable = state().pending.firstWhere((p) => !p.retryable);
      await thread().retry(notRetryable.clientMessageId);
      expect(h.repo.log.where((e) => e == 'send').length, sends);
      thread().discard(notRetryable.clientMessageId);
      expect(
        state().pending.any(
          (p) => p.clientMessageId == notRetryable.clientMessageId,
        ),
        isFalse,
      );
    });

    test('CONVERSATION_READ_ONLY makes the conversation read-only', () async {
      await open();
      h.repo.failWith = (op) => op == 'send'
          ? const ApiException(
              type: ApiErrorType.forbidden,
              statusCode: 403,
              code: 'CONVERSATION_READ_ONLY',
              message: 'read-only',
            )
          : null;
      await thread().send('too late');
      expect(state().pending.single.retryable, isFalse);
      expect(state().canSend, isFalse);
      expect(seqs(), [1, 2, 3]); // history still there
    });

    test(
      'a read-only conversation (canSend: false) is readable but sends nothing',
      () async {
        h.dispose();
        h = ChatHarness(repo: FakeChatRepository(existing: 2, canSend: false));
        await open();
        expect(seqs(), [1, 2]);
        await thread().send('hello?');
        expect(state().pending, isEmpty);
        expect(h.repo.log, isNot(contains('send')));
      },
    );
  });

  group('read receipts', () {
    setUp(() => h = ChatHarness(repo: FakeChatRepository(existing: 3)));

    test(
      'opening marks the latest message read (debounced, HTTP when offline)',
      () async {
        await open();
        expect(h.repo.log, isNot(contains('read(3)')));
        await Future<void>.delayed(afterDebounce);
        expect(h.repo.log.where((e) => e.startsWith('read')), ['read(3)']);
        expect(state().myLastReadSeq, 3);
      },
    );

    test(
      'incoming messages while open: one read for a burst, over the socket',
      () async {
        await open(online: true);
        await Future<void>.delayed(afterDebounce);
        serverAcks(h.transport, h.repo); // the opening read
        h.repo.log.clear();
        for (var i = 0; i < 3; i++) {
          h.transport.push('message:new', eventFor(h.repo.addFromOther()));
        }
        await Future<void>.delayed(afterDebounce);
        final reads = h.transport.emitted
            .where((e) => e.event == 'conversation:read')
            .toList();
        expect(reads, hasLength(1));
        expect(reads.single.payload['seq'], 6);
        serverAcks(h.transport, h.repo);
        await pump();
        expect(state().myLastReadSeq, 6);
      },
    );

    test('the other student\'s watermark makes my messages SEEN, and never goes back', () async {
      await open(online: true);
      final sending = thread().send('one');
      serverAcks(
        h.transport,
        h.repo,
      ); // acknowledge while the send is in flight
      await sending;
      await pump();
      final mine = state().messages.last; // seq 4
      expect(state().statusOf(mine, meId), MessageStatus.sent);
      expect(state().statusOf(state().messages.first, meId), isNull); // theirs
      h.transport.push('conversation:read', {
        'conversationId': conversationId,
        'userId': otherId,
        'lastReadSeq': 4,
      });
      await pump();
      expect(state().statusOf(mine, meId), MessageStatus.seen);
      h.transport.push('conversation:read', {
        'conversationId': conversationId,
        'userId': otherId,
        'lastReadSeq': 2,
      });
      h.transport.push('conversation:read', {
        'conversationId': conversationId,
        'userId': meId,
        'lastReadSeq': 1,
      });
      await pump();
      expect(state().otherLastReadSeq, 4);
      expect(state().myLastReadSeq, 4);
    });

    /// Opens online and acknowledges the opening read (watermark 3).
    Future<void> openOnlineAndRead() async {
      await open(online: true);
      await Future<void>.delayed(afterDebounce);
      serverAcks(h.transport, h.repo);
      await pump();
    }

    /// Sends over the socket and lets the fake server acknowledge it.
    Future<ChatMessage> sendAcked(String body) async {
      final sending = thread().send(body);
      serverAcks(h.transport, h.repo);
      await sending;
      await pump();
      return state().messages.last;
    }

    test(
      'the other student replies: their read receipt (sent by the server after '
      'message:new) turns my earlier messages SEEN live, without a reload',
      () async {
        await openOnlineAndRead();
        final mine = [await sendAcked('one'), await sendAcked('two')];
        expect(mine.map((m) => m.seq), [4, 5]);
        expect(
          mine.map((m) => state().statusOf(m, meId)),
          everyElement(MessageStatus.sent),
        );
        h.repo.log.clear();

        // What the server pushes when the other student sends #6.
        final reply = h.repo.addFromOther();
        h.transport
          ..push('message:new', eventFor(reply))
          ..push('conversation:read', {
            'conversationId': conversationId,
            'userId': otherId,
            'lastReadSeq': reply.seq,
          });
        await pump();

        expect(seqs(), [1, 2, 3, 4, 5, 6]);
        expect(state().otherLastReadSeq, 6);
        expect(
          mine.map((m) => state().statusOf(m, meId)),
          everyElement(MessageStatus.seen),
        );
        expect(state().statusOf(state().messages.last, meId), isNull); // theirs
        // Live: no history or conversation request was needed.
        expect(
          h.repo.log.where((e) => e.startsWith('messages') || e == 'get'),
          isEmpty,
        );
      },
    );

    test(
      'my message sent from another device: the read receipt for me moves only '
      'my watermark',
      () async {
        await openOnlineAndRead();
        final elsewhere = h.repo.store('from my laptop', 'cmid-laptop').message;
        h.transport
          ..push('message:new', eventFor(elsewhere, unread: 0))
          ..push('conversation:read', {
            'conversationId': conversationId,
            'userId': meId,
            'lastReadSeq': elsewhere.seq,
          });
        await pump();
        expect(seqs(), [1, 2, 3, 4]);
        expect(state().myLastReadSeq, 4);
        expect(state().otherLastReadSeq, 0); // not read by the other student
        expect(
          state().statusOf(state().messages.last, meId),
          MessageStatus.sent,
        );
      },
    );

    test(
      'a failed send (rolled back on the server) changes no read receipt',
      () async {
        await openOnlineAndRead();
        final sending = thread().send('will fail');
        final emit = h.transport.emitted.single;
        h.transport.emitted.clear();
        emit.ack({
          'ok': false,
          'error': {
            'statusCode': 500,
            'code': 'INTERNAL_ERROR',
            'message': 'Something went wrong',
          },
        });
        await sending;
        await pump();
        expect(state().pending.single.status, PendingStatus.failed);
        expect(seqs(), [1, 2, 3]);
        expect(state().myLastReadSeq, 3);
        expect(state().otherLastReadSeq, 0);
      },
    );

    test('a duplicate acknowledgement (retry of a stored message) keeps SEEN and creates nothing', () async {
      await openOnlineAndRead();
      final sending = thread().send('one');
      final first = h.transport.emitted.single;
      h.transport.emitted.clear();
      h.repo.store('one', 'cmid-1'); // stored as #4, but the answer is lost
      first.ack({
        'ok': false,
        'error': {
          'statusCode': 500,
          'code': 'INTERNAL_ERROR',
          'message': 'Something went wrong',
        },
      });
      await sending;
      // Meanwhile the other student replied (#5): their watermark covers #4.
      final reply = h.repo.addFromOther();
      h.transport
        ..push('message:new', eventFor(reply))
        ..push('conversation:read', {
          'conversationId': conversationId,
          'userId': otherId,
          'lastReadSeq': reply.seq,
        });
      await pump();

      final retrying = thread().retry('cmid-1');
      await until(
        () => h.transport.emitted.any((e) => e.event == 'message:send'),
      );
      serverAcks(h.transport, h.repo); // duplicate: true, the stored original
      await retrying;
      await pump();

      expect(seqs(), [1, 2, 3, 4, 5]);
      expect(state().pending, isEmpty);
      expect(state().otherLastReadSeq, 5);
      final mine = state().messages.firstWhere((m) => m.seq == 4);
      expect(state().statusOf(mine, meId), MessageStatus.seen);
    });

    test('nothing is marked read while the app is in the background', () async {
      await open();
      await Future<void>.delayed(afterDebounce);
      h.repo.log.clear();
      h.lifecycle.add(AppLifecycleState.paused);
      await pump();
      h.transport.push('message:new', eventFor(h.repo.addFromOther()));
      await Future<void>.delayed(afterDebounce);
      expect(h.repo.log.where((e) => e.startsWith('read')), isEmpty);
      h.lifecycle.add(AppLifecycleState.resumed);
      await Future<void>.delayed(afterDebounce);
      expect(h.repo.log.where((e) => e.startsWith('read')), ['read(4)']);
    });
  });

  test(
    'after a reconnect: missed messages and new metadata are fetched',
    () async {
      h = ChatHarness(repo: FakeChatRepository(existing: 3));
      await open(online: true);
      h.transport.drop('transport close');
      // While offline: two messages arrive and the link to the student ends.
      h.repo.addFromOther();
      h.repo.addFromOther();
      h.repo.canSend = false;
      h.transport.accept();
      await until(() => seqs().length == 5 && !state().canSend);
      expect(h.repo.log, contains('messages(after: 3)'));
      expect(seqs(), [1, 2, 3, 4, 5]);
      expect(state().canSend, isFalse);
    },
  );
}
