package dev.freeranger.forma

import dev.freeranger.forma.updates.Channel
import dev.freeranger.forma.updates.Mode
import dev.freeranger.forma.updates.Status
import dev.freeranger.forma.updates.Updates
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import org.json.JSONObject

/** The app's own updates, as the editor and the app's screens want them. */
object AppUpdates {
    /** False in a build that wasn't published. */
    val on get() = Updates.on

    /** When it last found out what the newest version is. */
    private var checked: Long? = null

    /** As the editor's Settings › Updates wants it (UpdateStatus in packages/editor/src/lib/desktop.ts), on each change. */
    val status: Flow<JSONObject> = combine(Updates.status, Updates.mode, Updates.channel) { status, mode, channel ->
        if (status is Status.Current || status is Status.Ready) checked = System.currentTimeMillis()
        val update = when (status) {
            is Status.Ready -> JSONObject().put("version", status.version).put("page", status.page)
            is Status.Downloading -> JSONObject().put("version", status.version)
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
            .put("update", update?.put("channel", channel.name.lowercase()) ?: JSONObject.NULL)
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
