import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:skillsphere/core/config/app_config.dart';
import 'package:skillsphere/core/network/dio_client.dart';
import 'package:skillsphere/core/storage/token_storage.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';

import 'fakes.dart';

/// Provider overrides that replace secure storage and the network with fakes.
List<Override> fakeOverrides({
  required InMemoryTokenStorage storage,
  required FakeHttpAdapter adapter,
}) => [
  appConfigProvider.overrideWithValue(
    AppConfig(apiBaseUrl: 'http://test.local/api/v1'),
  ),
  tokenStorageProvider.overrideWithValue(storage),
  httpClientAdapterProvider.overrideWithValue(adapter),
  httpLoggingProvider.overrideWithValue(false),
];

/// Reads the auth controller and waits until the startup check has finished.
Future<AuthState> settledAuthState(ProviderContainer container) async {
  container.read(authControllerProvider);
  for (var i = 0; i < 200; i++) {
    final state = container.read(authControllerProvider);
    if (state is! AuthLoading) return state;
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
  throw StateError('Auth state never left AuthLoading');
}
