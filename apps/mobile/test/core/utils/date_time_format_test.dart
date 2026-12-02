import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/utils/date_time_format.dart';
import 'package:skillsphere/core/utils/json.dart';

/// The API sends instants in UTC ("...Z"); the app shows them in the phone's
/// time zone. A student in Bangladesh (Asia/Dhaka, UTC+06:00) sees 10:00Z as 16:00.
void main() {
  final instant = DateTime.utc(2026, 12, 20, 10);

  group('parsing API timestamps', () {
    test('a Z timestamp is the exact UTC instant', () {
      final parsed = requireDate({'t': '2026-12-20T10:00:00.000Z'}, 't');
      expect(parsed.isUtc, isTrue);
      expect(parsed, instant);
    });

    test('a +06:00 timestamp is the same instant', () {
      final parsed = requireDate({'t': '2026-12-20T16:00:00+06:00'}, 't');
      expect(parsed.isAtSameMomentAs(instant), isTrue);
    });

    test('milliseconds are kept', () {
      final parsed = requireDate({'t': '2026-12-20T10:00:00.123Z'}, 't');
      expect(parsed.millisecond, 123);
    });
  });

  Future<String> shownTime(WidgetTester tester, DateTime value) async {
    late String text;
    await tester.pumpWidget(
      MaterialApp(
        home: MediaQuery(
          data: const MediaQueryData(alwaysUse24HourFormat: true),
          child: Builder(
            builder: (context) {
              text = BookingFormat.time(context, value);
              return const SizedBox();
            },
          ),
        ),
      ),
    );
    return text;
  }

  testWidgets('times are shown in the phone time zone', (tester) async {
    final local = instant.toLocal();
    final expected =
        '${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
    expect(await shownTime(tester, instant), expected);
  });

  testWidgets(
    'on a phone set to Asia/Dhaka, 10:00 UTC is shown as 16:00',
    (tester) async {
      expect(await shownTime(tester, instant), '16:00');
    },
    // Only meaningful where the local zone is UTC+06:00 (like this dev machine
    // and phones in Bangladesh); elsewhere the general test above applies.
    skip:
        DateTime.utc(2026, 12, 20).toLocal().timeZoneOffset !=
        const Duration(hours: 6),
  );
}
