package dev.freeranger.forma

import dev.freeranger.forma.updates.Channel
import dev.freeranger.forma.updates.Mode
import dev.freeranger.forma.updates.Problem
import dev.freeranger.forma.updates.Status
import dev.freeranger.forma.updates.Updates
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import org.json.JSONObject

/** The app's own updates, as the editor and the app's screens want them. */
object AppUpdates {
    /** False in a build that wasn't published. */
    val on get() = Updates.on

    /** What the app's own screens show. */
    val now get() = Updates.status

    /** As the editor's Settings › Updates wants it (UpdateStatus in packages/editor/src/lib/desktop.ts), on each change. */
    val status: Flow<JSONObject> = combine(Updates.status, Updates.mode, Updates.channel) { status, mode, channel ->
        val update = (status as? Status.Newer)?.let {
            JSONObject().put("version", it.version).put("page", it.page).put("channel", channel.name.lowercase())
        }
        JSONObject()
            .put("current", Updates.version)
            .put("prefs", JSONObject().put("channel", channel.name.lowercase()).put("mode", mode.name.lowercase()))
            .put(
                "phase",
                when (status) {
                    is Status.Checking -> "checking"
                    is Status.Downloading -> "downloading"
                    is Status.Waiting, is Status.Installing -> "installing"
                    // "ready": it goes in by itself once the app is left.
                    is Status.Ready -> if (status.later) "ready" else "available"
                    is Status.Idle, is Status.Current, is Status.Failed -> "idle"
                },
            )
            .put("update", update ?: JSONObject.NULL)
            .put("progress", (status as? Status.Downloading)?.let { it.percent / 100.0 } ?: JSONObject.NULL)
            .put("checkedAt", Updates.checkedAt ?: JSONObject.NULL)
            .put("error", (if (status is Status.Failed) Problem.Download else (status as? Status.Ready)?.problem)?.text ?: JSONObject.NULL)
            .put("manual", JSONObject.NULL)
            .put("waiting", status is Status.Waiting)
            .put("asks", Updates.asks)
    }

    /** Whether Android lets the app install anything. */
    val allowed get() = Updates.allowed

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

/** What there is to say about it, in a few words. */
val Problem.text get() = when (this) {
    Problem.Download -> "Check your connection"
    Problem.Install -> "Android didn't install it"
}
