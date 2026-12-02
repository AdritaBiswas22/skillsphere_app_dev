import 'dart:async';
import 'dart:math' as math;

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/features/chat/presentation/chat_screen.dart';
import 'package:skillsphere/features/chat/presentation/conversations_screen.dart';

import '../../helpers/booking_fixtures.dart';
import '../../helpers/chat_fixtures.dart' as chat;
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';

/// Backend routes for chat, on top of the booking/profile fake backend.
Map<String, FutureOr<FakeResponse> Function(RecordedRequest r)> chatRoutes({
  FakeResponse? open,
  Map<String, dynamic> unread = const {'conversations': 0, 'messages': 0},
}) => {
  ApiPaths.conversations: (r) => r.method == 'POST'
      ? (open ?? FakeResponse(200, chat.conversationJson()))
      : FakeResponse(200, {
          'items': [chat.conversationJson()],
          'page': 1,
          'pageSize': 20,
          'total': 1,
          'totalPages': 1,
        }),
  ApiPaths.conversationsUnreadCount: (_) => FakeResponse(200, unread),
  ApiPaths.conversation(chat.conversationId): (_) =>
      FakeResponse(200, chat.conversationJson()),
  ApiPaths.conversationMessages(chat.conversationId): (_) =>
      FakeResponse(200, chat.messagePageJson()),
  ApiPaths.conversationRead(chat.conversationId): (_) => FakeResponse(200, {
    'conversationId': chat.conversationId,
    'lastReadSeq': 2,
    'lastSeq': 2,
    'unreadCount': 0,
  }),
};

void main() {
  late InMemoryTokenStorage storage;
  setUp(() => storage = signedInStorage());

  /// Lets debounced work (read receipts) run before the test ends.
  Future<void> finish(WidgetTester tester) async {
    await tester.pump(const Duration(milliseconds: 400));
    await settle(tester);
  }

  List<RecordedRequest> opens(FakeHttpAdapter api) => api.requests
      .where((r) => r.path == ApiPaths.conversations && r.method == 'POST')
      .toList();

  group('home', () {
    testWidgets('Messages shows the unread count and opens the list', (
      tester,
    ) async {
      final api = bookingApi(
        chatRoutes(unread: {'conversations': 1, 'messages': 3}),
      );
      await pumpApp(tester, storage: storage, adapter: api);
      final tile = find.byKey(const Key('home.messages'));
      await tester.ensureVisible(tile);
      expect(find.byKey(const Key('home.messages.unread')), findsOneWidget);
      expect(
        find.descendant(
          of: find.byKey(const Key('home.messages.unread')),
          matching: find.text('3'),
        ),
        findsOneWidget,
      );
      await tapOn(tester, tile);
      await settle(tester);
      expect(find.byType(ConversationsScreen), findsOneWidget);
    });

    /// Pumps home with [messages] unread and returns the badge's, the
    /// arrow's and the badge label's rectangles.
    Future<({Rect badge, Rect arrow, Rect label})> homeBadge(
      WidgetTester tester,
      int messages,
      String label,
    ) async {
      await pumpApp(
        tester,
        storage: storage,
        adapter: bookingApi(
          chatRoutes(unread: {'conversations': 1, 'messages': messages}),
        ),
      );
      final tile = find.byKey(const Key('home.messages'));
      await tester.ensureVisible(tile);
      await tester.pump();
      final badge = find.byKey(const Key('home.messages.unread'));
      return (
        badge: tester.getRect(badge),
        arrow: tester.getRect(
          find.descendant(
            of: tile,
            matching: find.byIcon(Icons.chevron_right_rounded),
          ),
        ),
        label: tester.getRect(
          find.descendant(of: badge, matching: find.text(label)),
        ),
      );
    }

    testWidgets(
      'the badge is a small circle sized by its count, centred beside the arrow',
      (tester) async {
        final r = await homeBadge(tester, 3, '3');
        // Content-sized, not stretched to the tile's height: 22 high, and as
        // wide as the count plus padding (min 22, so one digit is a circle;
        // the test font's square glyphs make it 23.5 here).
        expect(r.badge.height, 22);
        expect(
          r.badge.width,
          moreOrLessEquals(math.max(22, r.label.width + 12), epsilon: 0.01),
        );
        final decoration =
            tester
                    .widget<Container>(
                      find.descendant(
                        of: find.byKey(const Key('home.messages.unread')),
                        matching: find.byType(Container),
                      ),
                    )
                    .decoration!
                as BoxDecoration;
        // Fully rounded ends (radius = half the height).
        expect(decoration.borderRadius, BorderRadius.circular(11));
        // Vertically centred with the arrow, just before it.
        expect(
          r.badge.center.dy,
          moreOrLessEquals(r.arrow.center.dy, epsilon: 0.5),
        );
        expect(r.badge.right, lessThanOrEqualTo(r.arrow.left));
        expect(r.arrow.left - r.badge.right, lessThan(16));
        // The count is centred inside it.
        expect(
          r.label.center.dx,
          moreOrLessEquals(r.badge.center.dx, epsilon: 1),
        );
        expect(
          r.label.center.dy,
          moreOrLessEquals(r.badge.center.dy, epsilon: 1),
        );
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'large counts stay readable: "99+" in a pill of the same height',
      (tester) async {
        final r = await homeBadge(tester, 120, '99+');
        expect(r.badge.height, 22);
        expect(r.badge.width, greaterThan(22));
        expect(r.badge.width, lessThan(48));
        // The whole label fits inside the badge (no clipping or overflow).
        expect(r.badge.contains(r.label.topLeft), isTrue);
        expect(
          r.badge.contains(r.label.bottomRight - const Offset(0.1, 0.1)),
          isTrue,
        );
        expect(
          r.badge.center.dy,
          moreOrLessEquals(r.arrow.center.dy, epsilon: 0.5),
        );
        // The subtitle keeps the exact number.
        expect(find.text('120 unread'), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'no badge when nothing is unread (or the count is unavailable)',
      (tester) async {
        await pumpApp(
          tester,
          storage: storage,
          adapter: bookingApi(chatRoutes()),
        );
        await tester.ensureVisible(find.byKey(const Key('home.messages')));
        expect(find.byKey(const Key('home.messages.unread')), findsNothing);
        expect(
          find.text('Chat with the students you learn with'),
          findsOneWidget,
        );
      },
    );
  });

  group('Message buttons', () {
    testWidgets('profile: opens THE conversation with this student', (
      tester,
    ) async {
      final api = bookingApi(chatRoutes());
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.student(otherUserId),
      );
      await tapOn(tester, find.byKey(const Key('publicProfile.message')));
      await settle(tester);
      expect(opens(api).single.data, {'participantId': otherUserId});
      expect(find.byType(ChatScreen), findsOneWidget);
      expect(find.byKey(const Key('chat.header')), findsOneWidget);
      await finish(tester);
    });

    testWidgets('profile: no Message button on my own profile', (tester) async {
      final api = bookingApi({
        ...chatRoutes(),
        ApiPaths.publicProfile(myUserId): (_) =>
            FakeResponse(200, publicProfileJson(userId: myUserId)),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.student(myUserId),
      );
      expect(find.byKey(const Key('publicProfile.message')), findsNothing);
    });

    testWidgets('the backend decides: CHAT_NOT_ALLOWED is shown, nothing opens', (
      tester,
    ) async {
      const reason =
          'You can chat with a student once you share a pending or accepted learning request, or a scheduled or completed session.';
      final api = bookingApi(
        chatRoutes(
          open: FakeResponse(403, errorJson(403, 'CHAT_NOT_ALLOWED', reason)),
        ),
      );
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.student(otherUserId),
      );
      await tapOn(tester, find.byKey(const Key('publicProfile.message')));
      await settle(tester);
      expect(
        find.text(reason),
        findsOneWidget,
      ); // SnackBar with the server's words
      expect(find.byType(ChatScreen), findsNothing);
    });

    testWidgets('repeated taps open the conversation once', (tester) async {
      final api = bookingApi(
        chatRoutes(
          open: FakeResponse(
            200,
            chat.conversationJson(),
            const Duration(milliseconds: 300),
          ),
        ),
      );
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.student(otherUserId),
      );
      final button = find.byKey(const Key('publicProfile.message'));
      await tester.ensureVisible(button);
      await tester.pumpAndSettle();
      await tester.tap(button);
      await tester.pump();
      expect(find.text('Opening chat…'), findsOneWidget);
      await tester.tap(button, warnIfMissed: false);
      await settle(tester);
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 350)),
      );
      await settle(tester);
      expect(opens(api), hasLength(1));
      await finish(tester);
    });

    testWidgets('request details: messages the other participant', (
      tester,
    ) async {
      final api = bookingApi({
        ...chatRoutes(),
        ApiPaths.learningRequest(requestId): (_) =>
            FakeResponse(200, requestJson()),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.learningRequest(requestId),
      );
      await tapOn(tester, find.byKey(const Key('requestDetail.message')));
      await settle(tester);
      expect(opens(api).single.data, {'participantId': otherUserId});
      expect(find.byType(ChatScreen), findsOneWidget);
      await finish(tester);
    });

    testWidgets('session details: messages the other participant', (
      tester,
    ) async {
      final api = bookingApi({
        ...chatRoutes(),
        ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.session(sessionId),
      );
      await tapOn(tester, find.byKey(const Key('sessionDetail.message')));
      await settle(tester);
      expect(opens(api).single.data, {'participantId': otherUserId});
      expect(find.byType(ChatScreen), findsOneWidget);
      await finish(tester);
    });
  });
}
