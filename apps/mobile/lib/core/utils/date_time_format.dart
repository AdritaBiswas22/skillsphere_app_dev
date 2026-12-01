import 'package:material_ui/material_ui.dart';

/// Date/time display for bookings. Times arrive from the API in UTC and are
/// always shown in the phone's local time zone, formatted for the user's
/// locale and 12/24-hour setting.
abstract final class BookingFormat {
  static String date(BuildContext context, DateTime instant) =>
      MaterialLocalizations.of(context).formatMediumDate(instant.toLocal());

  static String time(BuildContext context, DateTime instant) =>
      MaterialLocalizations.of(context).formatTimeOfDay(
        TimeOfDay.fromDateTime(instant.toLocal()),
        alwaysUse24HourFormat: MediaQuery.alwaysUse24HourFormatOf(context),
      );

  /// "Tuesday, December 15, 2026 · 14:30 – 15:30"
  static String range(BuildContext context, DateTime start, DateTime end) =>
      '${MaterialLocalizations.of(context).formatFullDate(start.toLocal())} · '
      '${time(context, start)} – ${time(context, end)}';

  /// 90 -> "1 h 30 min", 60 -> "1 h", 45 -> "45 min".
  static String duration(int minutes) {
    final h = minutes ~/ 60;
    final m = minutes % 60;
    if (h == 0) return '$m min';
    return m == 0 ? '$h h' : '$h h $m min';
  }

  /// Shown under booking times so nobody is confused about the zone.
  static const localTimeNote = "Times are shown in your phone's time zone.";
}
