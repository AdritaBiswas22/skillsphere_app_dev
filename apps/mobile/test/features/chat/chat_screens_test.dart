import 'dart:async';
import 'dart:math' as math;

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/core/utils/clock.dart';
import 'package:skillsphere/core/utils/date_time_format.dart';
import 'package:skillsphere/features/chat/application/client_message_id.dart';
import 'package:skillsphere/features/chat/data/chat_models.dart';
import 'package:skillsphere/features/chat/data/chat_repository.dart';
import 'package:skillsphere/features/chat/presentation/chat_screen.dart';
import 'package:skillsphere/features/chat/presentation/conversations_screen.dart';

import '../../helpers/chat_fakes.dart';
import '../../helpers/chat_fixtures.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart' hide messageJson;

final now = DateTime.utc(2026, 12, 2, 12);

Conversation conv(
  String id, {
  String name = 'Maya F.',
  int lastSeq = 3,
  int unread = 0,
  String senderId = otherId,
  String body = 'Hello!',
}) => Conversation.fromJson({
  ...conversationJson(
    lastSeq: lastSeq,
    unreadCount: unread,
    myLastReadSeq: lastSeq - unread,
  ),
  'id': id,
  'participant': participantJson(displayName: name),
  'lastMessage': {
    ...messageJson(seq: lastSeq, senderId: senderId, body: body),
    'conversationId': id,
  },
});

const idA = '01900000-0000-7000-8000-0000000000a1';
const idB = '01900000-0000-7000-8000-0000000000b1';

void main() {
  late FakeChatRepository repo;
  late TransportRecorder transports;
  late int ids;

  setUp(() {
    repo = FakeChatRepository();
    transports = TransportRecorder();
    ids = 0;
  });

  Future<void> pumpChat(WidgetTester tester, String goTo) => pumpApp(
    tester,
    storage: signedInStorage(),
    adapter: profileApi(),
    goTo: goTo,
    chatTransportFactory: transports.create,
    overrides: [
      chatRepositoryProvider.overrideWithValue(repo),
      clientMessageIdProvider.overrideWithValue(() => 'cmid-${++ids}'),
      clockProvider.overrideWithValue(() => now),
    ],
  );

  /// Opens [route] without waiting for animations to stop (a loading spinner
  /// never stops, so pumpAndSettle would time out).
  Future<void> openWithoutSettling(WidgetTester tester, String route) async {
    await pumpChat(tester, Routes.home);
    router(tester).go(route);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  /// Lets debounced work (read receipts) run before the test ends.
  Future<void> finish(WidgetTester tester) async {
    await tester.pump(const Duration(milliseconds: 400));
    await settle(tester);
  }

  // ─────────────────────────────── conversation list ───────────────────────────────

  group('conversation list', () {
    testWidgets('shows a spinner while loading', (tester) async {
      repo.listGate = Completer<void>();
      await openWithoutSettling(tester, Routes.chats);
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      repo.listGate!.complete();
      await settle(tester);
      expect(find.byKey(const Key('conversations.empty')), findsOneWidget);
    });

    testWidgets('empty state explains how to start a chat', (tester) async {
      await pumpChat(tester, Routes.chats);
      expect(find.text('No conversations yet'), findsOneWidget);
      expect(
        find.textContaining('“Message” on a learning request'),
        findsOneWidget,
      );
    });

    testWidgets('error state with a working retry', (tester) async {
      repo.failWith = (op) => op == 'list'
          ? const ApiException(type: ApiErrorType.network, message: 'offline')
          : null;
      await pumpChat(tester, Routes.chats);
      expect(find.text("Couldn't load your messages"), findsOneWidget);
      repo.failWith = null;
      repo.conversations = [conv(idA)];
      await tester.tap(find.byKey(const Key('error.retry')));
      await settle(tester);
      expect(find.byKey(const Key('conversation.$idA')), findsOneWidget);
    });

    testWidgets('rows show name, preview, local time and unread badge', (
      tester,
    ) async {
      repo.conversations = [
        conv(idA, unread: 2, body: 'Are you free Thursday?'),
        conv(idB, name: 'Leo K.', senderId: meId, body: 'See you then'),
      ];
      await pumpChat(tester, Routes.chats);
      expect(find.text('Maya F.'), findsOneWidget);
      expect(find.text('Are you free Thursday?'), findsOneWidget);
      expect(
        find.text('You: See you then'),
        findsOneWidget,
      ); // my own last message
      expect(find.byKey(const Key('conversation.$idA.unread')), findsOneWidget);
      expect(find.byKey(const Key('conversation.$idB.unread')), findsNothing);
      // Unchanged look: 22 high, as wide as the count plus padding (min 22).
      final badge = find.byKey(const Key('conversation.$idA.unread'));
      final label = tester.getSize(
        find.descendant(of: badge, matching: find.text('2')),
      );
      expect(tester.getSize(badge).height, 22);
      expect(
        tester.getSize(badge).width,
        moreOrLessEquals(math.max(22, label.width + 12), epsilon: 0.01),
      );
      final context = tester.element(find.byType(ConversationsScreen));
      final localTime = BookingFormat.time(
        context,
        DateTime.utc(2026, 12, 2, 10, 15, 30),
      );
      expect(find.text(localTime), findsNWidgets(2)); // same day: time only
    });

    testWidgets('tapping a row opens that conversation', (tester) async {
      repo.conversations = [conv(idA)];
      await pumpChat(tester, Routes.chats);
      await tester.tap(find.byKey(const Key('conversation.$idA')));
      await settle(tester);
      expect(find.byType(ChatScreen), findsOneWidget);
      expect(find.byKey(const Key('chat.header')), findsOneWidget);
      await finish(tester);
    });

    testWidgets(
      'a new message moves its conversation to the top with a badge',
      (tester) async {
        repo.conversations = [conv(idA), conv(idB, name: 'Leo K.')];
        await pumpChat(tester, Routes.chats);
        double top(String id) =>
            tester.getTopLeft(find.byKey(Key('conversation.$id'))).dy;
        expect(top(idA), lessThan(top(idB)));
        transports.last.push('message:new', {
          'message': {
            ...messageJson(seq: 4, body: 'New from Leo'),
            'conversationId': idB,
          },
          'conversation': {
            'id': idB,
            'lastSeq': 4,
            'lastMessageAt': '2026-12-02T11:30:00.000Z',
            'unreadCount': 1,
          },
        });
        await settle(tester);
        expect(top(idB), lessThan(top(idA)));
        expect(find.text('New from Leo'), findsOneWidget);
        expect(
          find.byKey(const Key('conversation.$idB.unread')),
          findsOneWidget,
        );
      },
    );
  });

  // ─────────────────────────────── chat screen ───────────────────────────────

  group('chat screen', () {
    testWidgets('shows a spinner while loading, then the empty state', (
      tester,
    ) async {
      repo.messagesGate = Completer<void>();
      await openWithoutSettling(tester, Routes.chat(conversationId));
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      repo.messagesGate!.complete();
      await settle(tester);
      expect(find.text('Say hello to Maya F.'), findsOneWidget);
      expect(find.byKey(const Key('chat.input')), findsOneWidget);
      await finish(tester);
    });

    testWidgets('received left, sent right, in seq order, with Sent / Seen', (
      tester,
    ) async {
      repo.stored.addAll([
        chatMessage(1, body: 'Hi Leo!'),
        chatMessage(2, senderId: meId, body: 'Hello back'),
        chatMessage(3, senderId: meId, body: 'Thursday 5pm?'),
      ]);
      repo.otherRead = 2; // they have seen #2, not #3
      await pumpChat(tester, Routes.chat(conversationId));
      Alignment alignOf(String text) =>
          tester
                  .widget<Align>(
                    find
                        .ancestor(
                          of: find.text(text),
                          matching: find.byType(Align),
                        )
                        .first,
                  )
                  .alignment
              as Alignment;
      expect(alignOf('Hi Leo!'), Alignment.centerLeft);
      expect(alignOf('Hello back'), Alignment.centerRight);
      double y(String text) => tester.getTopLeft(find.text(text)).dy;
      expect(y('Hi Leo!'), lessThan(y('Hello back')));
      expect(y('Hello back'), lessThan(y('Thursday 5pm?')));
      expect(find.byIcon(Icons.done_all_rounded), findsOneWidget); // #2 seen
      expect(find.byIcon(Icons.done_rounded), findsOneWidget); // #3 sent
      expect(find.text('Today'), findsOneWidget); // day separator
      await finish(tester);
    });

    testWidgets(
      'the send button needs text and respects the 2,000-character limit',
      (tester) async {
        await pumpChat(tester, Routes.chat(conversationId));
        IconButton send() =>
            tester.widget<IconButton>(find.byKey(const Key('chat.send')));
        expect(send().onPressed, isNull);
        await tester.enterText(find.byKey(const Key('chat.input')), '   \n  ');
        await tester.pump();
        expect(send().onPressed, isNull);
        await tester.enterText(
          find.byKey(const Key('chat.input')),
          '😀' * 2001,
        );
        await tester.pump();
        expect(send().onPressed, isNull);
        expect(find.textContaining('at most 2,000 characters'), findsOneWidget);
        await tester.enterText(
          find.byKey(const Key('chat.input')),
          '😀' * 2000,
        );
        await tester.pump();
        expect(
          send().onPressed,
          isNotNull,
        ); // emoji count once, like the backend
        await finish(tester);
      },
    );

    testWidgets('sending shows the message at once and clears the input', (
      tester,
    ) async {
      repo.stored.add(chatMessage(1, body: 'Hi'));
      repo.sendGate = Completer<void>();
      await pumpChat(tester, Routes.chat(conversationId));
      await tester.enterText(
        find.byKey(const Key('chat.input')),
        'See you at 5',
      );
      await tester.pump();
      await tester.tap(find.byKey(const Key('chat.send')));
      await tester.pump();
      expect(find.byKey(const Key('pending.cmid-1')), findsOneWidget);
      expect(find.text('Sending…'), findsOneWidget);
      expect(
        tester
            .widget<TextField>(find.byKey(const Key('chat.input')))
            .controller!
            .text,
        isEmpty,
      );
      repo.sendGate!.complete();
      await settle(tester);
      expect(find.byKey(const Key('pending.cmid-1')), findsNothing);
      expect(find.byKey(const Key('message.2')), findsOneWidget);
      expect(find.text('See you at 5'), findsOneWidget); // once
      await finish(tester);
    });

    testWidgets('a failed message can be retried with the same id', (
      tester,
    ) async {
      repo.failWith = (op) => op == 'send'
          ? const ApiException(type: ApiErrorType.network, message: 'offline')
          : null;
      await pumpChat(tester, Routes.chat(conversationId));
      await tester.enterText(find.byKey(const Key('chat.input')), 'Are we on?');
      await tester.pump();
      await tester.tap(find.byKey(const Key('chat.send')));
      await settle(tester);
      expect(find.byKey(const Key('pending.reason')), findsOneWidget);
      expect(find.textContaining('Not sent.'), findsOneWidget);
      repo.failWith = null;
      await tester.tap(find.byKey(const Key('pending.retry')));
      await settle(tester);
      expect(find.byKey(const Key('pending.cmid-1')), findsNothing);
      expect(repo.stored.single.clientMessageId, 'cmid-1');
      expect(find.text('Are we on?'), findsOneWidget);
      await finish(tester);
    });

    testWidgets(
      'a message the server refused for good has Delete but no Retry',
      (tester) async {
        repo.failWith = (op) => op == 'send'
            ? const ApiException(
                type: ApiErrorType.validation,
                statusCode: 400,
                message: 'body must not contain control characters',
                details: ['body must not contain control characters'],
              )
            : null;
        await pumpChat(tester, Routes.chat(conversationId));
        await tester.enterText(find.byKey(const Key('chat.input')), 'odd text');
        await tester.pump();
        await tester.tap(find.byKey(const Key('chat.send')));
        await settle(tester);
        expect(find.byKey(const Key('pending.retry')), findsNothing);
        await tester.tap(find.byKey(const Key('pending.discard')));
        await settle(tester);
        expect(find.text('odd text'), findsNothing);
        await finish(tester);
      },
    );

    testWidgets('a read-only conversation stays readable but has no composer', (
      tester,
    ) async {
      repo
        ..canSend = false
        ..stored.add(chatMessage(1, body: 'Old message'));
      await pumpChat(tester, Routes.chat(conversationId));
      expect(find.text('Old message'), findsOneWidget);
      expect(find.byKey(const Key('chat.input')), findsNothing);
      expect(find.byKey(const Key('chat.readOnly')), findsOneWidget);
      expect(find.text(readOnlyExplanation), findsOneWidget);
      await finish(tester);
    });

    testWidgets('older messages load from the top', (tester) async {
      for (var i = 0; i < 45; i++) {
        repo.addFromOther();
      }
      await pumpChat(tester, Routes.chat(conversationId));
      expect(find.byKey(const Key('message.45')), findsOneWidget);
      await tester.dragUntilVisible(
        find.byKey(const Key('message.16')),
        find.byKey(const Key('chat.messages')),
        const Offset(0, 300),
      );
      await settle(tester);
      await tester.dragUntilVisible(
        find.byKey(const Key('message.1')),
        find.byKey(const Key('chat.messages')),
        const Offset(0, 300),
      );
      expect(find.byKey(const Key('message.1')), findsOneWidget);
      expect(repo.log, contains('messages(before: 16)'));
      await finish(tester);
    });

    testWidgets('the connection banner reflects this app\'s live connection', (
      tester,
    ) async {
      repo.stored.add(chatMessage(1));
      await pumpChat(tester, Routes.chat(conversationId));
      final banner = find.byKey(const Key('chat.connectionBanner'));
      expect(banner, findsNothing); // first attempt: no banner
      transports.last.accept();
      await settle(tester);
      expect(banner, findsNothing);
      transports.last.drop('transport close');
      await settle(tester);
      expect(find.textContaining('Reconnecting'), findsOneWidget);
      transports.last.accept();
      await settle(tester);
      expect(banner, findsNothing);
      transports.last.reject('TOO_MANY_CONNECTIONS');
      await settle(tester);
      expect(find.textContaining('too many devices'), findsOneWidget);
      final connects = transports.last.connects;
      await tester.tap(find.byKey(const Key('chat.reconnect')));
      await settle(tester);
      expect(transports.last.connects, connects + 1);
      await finish(tester);
    });

    testWidgets('the composer stays visible above the keyboard', (
      tester,
    ) async {
      repo.stored.addAll([for (var s = 1; s <= 12; s++) chatMessage(s)]);
      await pumpChat(tester, Routes.chat(conversationId));
      tester.view.viewInsets = const FakeViewPadding(bottom: 900); // keyboard
      addTearDown(tester.view.resetViewInsets);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull); // no overflow
      final screenHeight =
          tester.view.physicalSize.height / tester.view.devicePixelRatio;
      final keyboardTop = screenHeight - 900 / tester.view.devicePixelRatio;
      final input = tester.getRect(find.byKey(const Key('chat.input')));
      expect(input.bottom, lessThanOrEqualTo(keyboardTop));
      expect(
        find.byKey(const Key('message.12')),
        findsOneWidget,
      ); // newest still shown
      await finish(tester);
    });

    testWidgets('a malformed conversation id goes to the list', (tester) async {
      await pumpChat(tester, '/chats/not-a-uuid');
      expect(find.byType(ConversationsScreen), findsOneWidget);
      expect(find.byType(ChatScreen), findsNothing);
    });
  });
}
