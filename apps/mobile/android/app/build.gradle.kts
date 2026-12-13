import java.net.URI
import java.util.Base64
import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Push notifications need the Firebase project's google-services.json in this
// folder (never committed). Without it the app builds and runs with push off.
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}

// The release key: android/key.properties says where it is (never committed, see
// key.properties.example). Debug builds don't need it.
val signingFile = rootProject.file("key.properties")
val signing =
    Properties().apply {
        if (signingFile.exists()) signingFile.reader(Charsets.UTF_8).use { load(it) }
    }

fun signingValue(name: String): String = signing.getProperty(name).orEmpty().trim()

val releaseKeystore = signingValue("storeFile").ifEmpty { null }?.let { rootProject.file(it) }

/** What is wrong with the release signing, without any of its values. Null = ready. */
val signingProblem: String? = run {
    val missing =
        listOf("storeFile", "storePassword", "keyAlias", "keyPassword")
            .filter { signingValue(it).isEmpty() }
    when {
        !signingFile.exists() -> "android/key.properties is missing (copy key.properties.example)."
        missing.isNotEmpty() -> "android/key.properties has no value for: ${missing.joinToString()}."
        releaseKeystore?.isFile != true -> "the keystore named by storeFile in android/key.properties does not exist."
        signingValue("keyAlias").equals("androiddebugkey", ignoreCase = true) ->
            "android/key.properties names the debug key."
        else -> null
    }
}

/**
 * What is wrong with the API address given with --dart-define(-from-file). The
 * app checks the same when it starts (lib/core/config/app_config.dart); this
 * stops the mistake before there is an APK.
 */
fun apiAddressProblem(): String? {
    val address =
        (findProperty("dart-defines") as String?)
            .orEmpty()
            .split(",")
            .filter { it.isNotEmpty() }
            .map { String(Base64.getDecoder().decode(it), Charsets.UTF_8) }
            .lastOrNull { it.startsWith("API_BASE_URL=") }
            ?.substringAfter("=")
            ?: return "API_BASE_URL is missing. Add --dart-define-from-file=env/release.json."
    val uri = runCatching { URI(address.trim()) }.getOrNull()
    val host = uri?.host.orEmpty().lowercase()
    val public =
        Regex("""(?:[a-z0-9-]+\.)+[a-z]{2,}""").matches(host) &&
            !Regex(""".*\.(?:localhost|local|internal|lan|test|invalid|example)""").matches(host)
    return if (uri?.scheme == "https" && public) {
        null
    } else {
        "API_BASE_URL must be the online backend's https address, not a local or example one."
    }
}

// Before any release build starts. Nothing falls back to the debug key.
gradle.taskGraph.whenReady {
    val releaseTasks =
        setOf("assembleRelease", "bundleRelease", "installRelease", "packageRelease", "packageReleaseBundle")
    if (allTasks.any { it.project == project && it.name in releaseTasks }) {
        val problems = listOfNotNull(signingProblem, apiAddressProblem())
        if (problems.isNotEmpty()) {
            throw GradleException("The release build is not set up:\n" + problems.joinToString("\n") { "  - $it" })
        }
    }
}

android {
    namespace = "com.adritabiswas.skillsphere"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "com.adritabiswas.skillsphere"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (signingProblem == null) {
            create("release") {
                storeFile = releaseKeystore
                storePassword = signingValue("storePassword")
                keyAlias = signingValue("keyAlias")
                keyPassword = signingValue("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            // Null when it isn't set up: the check above then stops the build.
            signingConfig = signingConfigs.findByName("release")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
