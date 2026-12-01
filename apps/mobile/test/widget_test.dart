import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/app.dart';

import 'helpers/fakes.dart';
import 'helpers/test_container.dart';

/// Smoke test: the app starts and shows the splash screen while it checks the session.
void main() {
  testWidgets('the app starts on the splash screen', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: fakeOverrides(
          storage: InMemoryTokenStorage(),
          adapter: FakeHttpAdapter((_) => const FakeResponse(404)),
        ),
        child: const SkillSphereApp(),
      ),
    );

    expect(find.text('SkillSphere'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    // Let the startup check finish so no work is left pending after the test.
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pumpAndSettle();
  });
}
