import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
    id("com.google.gms.google-services")
}

// Release signing comes from android/key.properties (never committed; see key.properties.example and
// docs/runbooks/mobile-release.md). A release build never falls back to the debug key.
val keystoreFile = rootProject.file("key.properties")
val keystoreProperties = Properties().apply {
    if (keystoreFile.exists()) FileInputStream(keystoreFile).use { load(it) }
}

android {
    namespace = "africa.sinolink.sinolink"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Both come from pubspec.yaml: version: 1.2.3+45 means name 1.2.3, code 45.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    // Needed for the per-flavour app name (resValue below); recent Android Gradle Plugin versions turn it off by default.
    buildFeatures {
        resValues = true
    }

    // One codebase, two apps (SDD: Buyer and Partner flavours). Each is a separate listing with its own id, so a
    // person cannot end up with the wrong app's screens. The app also refuses sign-in for the other side's accounts.
    flavorDimensions += "role"
    productFlavors {
        create("buyer") {
            dimension = "role"
            applicationId = "africa.sinolink.buyer"
            resValue("string", "app_name", "SinoLink")
        }
        create("partner") {
            dimension = "role"
            applicationId = "africa.sinolink.partner"
            resValue("string", "app_name", "SinoLink Partner")
        }
    }

    signingConfigs {
        create("release") {
            if (keystoreFile.exists()) {
                keyAlias = keystoreProperties["keyAlias"] as String
                keyPassword = keystoreProperties["keyPassword"] as String
                storeFile = file(keystoreProperties["storeFile"] as String)
                storePassword = keystoreProperties["storePassword"] as String
            }
        }
    }

    buildTypes {
        release {
            // Unsigned when there is no key.properties: Play and adb both refuse such a file, which is the safe failure.
            signingConfig = if (keystoreFile.exists()) signingConfigs.getByName("release") else null
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

flutter {
    source = "../.."
}
