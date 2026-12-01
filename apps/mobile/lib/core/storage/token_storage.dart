import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Where the app keeps the access and refresh tokens.
///
/// Implementations must use secure, encrypted storage. Tokens are never put
/// in SharedPreferences, plain files or long-lived app state.
abstract interface class TokenStorage {
  Future<String?> readAccessToken();
  Future<String?> readRefreshToken();
  Future<void> saveAccessToken(String token);
  Future<void> saveRefreshToken(String token);

  /// Saves both tokens returned by login or refresh.
  Future<void> saveTokens({
    required String accessToken,
    required String refreshToken,
  });

  /// Removes both tokens (logout, failed refresh).
  Future<void> clear();
}

/// [TokenStorage] backed by Flutter Secure Storage:
/// Android Keystore-protected encryption, iOS Keychain (this device only).
class SecureTokenStorage implements TokenStorage {
  SecureTokenStorage(this._storage);

  static const accessTokenKey = 'skillsphere.access_token';
  static const refreshTokenKey = 'skillsphere.refresh_token';

  /// Tokens are base64url / JWT strings: no spaces or control characters.
  static final _validToken = RegExp(r'^[A-Za-z0-9._~+/=-]{16,4096}$');

  final FlutterSecureStorage _storage;

  @override
  Future<String?> readAccessToken() => _read(accessTokenKey);

  @override
  Future<String?> readRefreshToken() => _read(refreshTokenKey);

  @override
  Future<void> saveAccessToken(String token) => _write(accessTokenKey, token);

  @override
  Future<void> saveRefreshToken(String token) => _write(refreshTokenKey, token);

  @override
  Future<void> saveTokens({
    required String accessToken,
    required String refreshToken,
  }) async {
    // Validate both first, so a bad value never leaves a half-written pair.
    _ensureValid(accessToken);
    _ensureValid(refreshToken);
    await _storage.write(key: accessTokenKey, value: accessToken);
    await _storage.write(key: refreshTokenKey, value: refreshToken);
  }

  @override
  Future<void> clear() async {
    try {
      await _storage.delete(key: accessTokenKey);
      await _storage.delete(key: refreshTokenKey);
    } catch (error) {
      // Last resort if individual deletes fail (e.g. a corrupted keystore).
      debugPrint('SecureTokenStorage: clearing failed (${error.runtimeType})');
      await _storage.deleteAll();
    }
  }

  Future<String?> _read(String key) async {
    final String? value;
    try {
      value = await _storage.read(key: key);
    } catch (error) {
      // Unreadable storage (e.g. keys lost after a backup restore): start
      // fresh instead of crashing. The user simply signs in again.
      debugPrint(
        'SecureTokenStorage: read failed (${error.runtimeType}); clearing tokens',
      );
      await clear();
      return null;
    }
    if (value == null) return null;
    if (!_validToken.hasMatch(value)) {
      await _storage.delete(key: key);
      return null;
    }
    return value;
  }

  Future<void> _write(String key, String token) async {
    _ensureValid(token);
    await _storage.write(key: key, value: token);
  }

  static void _ensureValid(String token) {
    if (!_validToken.hasMatch(token)) {
      throw ArgumentError('Refusing to store a malformed token.');
    }
  }
}

/// The platform secure storage with SkillSphere's settings.
final secureStorageProvider = Provider<FlutterSecureStorage>(
  (ref) => const FlutterSecureStorage(
    // Default: RSA-OAEP key wrapping + AES-GCM, keys in the Android Keystore.
    // resetOnError (default true) wipes unreadable data instead of crashing.
    aOptions: AndroidOptions(),
    // Readable after the first unlock, never synced to iCloud/other devices.
    iOptions: IOSOptions(
      accessibility: KeychainAccessibility.first_unlock_this_device,
    ),
  ),
);

/// Override in tests with an in-memory implementation.
final tokenStorageProvider = Provider<TokenStorage>(
  (ref) => SecureTokenStorage(ref.watch(secureStorageProvider)),
);
