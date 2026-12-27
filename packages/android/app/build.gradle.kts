import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// The desktop app's version; a nightly's is the next one, as there (.github/workflows/desktop.yml).
val released = (JsonSlurper().parse(file("../../desktop/package.json")) as Map<*, *>)["version"] as String
val nightly = providers.gradleProperty("nightly").isPresent
val version = if (!nightly) released else released.split(".").let { (a, b, c) -> "$a.$b.${c.toInt() + 1}" }

// Each commit's is one higher.
val commits = providers.exec {
    workingDir = rootDir
    commandLine("git", "rev-list", "--count", "HEAD")
}.standardOutput.asText.map { it.trim().toInt() }

val updater = File(System.getProperty("user.home"), "dev/app-updates/app.gradle")

android {
    namespace = "dev.freeranger.forma"
    compileSdk = 37
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "dev.freeranger.forma"
        minSdk = 31
        targetSdk = 37
        versionCode = commits.get()
        versionName = version
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // The updater brings the key the published app is signed with; without it a build can at least be installed.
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

    // AppUpdates: over the updater where there is one, else a stand-in that says there's none.
    sourceSets.named("main") {
        kotlin.directories.add(if (updater.exists()) "src/updates/kotlin" else "src/plain/kotlin")
    }

    lint {
        // Prefers the newest of everything, which isn't a problem in the code.
        disable += setOf("GradleDependency", "AndroidGradlePluginVersion", "NewerVersionAvailable")
    }
}

kotlin.jvmToolchain(21)

if (updater.exists()) apply(from = updater)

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
