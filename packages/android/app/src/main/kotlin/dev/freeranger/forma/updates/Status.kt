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

/** Which builds it follows: the releases, or the latest of main. */
enum class Channel {
    Stable,
    Canary;

    companion object {
        /** Canary was called Nightly before 0.5.0: it's saved as that, and a server's page can still say so. */
        fun named(name: String?) = if (name.equals("nightly", ignoreCase = true)) Canary else entries.find { it.name.equals(name, ignoreCase = true) }
    }
}

/** What an update didn't get past. */
enum class Problem { Download, Install }

/** What the updater is doing. */
sealed interface Status {
    data object Idle : Status
    data object Checking : Status
    data object Current : Status

    /** Couldn't find out whether there's a newer version. */
    data object Failed : Status

    /** There's a newer version: [page] is what's new in it. */
    sealed interface Newer : Status {
        val version: String
        val page: String
    }

    /** [later] when it'll be installed by itself once the app is left; [problem] when it was tried just now. */
    data class Ready(
        override val version: String,
        override val page: String,
        val later: Boolean = false,
        val problem: Problem? = null,
    ) : Newer
    data class Downloading(override val version: String, override val page: String, val percent: Int) : Newer

    /** Downloaded, but the app is doing something that mustn't be cut off ([Updates.hold]). */
    data class Waiting(override val version: String, override val page: String) : Newer
    data class Installing(override val version: String, override val page: String) : Newer
}
