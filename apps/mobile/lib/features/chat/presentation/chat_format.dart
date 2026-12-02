import 'package:material_ui/material_ui.dart';

import '../../../core/utils/date_time_format.dart';

/// Chat times. Instants arrive in UTC; everything here is shown in the
/// phone's local time zone (`toLocal()`), never with a manual offset.
abstract final class ChatFormat {
  static DateTime _day(DateTime local) =>
      DateTime(local.year, local.month, local.day);

  /// Conversation list: "14:05" today, "Yesterday", "Dec 2" this year,
  /// otherwise a short date.
  static String listTime(BuildContext context, DateTime instant, DateTime now) {
    final local = instant.toLocal();
    final days = _day(now.toLocal()).difference(_day(local)).inDays;
    final l10n = MaterialLocalizations.of(context);
    if (days <= 0) return BookingFormat.time(context, instant);
    if (days == 1) return 'Yesterday';
    return local.year == now.toLocal().year
        ? l10n.formatShortMonthDay(local)
        : l10n.formatShortDate(local);
  }

  /// Day separator inside a chat: "Today", "Yesterday" or the full date.
  static String dayLabel(BuildContext context, DateTime instant, DateTime now) {
    final local = instant.toLocal();
    final days = _day(now.toLocal()).difference(_day(local)).inDays;
    if (days <= 0) return 'Today';
    if (days == 1) return 'Yesterday';
    return MaterialLocalizations.of(context).formatFullDate(local);
  }

  /// Whether two instants fall on the same local day.
  static bool sameDay(DateTime a, DateTime b) =>
      _day(a.toLocal()) == _day(b.toLocal());

  /// Characters as the backend counts them (Unicode code points).
  static int length(String text) => text.runes.length;

  /// The backend's limit for one message.
  static const maxLength = 2000;
}
