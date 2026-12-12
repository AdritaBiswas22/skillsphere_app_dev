import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/app.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/features/chat/data/chat_socket.dart';
import 'package:skillsphere/features/chat/presentation/chat_screen.dart';
import 'package:skillsphere/features/learning_requests/presentation/request_details_screen.dart';
import 'package:skillsphere/features/notifications/application/notifications_controller.dart';
import 'package:skillsphere/features/notifications/application/push_notifications.dart';
import 'package:skillsphere/features/notifications/data/app_notification.dart';
import 'package:skillsphere/features/notifications/data/push_client.dart';
import 'package:skillsphere/features/notifications/presentation/notifications_screen.dart';
import 'package:skillsphere/features/sessions/presentation/session_details_screen.dart';

import '../../helpers/booking_fixtures.dart';
import '../../helpers/chat_fakes.dart';
import '../../helpers/chat_fixtures.dart' show conversationId;
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';

/// `GET /notifications` etc. of the backend, newest first.
class FakeNotifications {
  final items = <Map<String, dynamic>>[];
  final devices = <Object?>[];
  bool failing = false;

  /// Signs in as an ADMIN account instead of a student.
  bool admin = false;
  int _minute = 0;

  void add(String id, {String type = 'SESSION_BOOKED', String? entityId}) =>
      items.insert(0, {
        'id': id,
        'type': type,
        'title': 'Title $id',
        'body': 'Body $id',
        'entityId': entityId ?? sessionId,
        'isRead': false,
        'createdAt': DateTime.utc(2026, 12, 1, 0, _minute++).toIso8601String(),
      });

  int get unread => items.where((n) => n['isRead'] == false).length;

  FakeResponse _handle(RecordedRequest r) {
    if (failing) return FakeResponse(503, errorJson(503, 'UNAVAILABLE'));
    final id = r.path.split('/').elementAtOrNull(2);
    switch ((r.method, r.path)) {
      case ('GET', ApiPaths.notifications):
        final page = r.query['page'] as int;
        final size = r.query['pageSize'] as int;
        return FakeResponse(200, {
          'items': items.skip((page - 1) * size).take(size).toList(),
          'page': page,
          'pageSize': size,
          'total': items.length,
          'totalPages': (items.length / size).ceil(),
        });
      case ('GET', ApiPaths.notificationsUnreadCount):
        return FakeResponse(200, {'unread': unread});
      case ('POST', ApiPaths.notificationDevices):
        devices.add(r.data);
      case ('PATCH', ApiPaths.notificationsReadAll):
        for (final n in items) {
          n['isRead'] = true;
        }
      case ('PATCH', _):
        items.firstWhere((n) => n['id'] == id)['isRead'] = true;
      case ('DELETE', _):
        items.removeWhere((n) => n['id'] == id);
      default:
        return const FakeResponse(404);
    }
    return const FakeResponse(204);
  }

  /// This server plus the fake booking and chat backend.
  FakeHttpAdapter get api {
    final rest = bookingApi({
      ApiPaths.learningRequest(requestId): (_) =>
          FakeResponse(200, requestJson()),
      ApiPaths.session(sessionId): (_) => FakeResponse(200, sessionJson()),
    });
    return FakeHttpAdapter(
      (r) => r.path.startsWith(ApiPaths.notifications)
          ? _handle(r)
          : admin && r.path == ApiPaths.me
          ? FakeResponse(200, {...userJson(), 'role': 'ADMIN'})
          : rest.handler(r),
    );
  }
}

class FakePush implements PushClient {
  FakePush({this.configured = true, this.launch});

  final bool configured;
  final Map<String, dynamic>? launch;
  final _addresses = StreamController<String>.broadcast();
  final taps = StreamController<Map<String, dynamic>>.broadcast();
  bool asked = false;

  @override
  Future<bool> start() async => configured;
  @override
  Future<void> askPermission() async => asked = true;
  @override
  Future<void> register() async => _addresses.add('fid-1');
  void replaceAddress(String fid) => _addresses.add(fid);
  @override
  Stream<String> get addresses => _addresses.stream;
  @override
  Stream<void> get received => const Stream.empty();
  @override
  Stream<Map<String, dynamic>> get tapped => taps.stream;
  @override
  Future<Map<String, dynamic>?> launchedFrom() async => launch;
}

void main() {
  late FakeNotifications server;
  late TransportRecorder sockets;
  setUp(() {
    server = FakeNotifications();
    sockets = TransportRecorder();
  });

  Future<void> start(
    WidgetTester tester, {
    String? goTo,
    FakePush? push,
    InMemoryTokenStorage? storage,
  }) => pumpApp(
    tester,
    storage: storage ?? signedInStorage(),
    adapter: server.api,
    goTo: goTo,
    chatTransportFactory: sockets.create,
    overrides: [
      pushClientProvider.overrideWithValue(push ?? FakePush(configured: false)),
    ],
  );

  /// Lets the debounced refresh run.
  Future<void> refreshed(WidgetTester tester) async {
    await tester.pump(const Duration(milliseconds: 400));
    await settle(tester);
  }

  Finder tile(String id) => find.byKey(Key('notification.$id'));
  Finder badge(String count) => find.descendant(
    of: find.byKey(const Key('home.notifications')),
    matching: find.text(count),
  );
  bool looksUnread(WidgetTester tester, String id) =>
      tester.widget<ListTile>(tile(id)).tileColor != null;

  Future<void> choose(WidgetTester tester, String id, String option) async {
    await tester.tap(find.byKey(Key('notification.$id.menu')));
    await tester.pumpAndSettle();
    await tester.tap(find.text(option));
    await settle(tester);
    await refreshed(tester);
  }

  testWidgets('bell, list, mark as read, delete and mark all as read', (
    tester,
  ) async {
    for (final id in ['a', 'b', 'c', 'd']) {
      server.add(id);
    }
    await start(tester);
    expect(badge('4'), findsOneWidget);

    await tester.tap(find.byKey(const Key('home.notifications')));
    await settle(tester);
    expect(find.text('Title d'), findsOneWidget);
    expect(
      tester.getTopLeft(tile('d')).dy,
      lessThan(tester.getTopLeft(tile('a')).dy),
    );

    await choose(tester, 'd', 'Mark as read');
    expect(looksUnread(tester, 'd'), isFalse);
    expect(looksUnread(tester, 'c'), isTrue);

    await choose(tester, 'c', 'Delete');
    expect(tile('c'), findsNothing);
    expect(server.items, hasLength(3));

    await tester.tap(find.byKey(const Key('notifications.markAllRead')));
    await settle(tester);
    await refreshed(tester);
    expect(looksUnread(tester, 'a'), isFalse);
    expect(server.unread, 0);

    await tester.pageBack();
    await settle(tester);
    expect(
      tester
          .widget<Badge>(
            find.descendant(
              of: find.byKey(const Key('home.notifications')),
              matching: find.byType(Badge),
            ),
          )
          .isLabelVisible,
      isFalse,
    );
  });

  for (final (type, entityId, screen) in [
    ('LEARNING_REQUEST_RECEIVED', requestId, RequestDetailsScreen),
    ('SESSION_REMINDER', sessionId, SessionDetailsScreen),
    ('SESSION_RESCHEDULE', sessionId, SessionDetailsScreen),
    ('SESSION_DISPUTE', sessionId, SessionDetailsScreen),
    ('SESSION_DISPUTE_RESOLVED', sessionId, SessionDetailsScreen),
    ('CHAT_MESSAGE', conversationId, ChatScreen),
  ]) {
    testWidgets('tapping $type opens it and marks it as read', (tester) async {
      server.add('n', type: type, entityId: entityId);
      await start(tester, goTo: Routes.notifications);
      await tester.tap(tile('n'));
      await settle(tester);
      expect(find.byType(screen), findsOneWidget);
      expect(server.unread, 0);
      await refreshed(tester);
    });
  }

  group('admin account (Phase 12 decision H)', () {
    setUp(() => server.admin = true);

    testWidgets('tapping "New dispute" opens nothing, marks it read and keeps '
        'it in the list', (tester) async {
      server.add('n', type: 'SESSION_DISPUTE');
      await start(tester, goTo: Routes.notifications);
      await tester.tap(tile('n'));
      await settle(tester);
      await refreshed(tester);
      expect(find.byType(SessionDetailsScreen), findsNothing);
      expect(find.byType(NotificationsScreen), findsOneWidget);
      expect(tile('n'), findsOneWidget);
      expect(find.text('Title n'), findsOneWidget);
      expect(looksUnread(tester, 'n'), isFalse);
      expect(server.unread, 0);
      expect(server.items, hasLength(1));
    });

    testWidgets('other notifications still open their screen', (tester) async {
      server.add('n', type: 'CHAT_MESSAGE', entityId: conversationId);
      await start(tester, goTo: Routes.notifications);
      await tester.tap(tile('n'));
      await settle(tester);
      expect(find.byType(ChatScreen), findsOneWidget);
      await refreshed(tester);
    });
  });

  test('only an admin\'s SESSION_DISPUTE opens nothing', () {
    for (final type in NotificationType.values) {
      final student = notificationRoute(type, sessionId);
      final admin = notificationRoute(type, sessionId, admin: true);
      if (type == NotificationType.sessionDispute) {
        expect(student, Routes.session(sessionId));
        expect(admin, isNull);
      } else {
        expect(admin, student, reason: type.name);
      }
    }
  });

  testWidgets('empty list, and an error that can be retried', (tester) async {
    server.failing = true;
    await start(tester, goTo: Routes.notifications);
    expect(find.text("Couldn't load your notifications"), findsOneWidget);

    server.failing = false;
    await tester.tap(find.byKey(const Key('error.retry')));
    await settle(tester);
    expect(find.byKey(const Key('notifications.empty')), findsOneWidget);
  });

  testWidgets('a failed action shows why and changes nothing', (tester) async {
    server.add('a');
    await start(tester, goTo: Routes.notifications);
    server.failing = true;
    await choose(tester, 'a', 'Delete');
    expect(find.byType(SnackBar), findsOneWidget);
    expect(tile('a'), findsOneWidget);
  });

  testWidgets('a new notification appears without refreshing', (tester) async {
    server.add('a');
    await start(tester);
    expect(badge('1'), findsOneWidget);

    server.add('b');
    sockets.last.push(ChatSocketProtocol.notificationNew, {'id': 'b'});
    await refreshed(tester);
    expect(badge('2'), findsOneWidget);

    await tester.tap(find.byKey(const Key('home.notifications')));
    await settle(tester);
    server.add('c');
    sockets.last.push(ChatSocketProtocol.notificationNew, {'id': 'c'});
    await refreshed(tester);
    expect(tile('c'), findsOneWidget);
  });

  testWidgets('deleting and new notifications never skip or repeat one', (
    tester,
  ) async {
    for (var i = 0; i < 45; i++) {
      server.add('$i');
    }
    await start(tester, goTo: Routes.notifications);
    final container = ProviderScope.containerOf(
      tester.element(find.byType(NotificationsScreen)),
    );
    final controller = container.read(notificationsProvider.notifier);
    List<AppNotification> items() =>
        container.read(notificationsProvider).items;

    await tester.runAsync(() => controller.delete(items().first));
    await tester.runAsync(controller.loadMore);
    server.add('new');
    sockets.last.push(ChatSocketProtocol.notificationNew, {'id': 'new'});
    await refreshed(tester);
    while (container.read(notificationsProvider).hasMore) {
      await tester.runAsync(controller.loadMore);
    }
    expect(items().map((n) => n.id), server.items.map((n) => n['id']));
    await refreshed(tester);
  });

  group('push', () {
    const tap = {
      'notificationId': 'n',
      'type': 'SESSION_BOOKED',
      'entityId': sessionId,
    };

    testWidgets('registers this phone, and again when its address changes', (
      tester,
    ) async {
      final push = FakePush();
      await start(tester, push: push);
      expect(push.asked, isTrue);
      push.replaceAddress('fid-2');
      await settle(tester);
      expect(server.devices, [
        {'token': 'fid-1', 'platform': 'ANDROID'},
        {'token': 'fid-2', 'platform': 'ANDROID'},
      ]);
    });

    testWidgets('a tap opens the session and marks it as read', (tester) async {
      server.add('n');
      final push = FakePush();
      await start(tester, push: push);
      push.taps.add(tap);
      await settle(tester);
      expect(find.byType(SessionDetailsScreen), findsOneWidget);
      expect(server.unread, 0);
      await refreshed(tester);
    });

    testWidgets('an admin\'s "New dispute" tap goes Home, not to the session', (
      tester,
    ) async {
      server
        ..admin = true
        ..add('n', type: 'SESSION_DISPUTE');
      final push = FakePush();
      await start(tester, push: push);
      push.taps.add({...tap, 'type': 'SESSION_DISPUTE'});
      await settle(tester);
      expect(find.byType(SessionDetailsScreen), findsNothing);
      expect(find.byKey(const Key('home.notifications')), findsOneWidget);
      expect(server.unread, 0);
      await refreshed(tester);
    });

    testWidgets('a student\'s dispute tap still opens the session', (
      tester,
    ) async {
      server.add('n', type: 'SESSION_DISPUTE');
      final push = FakePush();
      await start(tester, push: push);
      push.taps.add({...tap, 'type': 'SESSION_DISPUTE'});
      await settle(tester);
      expect(find.byType(SessionDetailsScreen), findsOneWidget);
      await refreshed(tester);
    });

    testWidgets('a tap that starts the app opens the session over Home', (
      tester,
    ) async {
      server.add('n');
      await start(tester, push: FakePush(launch: tap));
      expect(find.byType(SessionDetailsScreen), findsOneWidget);
      await tester.pageBack();
      await refreshed(tester);
      expect(find.byKey(const Key('home.notifications')), findsOneWidget);
    });

    testWidgets('nothing starts while signed out', (tester) async {
      final push = FakePush();
      await start(tester, push: push, storage: InMemoryTokenStorage());
      expect(push.asked, isFalse);
      expect(server.devices, isEmpty);
    });

    testWidgets('without Firebase the app works with push off', (tester) async {
      await start(tester, push: FakePush(configured: false));
      expect(find.byType(SkillSphereApp), findsOneWidget);
      expect(find.byKey(const Key('home.notifications')), findsOneWidget);
      expect(server.devices, isEmpty);
    });
  });
}
