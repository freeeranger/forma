// The app as someone uses it: a separate app that taps and reads the screen, so it works on any build of it, the
// published one too (scripts/e2e.mjs runs it).
plugins {
    id("com.android.test")
}

android {
    namespace = "dev.freeranger.forma.tests"
    compileSdk = 37
    buildToolsVersion = "37.0.0"
    targetProjectPath = ":app"
    experimentalProperties["android.experimental.self-instrumenting"] = true

    defaultConfig {
        minSdk = 31
        targetSdk = 37
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
}

kotlin.jvmToolchain(21)

dependencies {
    implementation("androidx.test:runner:1.7.0")
    implementation("androidx.test.ext:junit:1.3.0")
    implementation("androidx.test.uiautomator:uiautomator:2.4.1")
}
