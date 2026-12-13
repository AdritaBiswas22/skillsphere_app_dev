import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// App-wide settings that differ between environments.
///
/// The API address comes from a build-time setting, e.g.
///   flutter run --dart-define-from-file=env/dev.json
/// Without it, the default points the Android emulator at the backend running
/// on this PC (`10.0.2.2` is the emulator's name for the PC's `localhost`).
class AppConfig {
  AppConfig({
    required String apiBaseUrl,
    this.connectTimeout = const Duration(seconds: 10),
    // The free online server sleeps when nobody uses it and needs about a
    // minute to start. Giving up earlier looks like a broken app.
    this.receiveTimeout = const Duration(seconds: 90),
  }) : apiBaseUrl = _normalize(apiBaseUrl);

  /// Reads `API_BASE_URL` from `--dart-define` / `--dart-define-from-file`.
  factory AppConfig.fromEnvironment() {
    const url = String.fromEnvironment(
      'API_BASE_URL',
      defaultValue: defaultApiBaseUrl,
    );
    final config = AppConfig(apiBaseUrl: url);
    // A release must never send tokens over unencrypted HTTP, and never look
    // for the backend on the phone itself or in a home network.
    if (kReleaseMode && !isPublicHttps(config.apiBaseUrl)) {
      throw StateError(
        "API_BASE_URL must be the online backend's https:// address in "
        'release builds.',
      );
    }
    return config;
  }

  /// Whether [url] uses https and a public internet name: no `localhost`, no
  /// IP address and no reserved ending. android/app/build.gradle.kts checks
  /// the same before it builds a release.
  static bool isPublicHttps(String url) {
    final uri = Uri.tryParse(url);
    if (uri == null || !uri.isScheme('https')) return false;
    final host = uri.host.toLowerCase();
    return RegExp(r'^(?:[a-z0-9-]+\.)+[a-z]{2,}$').hasMatch(host) &&
        !RegExp(r'\.(?:localhost|local|internal|lan|test|invalid|example)$')
            .hasMatch(host);
  }

  static const defaultApiBaseUrl = 'http://10.0.2.2:3000/api/v1';

  /// e.g. `http://10.0.2.2:3000/api/v1` (never ends with a slash).
  final String apiBaseUrl;

  /// The server root without the REST prefix, e.g. `http://10.0.2.2:3000`.
  /// Socket.IO namespaces live here (`<serverOrigin>/chat`), NOT under /api/v1.
  String get serverOrigin {
    final uri = Uri.parse(apiBaseUrl);
    return Uri(
      scheme: uri.scheme,
      host: uri.host,
      port: uri.hasPort ? uri.port : null,
    ).toString();
  }

  final Duration connectTimeout;
  final Duration receiveTimeout;

  static String _normalize(String url) {
    final uri = Uri.tryParse(url.trim());
    if (uri == null ||
        !(uri.isScheme('http') || uri.isScheme('https')) ||
        uri.host.isEmpty) {
      throw ArgumentError.value(url, 'apiBaseUrl', 'must be an http(s) URL');
    }
    return uri.toString().replaceFirst(RegExp(r'/+$'), '');
  }
}

/// Override this provider in tests to use a different configuration.
final appConfigProvider = Provider<AppConfig>(
  (ref) => AppConfig.fromEnvironment(),
);
