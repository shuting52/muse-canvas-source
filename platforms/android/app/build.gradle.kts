plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// Release signing material can come from either Gradle properties
// (-PSIGNING_KEYSTORE_PATH=... / gradle.properties / ~/.gradle/gradle.properties)
// or environment variables (GitHub Actions Secrets). SIGNING_STORE_FILE is
// kept as a legacy alias for SIGNING_KEYSTORE_PATH.
val signingValue: (String) -> String? = { name ->
    (project.findProperty(name) as String?)?.takeIf { it.isNotBlank() }
        ?: System.getenv(name)?.takeIf { it.isNotBlank() }
}

val releaseStorePath: String? =
    signingValue("SIGNING_KEYSTORE_PATH") ?: signingValue("SIGNING_STORE_FILE")
val releaseStorePassword: String? = signingValue("SIGNING_STORE_PASSWORD")
val releaseKeyAlias: String? = signingValue("SIGNING_KEY_ALIAS")
val releaseKeyPassword: String? = signingValue("SIGNING_KEY_PASSWORD")
val hasReleaseKeystore: Boolean =
    !releaseStorePath.isNullOrEmpty() && !releaseStorePassword.isNullOrEmpty()

android {
    namespace = "top.muse.canvas"
    compileSdk = 35

    defaultConfig {
        applicationId = "top.muse.canvas"
        minSdk = 26
        targetSdk = 34
        versionCode = 46
        versionName = "0.12.0"
        buildConfigField(
            "String",
            "UPDATE_URL",
            "\"https://github.com/shuting52/muse-canvas-source/releases/latest/download/version.json\"",
        )
    }

    buildFeatures {
        // MainActivity reads BuildConfig.VERSION_CODE / VERSION_NAME and the
        // default in-app update manifest URL.
        buildConfig = true
        // v0.12.0: native Compose + Backdrop 2.0.1 liquid-glass Home / Settings.
        compose = true
    }

    // v0.11.2: release builds run R8 via assembleRelease; skip the separate
    // lint-vital pass (it needs an extra lint-gradle artifact and is not part
    // of the release verification pipeline / offline CI cache).
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }

    // Unified release signing: one fixed keystore so every release installs
    // over the previous one. v1 + v2 + v3 signing are all enabled. Without
    // release keystore properties/secrets the release build falls back to
    // the debug signing config, so `gradle assembleDebug` and local
    // `gradle assembleRelease` still work; CI with secrets produces the
    // properly signed v1+v2+v3 APK.
    signingConfigs {
        create("release") {
            if (hasReleaseKeystore) {
                storeFile = file(releaseStorePath!!)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias ?: "musecanvas"
                keyPassword = releaseKeyPassword ?: releaseStorePassword
                storeType = when {
                    releaseStorePath.endsWith(".jks", ignoreCase = true) -> "JKS"
                    releaseStorePath.endsWith(".keystore", ignoreCase = true) -> "JKS"
                    else -> "PKCS12"
                }
            }
            enableV1Signing = true
            enableV2Signing = true
            enableV3Signing = true
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
        }
        release {
            // v0.11.2: R8 code shrinking + obfuscation + resource shrinking.
            // proguard-rules.pro keeps only the @JavascriptInterface bridge
            // and its supporting classes; internal logic is obfuscated.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            signingConfig = if (hasReleaseKeystore) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    // FileProvider for handing the downloaded update APK to the installer.
    implementation("androidx.core:core:1.13.1")
    // AndroidX WebKit: WebSettingsCompat.setRequestedWithHeaderOriginAllowList
    // stops Android WebView from sending `X-Requested-With: top.muse.canvas`
    // (which Muse.ai was rejecting).
    implementation("androidx.webkit:webkit:1.12.1")
    // v0.9.0: native OkHttp WebSocket bridge for the Muse direct-mode Noise WS
    // (attaches Origin/UA/cookies and exposes the real HTTP upgrade status).
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // v0.12.0: native Jetpack Compose + Backdrop 2.0.1 liquid-glass Home.
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.activity:activity-compose:1.9.3")
}
