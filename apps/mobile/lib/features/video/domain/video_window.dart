import '../../sessions/data/session_models.dart';

/// The video class is open from 15 minutes before the agreed start until
/// 15 minutes after the agreed end. A proposed new time doesn't count until it
/// is accepted: the session's own times are always the accepted ones.
///
/// This only decides whether the app offers the "Join" button. The backend
/// checks again and has the final say, also after a reported problem.
const videoClassMargin = Duration(minutes: 15);

DateTime videoOpensAt(LearningSession session) =>
    session.startsAt.subtract(videoClassMargin);

DateTime videoClosesAt(LearningSession session) =>
    session.endsAt.add(videoClassMargin);

// Join video class button: the time rule
bool isVideoClassOpen(LearningSession session, DateTime now) =>
    // The session must be booked, not cancelled
    session.status == SessionStatus.scheduled &&
    // From 15 minutes before the start
    !now.isBefore(videoOpensAt(session)) &&
    // Until 15 minutes after the end
    now.isBefore(videoClosesAt(session));

/// When the button has to appear or disappear next, or null if never again.
DateTime? nextVideoWindowChange(LearningSession session, DateTime now) {
  if (session.status != SessionStatus.scheduled) return null;
  if (now.isBefore(videoOpensAt(session))) return videoOpensAt(session);
  if (now.isBefore(videoClosesAt(session))) return videoClosesAt(session);
  return null;
}
