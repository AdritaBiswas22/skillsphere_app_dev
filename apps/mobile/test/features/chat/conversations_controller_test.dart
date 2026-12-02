import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/features/chat/application/conversations_controller.dart';
import 'package:skillsphere/features/chat/data/chat_models.dart';

import '../../helpers/chat_fixtures.dart';
import '../../helpers/chat_harness.dart';

/// A conversation with its own id (the fixture's lastMessage points at it).
Conversation conv(
  String id, {
  int lastSeq = 3,
  int unread = 0,
  int myRead = 3,
  int otherRead = 0,
}) => Conversation.fromJson({
  ...conversationJson(
    lastSeq: lastSeq,
    unreadCount: unread,
    myLastReadSeq: myRead,
    otherLastReadSeq: otherRead,
  ),
  'id': id,
  'lastMessage': {...messageJson(seq: lastSeq), 'conversationId': id},
});

Map<String, dynamic> newMessage(
  String id,
  int seq, {
  String senderId = otherId,
  int unread = 1,
}) => {
  'message': {
    ...messageJson(seq: seq, senderId: senderId, body: 'new $seq'),
    'conversationId': id,
  },
  'conversation': {
    'id': id,
    'lastSeq': seq,
    'lastMessageAt': '2026-12-02T11:00:00.000Z',
    'unreadCount': unread,
  },
};

void main() {
  late ChatHarness h;

  setUp(() {
    h = ChatHarness();
    h.repo.conversations = [conv('a'), conv('b'), conv('c')];
  });
  tearDown(() => h.dispose());

  ConversationsController controller() =>
      h.container.read(conversationsProvider.notifier);
  List<String> ids() =>
      h.container.read(conversationsProvider).items.map((c) => c.id).toList();
  Conversation item(String id) => h.container
      .read(conversationsProvider)
      .items
      .firstWhere((c) => c.id == id);

  Future<void> loaded() async {
    h.container.listen(conversationsProvider, (_, _) {});
    await until(() => !h.container.read(conversationsProvider).loading);
  }

  group('loading', () {
    test('starts loading, then shows the first page', () async {
      h.container.listen(conversationsProvider, (_, _) {});
      expect(h.container.read(conversationsProvider).loading, isTrue);
      await loaded();
      expect(ids(), ['a', 'b', 'c']);
      expect(h.repo.log, ['list(1)']);
    });

    test('empty and error states', () async {
      h.repo.conversations = [];
      await loaded();
      expect(h.container.read(conversationsProvider).isEmpty, isTrue);

      h.repo.failWith = (op) => op == 'list'
          ? const ApiException(type: ApiErrorType.network, message: 'offline')
          : null;
      await controller().reload();
      expect(
        h.container.read(conversationsProvider).error,
        isA<ApiException>(),
      );
    });

    test(
      'pages, and a conversation that moved up is not listed twice',
      () async {
        h.repo.conversations = [for (var i = 0; i < 25; i++) conv('c$i')];
        h.repo.totalPages = 2;
        await loaded();
        expect(ids(), hasLength(20));
        // A message arrives for c22 (on page 2, not loaded yet): fetched and put on top.
        h.transport.push('message:new', newMessage('c22', 4));
        await until(() => ids().first == 'c22');
        await controller().loadMore();
        final all = ids();
        expect(all, hasLength(25));
        expect(all.toSet(), hasLength(25)); // no duplicates
        expect(all.first, 'c22');
      },
    );

    test('reloads never pile up: one running + at most one repeat', () async {
      await loaded();
      h.repo.log.clear();
      h.repo.listGate = Completer<void>();
      final reloads = [
        controller().reload(),
        controller().reload(),
        controller().reload(),
      ];
      h.repo.listGate!.complete();
      h.repo.listGate = null;
      await Future.wait(reloads);
      expect(h.repo.log.where((e) => e == 'list(1)'), hasLength(2));
    });
  });

  group('live updates', () {
    setUp(() async {
      await h.goOnline();
      await loaded();
    });

    test(
      'message:new updates the conversation and moves it to the top',
      () async {
        h.transport.push('message:new', newMessage('c', 4, unread: 2));
        await pump();
        expect(ids(), ['c', 'a', 'b']);
        expect(item('c').lastSeq, 4);
        expect(item('c').lastMessage?.body, 'new 4');
        expect(item('c').unreadCount, 2);
        expect(item('c').lastMessageAt, DateTime.utc(2026, 12, 2, 11));
      },
    );

    test('duplicate and older events change nothing', () async {
      h.transport.push('message:new', newMessage('b', 5, unread: 2));
      await pump();
      final after = h.container.read(conversationsProvider);
      h.transport
        ..push('message:new', newMessage('b', 5, unread: 2)) // duplicate
        ..push('message:new', newMessage('b', 4, unread: 1)); // older, late
      await pump();
      expect(identical(h.container.read(conversationsProvider), after), isTrue);
      expect(item('b').unreadCount, 2);
    });

    test('my own message (local echo) leaves nothing unread', () async {
      h.connection.publishLocal(
        MessageNewEvent.fromJson(newMessage('a', 4, senderId: meId, unread: 0)),
      );
      await pump();
      expect(ids().first, 'a');
      expect(item('a').unreadCount, 0);
      expect(item('a').myLastReadSeq, 4);
    });

    test(
      'a message in a conversation we do not have yet fetches and adds it',
      () async {
        h.repo.conversations = [...h.repo.conversations, conv('new')];
        h.transport.push('message:new', newMessage('new', 1));
        await until(() => ids().first == 'new');
        expect(h.repo.log, contains('get'));
        expect(h.container.read(conversationsProvider).total, 4);
      },
    );

    test('conversation:read moves watermarks forward only', () async {
      h.transport.push('message:new', newMessage('a', 8, unread: 5));
      await pump();
      // I read up to 6 on another device: 2 unread left.
      h.transport.push('conversation:read', {
        'conversationId': 'a',
        'userId': meId,
        'lastReadSeq': 6,
      });
      await pump();
      expect(item('a').myLastReadSeq, 6);
      expect(item('a').unreadCount, 2);
      // Older event: ignored.
      h.transport.push('conversation:read', {
        'conversationId': 'a',
        'userId': meId,
        'lastReadSeq': 4,
      });
      await pump();
      expect(item('a').unreadCount, 2);
      // The other student read up to 3 (they see my messages up to 3).
      h.transport.push('conversation:read', {
        'conversationId': 'a',
        'userId': otherId,
        'lastReadSeq': 3,
      });
      await pump();
      expect(item('a').otherLastReadSeq, 3);
      h.transport.push('conversation:read', {
        'conversationId': 'a',
        'userId': otherId,
        'lastReadSeq': 1,
      });
      await pump();
      expect(item('a').otherLastReadSeq, 3);
    });

    test(
      'a reply from the other student, then their read receipt (as the server '
      'sends it): my messages up to the reply count as seen',
      () async {
        h.transport
          ..push('message:new', newMessage('b', 4))
          ..push('conversation:read', {
            'conversationId': 'b',
            'userId': otherId,
            'lastReadSeq': 4,
          });
        await pump();
        expect(ids().first, 'b');
        expect(item('b').otherLastReadSeq, 4);
        expect(item('b').unreadCount, 1); // their receipt is not my read
        expect(item('b').myLastReadSeq, 3);
      },
    );

    test(
      'after a reconnect the newest page is merged in, without a spinner',
      () async {
        var sawLoading = false;
        h.container.listen(conversationsProvider, (_, next) {
          if (next.loading) sawLoading = true;
        });
        h.repo.conversations = [conv('z'), conv('a'), conv('b'), conv('c')];
        h.transport.drop('transport close');
        h.transport.accept(); // "connected" fires
        await until(() => ids().first == 'z');
        expect(ids(), ['z', 'a', 'b', 'c']);
        expect(sawLoading, isFalse);
      },
    );
  });

  test(
    'a message arriving during the first load triggers one more load',
    () async {
      h.repo.listGate = Completer<void>();
      h.container.listen(conversationsProvider, (_, _) {});
      await h.goOnline();
      h.transport.push('message:new', newMessage('a', 4));
      await pump();
      h.repo.listGate!.complete();
      h.repo.listGate = null;
      await until(() => h.repo.log.where((e) => e == 'list(1)').length == 2);
      await until(() => !h.container.read(conversationsProvider).loading);
      expect(h.repo.log.where((e) => e == 'list(1)'), hasLength(2));
    },
  );

  group('unread totals', () {
    setUp(() async {
      h.repo.unread = const UnreadSummary(conversations: 1, messages: 2);
      h.container.listen(unreadSummaryProvider, (_, _) {});
      await h.goOnline();
      await until(() => h.container.read(unreadSummaryProvider).value != null);
      await Future<void>.delayed(afterDebounce); // the "connected" refresh
      h.repo.log.clear();
    });

    test('loads the totals', () {
      expect(h.container.read(unreadSummaryProvider).value?.messages, 2);
    });

    test('a burst of incoming messages causes ONE request', () async {
      h.repo.unread = const UnreadSummary(conversations: 1, messages: 5);
      for (var seq = 4; seq <= 6; seq++) {
        h.transport.push('message:new', newMessage('a', seq));
      }
      await Future<void>.delayed(afterDebounce);
      expect(h.repo.log.where((e) => e == 'unread'), hasLength(1));
      expect(h.container.read(unreadSummaryProvider).value?.messages, 5);
    });

    test(
      'the read receipt that follows each incoming message adds no request',
      () async {
        h.transport
          ..push('message:new', newMessage('a', 4))
          ..push('conversation:read', {
            'conversationId': 'a',
            'userId': otherId,
            'lastReadSeq': 4,
          });
        await Future<void>.delayed(afterDebounce);
        expect(h.repo.log, ['unread']);
      },
    );

    test('my own messages do not; my reads and reconnects do', () async {
      h.connection.publishLocal(
        MessageNewEvent.fromJson(newMessage('a', 4, senderId: meId, unread: 0)),
      );
      await Future<void>.delayed(afterDebounce);
      expect(h.repo.log, isEmpty);

      h.transport.push('conversation:read', {
        'conversationId': 'a',
        'userId': meId,
        'lastReadSeq': 4,
      });
      await Future<void>.delayed(afterDebounce);
      expect(h.repo.log, ['unread']);

      h.transport
        ..drop('transport close')
        ..accept();
      await Future<void>.delayed(afterDebounce);
      expect(h.repo.log, ['unread', 'unread']);
    });
  });
}
