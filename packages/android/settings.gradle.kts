pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

plugins {
    id("org.gradle.toolchains.foojay-resolver-convention") version "1.0.0"
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

// The updater knows the app by this name: don't change it.
rootProject.name = "forma"
include(":app")
// The app, used from outside (scripts/e2e.mjs).
include(":tests")

// What updates the app and signs it, on the machine that publishes it (docs/development.md). Without it the app
// builds just the same, and doesn't update itself.
val updates = file("${System.getProperty("user.home")}/dev/app-updates/settings.gradle")
if (updates.exists()) apply(from = updates)
