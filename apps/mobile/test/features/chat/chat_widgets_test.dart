import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/features/chat/presentation/widgets/chat_widgets.dart';

/// Hosts [badge] like a list-tile trailing slot: a Row whose height is
/// bounded by the tile (56). Narrow digits (font size 8) behave like a
/// device font, where one digit is narrower than the 22 px minimum.
Widget slot(Widget badge) => MaterialApp(
  theme: ThemeData(
    textTheme: const TextTheme(
      labelSmall: TextStyle(fontSize: 8, letterSpacing: 0),
    ),
  ),
  home: Scaffold(
    body: Align(
      alignment: Alignment.topLeft,
      child: SizedBox(
        width: 200,
        height: 56,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [badge, const Icon(Icons.chevron_right_rounded)],
        ),
      ),
    ),
  ),
);

void main() {
  group('UnreadBadge', () {
    testWidgets('stays a 22 × 22 circle in a taller slot, centred vertically', (
      tester,
    ) async {
      await tester.pumpWidget(slot(const UnreadBadge(count: 3)));
      final badge = find.byType(UnreadBadge);
      expect(tester.getSize(badge), const Size(22, 22)); // not stretched to 56
      expect(tester.getCenter(badge).dy, 28);
      final decoration =
          tester
                  .widget<Container>(
                    find.descendant(
                      of: badge,
                      matching: find.byType(Container),
                    ),
                  )
                  .decoration!
              as BoxDecoration;
      expect(decoration.borderRadius, BorderRadius.circular(11));
      expect(tester.getCenter(find.text('3')), tester.getCenter(badge));
    });

    testWidgets('large counts read "99+" (same height, no overflow)', (
      tester,
    ) async {
      await tester.pumpWidget(slot(const UnreadBadge(count: 120)));
      final badge = find.byType(UnreadBadge);
      expect(find.text('99+'), findsOneWidget);
      expect(tester.getSize(badge).height, 22);
      expect(tester.getSize(badge).width, greaterThanOrEqualTo(22));
      expect(
        tester
            .getRect(badge)
            .contains(tester.getRect(find.text('99+')).topLeft),
        isTrue,
      );
      expect(find.bySemanticsLabel('120 unread'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('zero shows nothing', (tester) async {
      await tester.pumpWidget(slot(const UnreadBadge(count: 0)));
      expect(tester.getSize(find.byType(UnreadBadge)), Size.zero);
      expect(find.byType(Text), findsNothing);
    });
  });
}
