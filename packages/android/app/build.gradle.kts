import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// A published build is given these (scripts/release.mjs). Others are the desktop app's version and don't update themselves.
val version = providers.gradleProperty("forma.version").orNull
    ?: (JsonSlurper().parse(file("../../desktop/package.json")) as Map<*, *>)["version"] as String
val releases = providers.gradleProperty("forma.releases").getOrElse("")

// The number Android compares. Each commit's is one higher.
val code = providers.gradleProperty("forma.code").orElse(
    providers.exec {
        workingDir = rootDir
        commandLine("git", "rev-list", "--count", "HEAD")
    }.standardOutput.asText,
)

android {
    namespace = "dev.freeranger.forma"
    compileSdk = 37
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "dev.freeranger.forma"
        minSdk = 31
        targetSdk = 37
        versionCode = code.get().trim().toInt()
        versionName = version
        buildConfigField("String", "RELEASES", "\"$releases\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Enough to install it. A published one is signed again with Forma's key (scripts/release.mjs).
            signingConfig = signingConfigs["debug"]
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions.unitTests {
        isIncludeAndroidResources = true
        // Robolectric reaches into the JDK.
        all { it.jvmArgs("--add-exports=java.base/jdk.internal.access=ALL-UNNAMED") }
    }

    packaging.resources.excludes += "/META-INF/{AL2.0,LGPL2.1,versions/**}"

    lint {
        // Prefers the newest of everything, which isn't a problem in the code.
        disable += setOf("GradleDependency", "AndroidGradlePluginVersion", "NewerVersionAvailable")
    }
}

kotlin.jvmToolchain(21)

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.09.00"))
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.core:core-ktx:1.19.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.0")
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("androidx.camera:camera-camera2:1.7.0")
    implementation("androidx.camera:camera-lifecycle:1.7.0")
    implementation("androidx.camera:camera-view:1.7.0")
    implementation("com.google.zxing:core:3.6.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")

    testImplementation("junit:junit:4.13.2")
    // The activity itself on a computer, without an emulator (BackTest).
    testImplementation("org.robolectric:robolectric:4.17")
    testImplementation("androidx.compose.ui:ui-test-junit4")
}
