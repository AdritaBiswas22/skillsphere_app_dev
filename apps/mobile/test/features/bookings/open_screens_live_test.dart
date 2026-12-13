import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/features/chat/data/chat_socket.dart';
import 'package:skillsphere/shared/widgets/async_views.dart';

import '../../helpers/booking_fixtures.dart';
import '../../helpers/chat_fakes.dart';
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';

/// Request and session screens that are already open follow what the OTHER
/// student does, without a refresh.
void main() {
  late Map<String, dynamic> request;
  late Map<String, dynamic> session;
  late List<Map<String, dynamic>> received;
  late List<Map<String, dynamic>> sessions;
  late bool offline;
  late FakeHttpAdapter api;
  late TransportRecorder sockets;

  setUp(() {
    request = requestJson(iAmRecipient: false);
    session = sessionJson();
    received = [requestJson()];
    sessions = [sessionJson()];
    offline = false;
    sockets = TransportRecorder();
    FakeResponse answer(Object body) =>
        offline ? const FakeResponse.offline() : FakeResponse(200, body);
    api = bookingApi({
      ApiPaths.learningRequest(requestId): (_) => answer(request),
      ApiPaths.session(sessionId): (_) => answer(session),
      ApiPaths.receivedRequests: (_) => answer(pageJson(received)),
      ApiPaths.sessions: (_) => answer(pageJson(sessions)),
    });
  });

  Future<void> open(WidgetTester tester, String route) async {
    await pumpApp(
      tester,
      storage: signedInStorage(),
      adapter: api,
      chatTransportFactory: sockets.create,
    );
    sockets.last.accept();
    await settle(tester);
    router(tester).push(route);
    await settle(tester);
    api.requests.clear();
  }

  Future<void> changed(WidgetTester tester) async {
    sockets.last.push(ChatSocketProtocol.bookingsChanged, <String, dynamic>{});
    await settle(tester);
  }

  Finder key(String name) => find.byKey(Key(name));

  for (final (status, label) in [
    ('ACCEPTED', 'Accepted'),
    ('REJECTED', 'Declined'),
  ]) {
    testWidgets('an open request shows that it was $status', (tester) async {
      await open(tester, Routes.learningRequest(requestId));
      expect(key('requestDetail.cancel'), findsOneWidget);
      request = requestJson(iAmRecipient: false, status: status);
      await changed(tester);
      expect(find.text(label), findsOneWidget);
      expect(key('requestDetail.cancel'), findsNothing);
      expect(api.count(ApiPaths.learningRequest(requestId)), 1);
    });
  }

  testWidgets('a request withdrawn by the sender can no longer be accepted', (
    tester,
  ) async {
    request = requestJson();
    await open(tester, Routes.learningRequest(requestId));
    expect(key('requestDetail.accept'), findsOneWidget);
    request = requestJson(status: 'CANCELLED');
    await changed(tester);
    expect(key('requestDetail.accept'), findsNothing);
  });

  testWidgets('an open session follows a proposal, its answer and the end', (
    tester,
  ) async {
    await open(tester, Routes.session(sessionId));
    expect(key('sessionDetail.acceptProposal'), findsNothing);
    session = sessionJson(proposal: proposalJson(byMe: false));
    await changed(tester);
    expect(key('sessionDetail.acceptProposal'), findsOneWidget);

    session = sessionJson(); // Withdrawn again.
    await changed(tester);
    expect(key('sessionDetail.acceptProposal'), findsNothing);
    expect(key('sessionDetail.cancel'), findsOneWidget);

    session = sessionJson(status: 'COMPLETED', completedBy: otherUserId);
    await changed(tester);
    expect(key('sessionDetail.cancel'), findsNothing);
    expect(api.count(ApiPaths.session(sessionId)), 3);
  });

  testWidgets('open lists update in place and survive a failed refresh', (
    tester,
  ) async {
    await open(tester, Routes.learningRequests);
    received = [requestJson(id: 'new'), requestJson()];
    sockets.last.push(ChatSocketProtocol.bookingsChanged, <String, dynamic>{});
    await tester.pump();
    expect(find.byType(LoadingView), findsNothing);
    await settle(tester);
    expect(key('request.new'), findsOneWidget);

    offline = true;
    received = [];
    await changed(tester);
    expect(key('request.new'), findsOneWidget);
  });

  testWidgets('a session booked or cancelled elsewhere updates the open list', (
    tester,
  ) async {
    await open(tester, Routes.mySessions);
    sessions = [sessionJson(id: 'new')];
    await changed(tester);
    expect(key('session.new'), findsOneWidget);
    expect(key('session.$sessionId'), findsNothing);
  });

  testWidgets('changes missed while offline appear after reconnecting', (
    tester,
  ) async {
    await open(tester, Routes.session(sessionId));
    sockets.last.drop('transport close');
    session = sessionJson(status: 'CANCELLED', cancelledBy: otherUserId);
    await settle(tester);
    expect(key('sessionDetail.cancel'), findsOneWidget);
    sockets.last.accept();
    await settle(tester);
    expect(key('sessionDetail.cancel'), findsNothing);
    await tester.pump(const Duration(milliseconds: 400)); // Badge refresh.
    await settle(tester);
  });

  testWidgets('a failed refresh keeps the new time being chosen', (
    tester,
  ) async {
    await open(tester, Routes.rescheduleSession(sessionId));
    offline = true;
    await changed(tester);
    expect(key('reschedule.submit'), findsOneWidget);
  });

  testWidgets('a closed screen no longer loads anything', (tester) async {
    await open(tester, Routes.session(sessionId));
    await tester.pageBack();
    await settle(tester);
    api.requests.clear();
    await changed(tester);
    expect(api.count(ApiPaths.session(sessionId)), 0);
  });
}
