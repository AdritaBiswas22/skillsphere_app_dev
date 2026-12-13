import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Where the call's sound goes.
enum AudioRoute {
  speaker,
  earpiece,
  wired,
  bluetooth,

  /// Not known: iOS, tests, or Android before the call's audio has started.
  unknown;

  static AudioRoute parse(Object? value) => switch (value) {
    'speaker' => speaker,
    'earpiece' => earpiece,
    'wired' => wired,
    'bluetooth' => bluetooth,
    _ => unknown,
  };
}

class AudioRouteState {
  const AudioRouteState({this.route = AudioRoute.unknown, this.headset});

  /// The route the phone actually uses now.
  final AudioRoute route;

  /// A connected headset that the call can use ([AudioRoute.bluetooth] or
  /// [AudioRoute.wired]), or null.
  final AudioRoute? headset;
}

/// Reads the phone's real audio route, without any permission: LiveKit picks
/// the route (Bluetooth or wired headset first), and the app's own Android code
/// (`MainActivity.kt`) only reports it. Android's call-audio routing that
/// LiveKit uses on Android 12+ needs no Bluetooth permission; Android 11 and
/// older use the install-time BLUETOOTH permission that LiveKit declares.
class AudioRoutes {
  AudioRoutes([MethodChannel? channel])
    : _channel = channel ?? const MethodChannel('skillsphere/audio') {
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'changed') _changes.add(_parse(call.arguments));
    });
  }

  final MethodChannel _channel;
  final _changes = StreamController<AudioRouteState>.broadcast();

  /// Headsets connected or removed, or the route changed (while watching).
  Stream<AudioRouteState> get changes => _changes.stream;

  Future<AudioRouteState> current() async {
    try {
      return _parse(await _channel.invokeMethod<Object?>('state'));
    } on MissingPluginException {
      return const AudioRouteState();
    } on PlatformException {
      return const AudioRouteState();
    }
  }

  /// Starts or stops the native listeners. Only during a call.
  Future<void> watch(bool on) async {
    try {
      await _channel.invokeMethod<void>('watch', on);
    } on MissingPluginException {
      // iOS and tests: no route information.
    } on PlatformException {
      // The same.
    }
  }

  static AudioRouteState _parse(Object? value) {
    if (value is! Map) return const AudioRouteState();
    final headset = AudioRoute.parse(value['headset']);
    return AudioRouteState(
      route: AudioRoute.parse(value['route']),
      headset: headset == AudioRoute.unknown ? null : headset,
    );
  }
}

final audioRoutesProvider = Provider<AudioRoutes>((ref) => AudioRoutes());
