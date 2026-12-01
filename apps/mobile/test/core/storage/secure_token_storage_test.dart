import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/storage/token_storage.dart';

import '../../helpers/fakes.dart';

/// Simulates a broken platform keystore: every read throws.
class _ThrowingSecureStorage implements FlutterSecureStorage {
  int deleteCalls = 0;

  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.memberName == #read) {
      return Future<String?>.error(PlatformException(code: 'KeystoreError'));
    }
    if (invocation.memberName == #delete ||
        invocation.memberName == #deleteAll) {
      deleteCalls++;
      return Future<void>.value();
    }
    return super.noSuchMethod(invocation);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late SecureTokenStorage storage;

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    storage = SecureTokenStorage(const FlutterSecureStorage());
  });

  test('saves and reads both tokens', () async {
    await storage.saveTokens(
      accessToken: accessToken1,
      refreshToken: refreshToken1,
    );

    expect(await storage.readAccessToken(), accessToken1);
    expect(await storage.readRefreshToken(), refreshToken1);
  });

  test('saves the access and refresh tokens individually', () async {
    await storage.saveAccessToken(accessToken2);
    await storage.saveRefreshToken(refreshToken2);

    expect(await storage.readAccessToken(), accessToken2);
    expect(await storage.readRefreshToken(), refreshToken2);
  });

  test('returns null when nothing is stored', () async {
    expect(await storage.readAccessToken(), isNull);
    expect(await storage.readRefreshToken(), isNull);
  });

  test('clear removes both tokens', () async {
    await storage.saveTokens(
      accessToken: accessToken1,
      refreshToken: refreshToken1,
    );

    await storage.clear();

    expect(await storage.readAccessToken(), isNull);
    expect(await storage.readRefreshToken(), isNull);
  });

  test('treats a malformed stored value as missing and deletes it', () async {
    FlutterSecureStorage.setMockInitialValues({
      SecureTokenStorage.accessTokenKey: 'not a token!',
      SecureTokenStorage.refreshTokenKey: '',
    });
    const raw = FlutterSecureStorage();
    storage = SecureTokenStorage(raw);

    expect(await storage.readAccessToken(), isNull);
    expect(await storage.readRefreshToken(), isNull);
    expect(await raw.read(key: SecureTokenStorage.accessTokenKey), isNull);
  });

  test(
    'refuses to store malformed tokens and keeps the previous pair intact',
    () async {
      await storage.saveTokens(
        accessToken: accessToken1,
        refreshToken: refreshToken1,
      );

      await expectLater(
        storage.saveTokens(
          accessToken: accessToken2,
          refreshToken: 'bad token',
        ),
        throwsArgumentError,
      );
      expect(await storage.readAccessToken(), accessToken1);
      expect(await storage.readRefreshToken(), refreshToken1);
    },
  );

  test('an unreadable keystore yields null and clears the tokens instead of crashing', () async {
    final broken = _ThrowingSecureStorage();
    storage = SecureTokenStorage(broken);

    expect(await storage.readAccessToken(), isNull);
    expect(broken.deleteCalls, greaterThan(0));
  });
}
