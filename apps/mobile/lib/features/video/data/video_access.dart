import '../../../core/utils/json.dart';

/// What the backend gives a student to enter the video room of a session
/// (`POST /sessions/:id/video/join`).
///
/// The token is a 5-minute entry pass. It stays in memory only: it is never
/// stored, printed or shown, and [toString] leaves it out.
class VideoAccess {
  const VideoAccess({
    required this.url,
    required this.token,
    required this.expiresAt,
  });

  factory VideoAccess.fromJson(Map<String, dynamic> json) => VideoAccess(
    url: requireField<String>(json, 'url'),
    token: requireField<String>(json, 'token'),
    expiresAt: requireDate(json, 'expiresAt'),
  );

  /// The LiveKit server (`wss://...`).
  final String url;
  final String token;
  final DateTime expiresAt;

  @override
  String toString() => 'VideoAccess(expiresAt: $expiresAt)';
}
