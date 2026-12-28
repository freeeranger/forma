package dev.freeranger.forma.updates

/** What happens when there's a newer version. */
enum class Mode {
    /** Never looks by itself. */
    Off,

    /** Shows it's there, and installs it when told to. */
    Ask,

    /** Installs it once the app has been left. The first time, Android has to ask, so that works like [Ask]. */
    Auto,
}

/** Which builds it follows: the releases, or main's of each night. */
enum class Channel { Stable, Nightly }

/** What the updater is doing. */
sealed interface Status {
    data object Idle : Status
    data object Checking : Status
    data object Current : Status

    /** [later] when it'll be installed by itself once the app is left. */
    data class Ready(val version: String, val page: String, val later: Boolean = false) : Status
    data class Downloading(val version: String, val percent: Int) : Status
    data object Installing : Status
    data object Failed : Status
}
