import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// What the app needs from Firebase Cloud Messaging (tests replace it).
class PushClient {
  FirebaseMessaging get _messaging => FirebaseMessaging.instance;

  /// Starts Firebase. False when this build has no Firebase project
  /// (google-services.json / GoogleService-Info.plist): push is then off and
  /// everything else, including in-app notifications, works normally.
  Future<bool> start() async {
    try {
      await Firebase.initializeApp();
      return true;
    } on Exception {
      return false;
    }
  }

  /// Asks for permission to show notifications (the system asks only once).
  Future<void> askPermission() => _messaging.requestPermission();

  /// Makes this phone reachable; its address then arrives on [addresses].
  Future<void> register() => _messaging.register();

  /// This phone's address for push messages (its Firebase installation ID),
  /// each time it is registered or replaced by a new one.
  Stream<String> get addresses => _messaging.onRegistered;

  /// A push arrived while the app is open (the system shows nothing then).
  Stream<void> get received => FirebaseMessaging.onMessage;

  /// The data of pushes the student tapped while the app was in the background.
  Stream<Map<String, dynamic>> get tapped =>
      FirebaseMessaging.onMessageOpenedApp.map((message) => message.data);

  /// The data of the push whose tap started the app, once.
  Future<Map<String, dynamic>?> launchedFrom() async =>
      (await _messaging.getInitialMessage())?.data;
}

final pushClientProvider = Provider<PushClient>((ref) => PushClient());
