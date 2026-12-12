import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    // Keeps the display on during a video class (lib/features/video/data/screen_awake.dart).
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "SkillSphereScreen") {
      FlutterMethodChannel(name: "skillsphere/screen", binaryMessenger: registrar.messenger())
        .setMethodCallHandler { call, result in
          if call.method == "keepOn" {
            UIApplication.shared.isIdleTimerDisabled = (call.arguments as? Bool) ?? false
            result(nil)
          } else {
            result(FlutterMethodNotImplemented)
          }
        }
    }
  }
}
