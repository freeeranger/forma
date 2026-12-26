package dev.freeranger.forma

import dev.freeranger.updates.Channel
import dev.freeranger.updates.Mode
import dev.freeranger.updates.Status
import dev.freeranger.updates.Updates
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import org.json.JSONObject

/** The app's own updates, from the updater it's built with (~/dev/app-updates). A build without it has the stand-in in src/plain. */
object AppUpdates {
    /** False in debug builds. */
    val on get() = Updates.on

    /** When it last found out what the newest version is. */
    private var checked: Long? = null

    /** As the editor's Settings › Updates wants it (UpdateStatus in packages/editor/src/lib/desktop.ts), on each change. */
    val status: Flow<JSONObject> = combine(Updates.status, Updates.mode, Updates.channel) { status, mode, channel ->
        if (status is Status.Current || status is Status.Ready) checked = System.currentTimeMillis()
        val version = when (status) {
            is Status.Ready -> status.version
            is Status.Downloading -> status.version
            else -> null
        }
        JSONObject()
            .put("current", Updates.version)
            .put("prefs", JSONObject().put("channel", channel.name.lowercase()).put("mode", mode.name.lowercase()))
            .put(
                "phase",
                when (status) {
                    is Status.Checking -> "checking"
                    is Status.Downloading -> "downloading"
                    is Status.Installing -> "installing"
                    // "ready": it goes in by itself once the app is left.
                    is Status.Ready -> if (status.later) "ready" else "available"
                    else -> "idle"
                },
            )
            .put("update", version?.let { JSONObject().put("version", it).put("channel", channel.name.lowercase()) } ?: JSONObject.NULL)
            .put("progress", (status as? Status.Downloading)?.let { it.percent / 100.0 } ?: JSONObject.NULL)
            .put("checkedAt", checked ?: JSONObject.NULL)
            .put("error", if (status is Status.Failed) "Couldn't update. Try again in a while." else JSONObject.NULL)
            .put("manual", JSONObject.NULL)
    }

    fun check() = Updates.check()

    fun install() = Updates.update()

    fun set(channel: String?, mode: String?) {
        Mode.entries.find { it.name.lowercase() == mode }?.let(Updates::setMode)
        Channel.entries.find { it.name.lowercase() == channel }?.let(Updates::setChannel)
    }

    /** An update waits while this is true: it would cut the app off. */
    fun hold(on: Boolean) {
        Updates.hold.value = on
    }
}
