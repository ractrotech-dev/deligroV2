import java.util.Properties
import java.io.FileInputStream

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Release signing comes from android/key.properties (gitignored) — the same
// deligro-release.jks / "vendor" alias the Capacitor Partner app was signed with, or
// Android refuses the update. See docs/FLUTTER_SETUP.md, "Deligro-specific rules".
val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(FileInputStream(keystorePropertiesFile))
}

android {
    namespace = "com.ractrotech.deligro.partner"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // Must stay the Capacitor Partner app's ID so this installs as an update.
        applicationId = "com.ractrotech.deligro.partner"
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
        if (keystorePropertiesFile.exists()) {
            create("release") {
                keyAlias = keystoreProperties["keyAlias"] as String
                keyPassword = keystoreProperties["keyPassword"] as String
                storeFile = file(keystoreProperties["storeFile"] as String)
                storePassword = keystoreProperties["storePassword"] as String
            }
        }
    }

    // `flutter build apk --target-platform android-arm,android-arm64` (the one
    // APK for every phone) still packs two small plugin libraries for x86_64.
    // A device that prefers x86_64 (a Chromebook, the PC emulator) then picks
    // that folder, finds no Flutter engine and crashes at launch. Leave the
    // folder out whenever x86_64 was not asked for.
    val targetPlatforms = (findProperty("target-platform") as String?).orEmpty()
    if (targetPlatforms.isNotEmpty() && !targetPlatforms.contains("android-x64")) {
        packaging { jniLibs { excludes += "**/x86_64/*.so" } }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            // Without key.properties the release build falls back to debug keys:
            // fine for testing on a phone, but that APK cannot update the live app.
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            signingConfig = if (keystorePropertiesFile.exists()) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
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

// The ring's OneSignal extension (RingNotificationExtension.kt) compiles
// against the SDK directly; same version the vendored onesignal_flutter uses.
dependencies {
    implementation("com.onesignal:OneSignal:5.10.2")
    implementation("androidx.core:core-ktx:1.13.1")
}
