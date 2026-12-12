import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Keeps the display on, without a package: the app's own Android activity
/// (`MainActivity.kt`) sets FLAG_KEEP_SCREEN_ON on its window, and iOS
/// (`AppDelegate.swift`) turns off the idle timer. Neither needs a permission,
/// and neither keeps the phone awake once the app is in the background.
class ScreenAwake {
  ScreenAwake([MethodChannel? channel])
    : _channel = channel ?? const MethodChannel('skillsphere/screen');

  final MethodChannel _channel;
  bool _on = false;

  bool get isOn => _on;

  /// Asks the platform only when the wish changes.
  Future<void> keepOn(bool on) async {
    if (on == _on) return;
    _on = on;
    try {
      await _channel.invokeMethod<void>('keepOn', on);
    } on MissingPluginException {
      // Tests and platforms without the native part: the screen behaves as usual.
    } on PlatformException {
      // The same: never worth failing a call for.
    }
  }
}

final screenAwakeProvider = Provider<ScreenAwake>((ref) {
  final awake = ScreenAwake();
  ref.onDispose(() => unawaited(awake.keepOn(false)));
  return awake;
});
