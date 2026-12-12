import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/features/chat/data/chat_socket.dart';

import '../../helpers/booking_fixtures.dart';
import '../../helpers/chat_fakes.dart';
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';

/// The home screen cards follow what OTHER students do, without a refresh.
void main() {
  late List<Map<String, dynamic>> received;
  late List<Map<String, dynamic>> sessions;
  late FakeHttpAdapter api;
  late TransportRecorder sockets;

  setUp(() {
    received = [];
    sessions = [];
    sockets = TransportRecorder();
    api = bookingApi({
      ApiPaths.receivedRequests: (_) => FakeResponse(200, pageJson(received)),
      ApiPaths.sessions: (_) => FakeResponse(200, pageJson(sessions)),
    });
  });

  Future<void> start(WidgetTester tester) async {
    await pumpApp(
      tester,
      storage: signedInStorage(),
      adapter: api,
      chatTransportFactory: sockets.create,
    );
    sockets.last.accept();
    await settle(tester);
    expect(find.text('No new learning requests'), findsOneWidget);
    expect(find.text('No upcoming sessions'), findsOneWidget);
    api.requests.clear();
  }

  Future<void> changed(WidgetTester tester) async {
    sockets.last.push(ChatSocketProtocol.bookingsChanged, <String, dynamic>{});
    await settle(tester);
  }

  testWidgets('a new request and a booked session appear by themselves', (
    tester,
  ) async {
    await start(tester);
    received = [requestJson()];
    await changed(tester);
    expect(find.text('1 new learning request'), findsOneWidget);
    // One request per card: no polling and no doubled listeners.
    expect(api.count(ApiPaths.receivedRequests), 1);
    expect(api.count(ApiPaths.sessions), 1);

    received = []; // Withdrawn by the other student.
    sessions = [sessionJson()]; // They accepted my request.
    await changed(tester);
    expect(find.text('No new learning requests'), findsOneWidget);
    expect(find.text('No upcoming sessions'), findsNothing);
    expect(api.count(ApiPaths.receivedRequests), 2);
  });

  testWidgets('changes made while another screen is open are not missed', (
    tester,
  ) async {
    await start(tester);
    await tester.tap(find.byKey(const Key('home.notifications')));
    await settle(tester);
    received = [requestJson()];
    await changed(tester);
    await tester.pageBack();
    await settle(tester);
    expect(find.text('1 new learning request'), findsOneWidget);
  });

  testWidgets('changes missed while offline appear after reconnecting', (
    tester,
  ) async {
    await start(tester);
    sockets.last.drop('transport close');
    received = [requestJson()];
    await settle(tester);
    expect(find.text('No new learning requests'), findsOneWidget);
    sockets.last.accept();
    await settle(tester);
    expect(find.text('1 new learning request'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 400)); // Badge refresh.
    await settle(tester);
  });

  testWidgets('signing out stops it', (tester) async {
    await start(tester);
    await tester.tap(find.byKey(const Key('home.signOut')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('home.confirmSignOut')));
    await settle(tester);
    api.requests.clear();
    await changed(tester);
    expect(api.requests, isEmpty);
  });
}
