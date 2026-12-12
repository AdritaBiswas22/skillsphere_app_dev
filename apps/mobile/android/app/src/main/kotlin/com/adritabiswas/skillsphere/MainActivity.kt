package com.adritabiswas.skillsphere

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val audioManager by lazy { getSystemService(Context.AUDIO_SERVICE) as AudioManager }
    private var audioChannel: MethodChannel? = null
    private var deviceCallback: AudioDeviceCallback? = null
    private var routeListener: AudioManager.OnCommunicationDeviceChangedListener? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val messenger = flutterEngine.dartExecutor.binaryMessenger

        // Keeps the display on during a video class (lib/features/video/data/screen_awake.dart).
        // Needs no permission, and only works while the app is on screen.
        MethodChannel(messenger, "skillsphere/screen")
            .setMethodCallHandler { call, result ->
                if (call.method == "keepOn") {
                    if (call.arguments == true) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                    result.success(null)
                } else {
                    result.notImplemented()
                }
            }

        // Reports where a video class's sound goes (lib/features/video/data/audio_routes.dart).
        // LiveKit chooses the route; this only reads it. Needs no permission.
        audioChannel = MethodChannel(messenger, "skillsphere/audio").also { channel ->
            channel.setMethodCallHandler { call, result ->
                when (call.method) {
                    "state" -> result.success(audioState())
                    "watch" -> {
                        watchAudio(call.arguments == true)
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            }
        }
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        watchAudio(false)
        audioChannel = null
        super.cleanUpFlutterEngine(flutterEngine)
    }

    /** At most one set of listeners, removed again when the call ends. */
    private fun watchAudio(on: Boolean) {
        if (on && deviceCallback == null) {
            val callback = object : AudioDeviceCallback() {
                override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>?) = sendAudioState()
                override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>?) = sendAudioState()
            }
            audioManager.registerAudioDeviceCallback(callback, Handler(Looper.getMainLooper()))
            deviceCallback = callback
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val listener = AudioManager.OnCommunicationDeviceChangedListener { sendAudioState() }
                audioManager.addOnCommunicationDeviceChangedListener(mainExecutor, listener)
                routeListener = listener
            }
        } else if (!on) {
            deviceCallback?.let { audioManager.unregisterAudioDeviceCallback(it) }
            deviceCallback = null
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                routeListener?.let { audioManager.removeOnCommunicationDeviceChangedListener(it) }
            }
            routeListener = null
        }
    }

    private fun sendAudioState() {
        audioChannel?.invokeMethod("changed", audioState())
    }

    /** "route": where the sound goes now; "headset": a connected headset the call can use. */
    private fun audioState(): Map<String, String?> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android 12+: the device chosen for calls, as LiveKit set it.
            val available = audioManager.availableCommunicationDevices.mapNotNull { kindOf(it.type) }
            mapOf(
                "route" to audioManager.communicationDevice?.let { kindOf(it.type) },
                "headset" to headsetIn(available),
            )
        } else {
            // Android 7 to 11: the older call-audio switches.
            val outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).mapNotNull { kindOf(it.type) }
            val headset = headsetIn(outputs)
            @Suppress("DEPRECATION")
            val route = when {
                audioManager.isBluetoothScoOn -> "bluetooth"
                audioManager.isSpeakerphoneOn -> "speaker"
                headset == "wired" -> "wired"
                else -> "earpiece"
            }
            mapOf("route" to route, "headset" to headset)
        }
    }

    private fun headsetIn(kinds: List<String>): String? =
        kinds.firstOrNull { it == "bluetooth" } ?: kinds.firstOrNull { it == "wired" }

    private fun kindOf(type: Int): String? = when (type) {
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        AudioDeviceInfo.TYPE_BLE_HEADSET,
        AudioDeviceInfo.TYPE_BLE_SPEAKER -> "bluetooth"
        AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
        AudioDeviceInfo.TYPE_USB_HEADSET -> "wired"
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
        else -> null
    }
}
