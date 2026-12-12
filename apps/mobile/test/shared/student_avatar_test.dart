import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/shared/widgets/student_avatar.dart';

import '../helpers/booking_fixtures.dart';
import '../helpers/discovery_fixtures.dart';
import '../helpers/fakes.dart';
import '../helpers/profile_fixtures.dart';
import '../helpers/pump_app.dart';

/// Portraits come from the backend's `avatarUrl`. (Test images never load, so
/// every screen here also proves that the initial is the fallback.)
void main() {
  Map<String, dynamic> withPortrait(Map<String, dynamic> json, String url) => {
    ...json,
    'avatarUrl': url,
  };

  /// The image addresses on the current screen.
  List<String> portraits(WidgetTester tester) => [
    for (final avatar in tester.widgetList<CircleAvatar>(
      find.descendant(
        of: find.byType(StudentAvatar),
        matching: find.byType(CircleAvatar),
      ),
    ))
      if (avatar.foregroundImage case NetworkImage(:final url)) url,
  ];

  Future<void> open(
    WidgetTester tester,
    FakeHttpAdapter api, [
    String? route,
  ]) => pumpApp(tester, storage: signedInStorage(), adapter: api, goTo: route);

  testWidgets('home shows my portrait, found on the server', (tester) async {
    final user = userJson();
    user['profile'] = withPortrait(
      user['profile'] as Map<String, dynamic>,
      '/media/portraits/maya.jpg',
    );
    await open(
      tester,
      bookingApi({ApiPaths.me: (_) => FakeResponse(200, user)}),
    );
    expect(portraits(tester).single, endsWith('/media/portraits/maya.jpg'));
    expect(portraits(tester).single, startsWith('http'));
    expect(portraits(tester).single, isNot(contains('/api/v1')));
    expect(find.text('M'), findsOneWidget);
  });

  testWidgets('no portrait: only the initial', (tester) async {
    await open(tester, bookingApi());
    expect(portraits(tester), isEmpty);
    expect(find.text('M'), findsOneWidget);
  });

  testWidgets('a complete address is used as it is', (tester) async {
    const url = 'https://images.example/leo.jpg';
    await open(
      tester,
      bookingApi({
        ApiPaths.publicProfile(otherUserId): (_) =>
            FakeResponse(200, withPortrait(publicProfileJson(), url)),
      }),
      Routes.student(otherUserId),
    );
    expect(portraits(tester), [url]);
  });

  testWidgets('discovery and requests show the other student', (tester) async {
    final request = requestJson();
    request['requester'] = withPortrait(leoParticipant, '/leo.jpg');
    final api = bookingApi({
      ApiPaths.discoveryStudents: (_) =>
          FakeResponse(200, pageJson([withPortrait(leoCard, '/leo.jpg')])),
      ApiPaths.learningRequest(requestId): (_) => FakeResponse(200, request),
    });
    await open(tester, api, Routes.learningRequest(requestId));
    expect(portraits(tester).single, endsWith('/leo.jpg'));
    router(tester).go(Routes.discoverSearch);
    await settle(tester);
    expect(portraits(tester), contains(endsWith('/leo.jpg')));
  });
}
