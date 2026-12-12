import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/config/app_config.dart';

void main() {
  group('the API address of a release build', () {
    test('is an https address on the internet', () {
      for (final url in [
        'https://api.skillsphere-online.com/api/v1',
        'https://skillsphere-api.onrender.com/api/v1',
        'https://API.Skillsphere-Online.com:8443/api/v1',
      ]) {
        expect(AppConfig.isPublicHttps(url), isTrue, reason: url);
      }
    });

    test('is never unencrypted, local or an example', () {
      for (final url in [
        AppConfig.defaultApiBaseUrl,
        'http://localhost:3000/api/v1',
        'http://api.skillsphere-online.com/api/v1',
        'https://localhost/api/v1',
        'https://localhost:3000/api/v1',
        'https://LOCALHOST/api/v1',
        'https://127.0.0.1/api/v1',
        'https://10.0.2.2:3000/api/v1',
        'https://192.168.0.10/api/v1',
        'https://[::1]/api/v1',
        'https://my-laptop/api/v1',
        'https://my-laptop.local/api/v1',
        'https://your-backend.example/api/v1',
        'ftp://api.skillsphere-online.com',
        'https://',
        '',
      ]) {
        expect(AppConfig.isPublicHttps(url), isFalse, reason: url);
      }
    });
  });

  test('debug builds still use the backend on this PC by default', () {
    expect(
      AppConfig.fromEnvironment().apiBaseUrl,
      'http://10.0.2.2:3000/api/v1',
    );
  });
}
