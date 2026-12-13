import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/shared/widgets/splash_screen.dart';

void main() {
  const message = 'Starting the server. This can take up to a minute.';

  testWidgets('explains a slow start only after a few seconds', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: SplashScreen()));
    expect(find.text('SkillSphere'), findsOneWidget);
    expect(find.text(message), findsNothing);

    await tester.pump(SplashScreen.slowStartAfter);
    expect(find.text(message), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
  });

  testWidgets('closing the screen early stops the timer', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: SplashScreen()));
    await tester.pumpWidget(const SizedBox());
    await tester.pump(SplashScreen.slowStartAfter);
    expect(tester.takeException(), isNull);
  });
}
