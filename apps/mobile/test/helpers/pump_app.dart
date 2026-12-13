import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/app.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/features/chat/data/chat_socket.dart';

import 'fakes.dart';
import 'test_container.dart';

/// Lets fake-network futures finish (real async), then lets the UI settle.
Future<void> settle(WidgetTester tester) async {
  await tester.runAsync(
    () => Future<void>.delayed(const Duration(milliseconds: 60)),
  );
  await tester.pumpAndSettle();
}

/// Starts the real app with fake storage and a fake server, on a phone-sized screen.
Future<void> pumpApp(
  WidgetTester tester, {
  required InMemoryTokenStorage storage,
  required FakeHttpAdapter adapter,
  String? goTo,
  List<Override> overrides = const [],
  ChatTransportFactory? chatTransportFactory,

  /// App lifecycle changes the test sends (none by default).
  Stream<AppLifecycleState>? lifecycle,
}) async {
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 2.625;
  addTearDown(tester.view.reset);

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        ...fakeOverrides(
          storage: storage,
          adapter: adapter,
          chatTransportFactory: chatTransportFactory,
          lifecycle: lifecycle,
        ),
        ...overrides,
      ],
      child: const SkillSphereApp(),
    ),
  );
  await settle(tester);
  if (goTo != null) {
    router(tester).go(goTo);
    await settle(tester);
  }
}

/// The app's GoRouter (to open a route the way a link would).
dynamic router(WidgetTester tester) =>
    ProviderScope.containerOf(tester.element(find.byType(SkillSphereApp)))
        .read(routerProvider);

/// Scrolls [finder] into view, then taps it (like a user on a phone).
Future<void> tapOn(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
}

/// Types into the field with [key].
Future<void> typeInto(WidgetTester tester, String key, String text) async {
  final field = find.byKey(Key(key));
  await tester.ensureVisible(field);
  await tester.enterText(field, text);
}

/// A fake server built from per-path handlers; unknown paths answer 404.
FakeHttpAdapter fakeApi(
  Map<String, FakeResponse Function(RecordedRequest r)> routes,
) => FakeHttpAdapter((r) => routes[r.path]?.call(r) ?? const FakeResponse(404));

/// Backend-shaped `{ message }` body.
Map<String, dynamic> messageJson(String message) => {'message': message};
