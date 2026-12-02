import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:skillsphere/core/config/app_config.dart';
import 'package:skillsphere/core/network/dio_client.dart';
import 'package:skillsphere/core/storage/token_storage.dart';
import 'package:skillsphere/features/chat/application/chat_connection.dart';
import 'package:skillsphere/features/chat/data/chat_socket.dart';
import 'package:material_ui/material_ui.dart' show AppLifecycleState;
import 'package:skillsphere/features/auth/application/auth_controller.dart';

import 'chat_fakes.dart';
import 'fakes.dart';

/// Provider overrides that replace secure storage and the network with fakes.
/// The chat socket is a fake that never touches the network (pass
/// [chatTransportFactory] to inspect it), and the app lifecycle is a stream the
/// test controls ([lifecycle], silent by default).
List<Override> fakeOverrides({
  required InMemoryTokenStorage storage,
  required FakeHttpAdapter adapter,
  ChatTransportFactory? chatTransportFactory,
  Stream<AppLifecycleState>? lifecycle,
}) => [
  appConfigProvider.overrideWithValue(
    AppConfig(apiBaseUrl: 'http://test.local/api/v1'),
  ),
  tokenStorageProvider.overrideWithValue(storage),
  httpClientAdapterProvider.overrideWithValue(adapter),
  httpLoggingProvider.overrideWithValue(false),
  chatTransportFactoryProvider.overrideWithValue(
    chatTransportFactory ?? TransportRecorder().create,
  ),
  appLifecycleStatesProvider.overrideWithValue(
    lifecycle ?? const Stream<AppLifecycleState>.empty(),
  ),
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
