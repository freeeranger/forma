package dev.freeranger.forma

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/** A reply the AI is working on: the chat, in the design at [path], called [name]. */
data class Reply(val server: String, val path: String, val chat: String, val name: String) {
    val design get() = "$server$path"
    val id get() = "$design#$chat"
}

/**
 * Says when the AI is done, or asks something, unless you're looking at that design. It asks the server, which answers
 * once there's something to say (GET …/api/chats/:id/status). WatchService keeps it going while the app isn't open.
 */
class Watcher(private val app: Context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val notifications = app.getSystemService(NotificationManager::class.java)

    private val _working = MutableStateFlow<Map<String, Reply>>(emptyMap())
    val working: StateFlow<Map<String, Reply>> = _working.asStateFlow()

    /** The address of the page in front of you; null while the app isn't. */
    private val _showing = MutableStateFlow<String?>(null)
    val showing: StateFlow<String?> = _showing.asStateFlow()

    fun show(page: String?) {
        _showing.value = page?.substringBefore('?')?.substringBefore('#')
        val design = _showing.value ?: return
        // You're there now: what it had to say about this design is old.
        for (shown in notifications.activeNotifications) if (shown.tag?.startsWith("$design#") == true) notifications.cancel(shown.tag, REPLY)
    }

    val allowed get() = notifications.areNotificationsEnabled()

    fun watch(reply: Reply) {
        if (reply.id in _working.value) return
        _working.update { it + (reply.id to reply) }
        scope.launch {
            try {
                follow(reply)
            } finally {
                _working.update { it - reply.id }
            }
        }
    }

    private class Status(val state: String, val text: String)

    private suspend fun follow(reply: Reply) {
        // The message is only on its way when the page says so: first see the reply start.
        val asked = TimeSource.Monotonic.markNow()
        var last = "done"
        while (last != "running" && last != "asking") {
            if (asked.elapsedNow() > 20.seconds) return
            delay(500.milliseconds)
            last = try {
                status(reply, null)?.state ?: "done"
            } catch (_: IOException) {
                "done"
            }
        }
        var heard = TimeSource.Monotonic.markNow()
        if (last == "asking") status(reply, null)?.let { say(reply, it) }
        while (true) {
            val now = try {
                status(reply, last) ?: return
            } catch (_: IOException) {
                // No connection, or the server is starting again.
                if (heard.elapsedNow() > 30.minutes) return
                delay(5.seconds)
                continue
            }
            heard = TimeSource.Monotonic.markNow()
            if (now.state == last) continue
            last = now.state
            if (last != "running") say(reply, now)
            if (last != "running" && last != "asking") return
        }
    }

    /** How the reply is going; waits a while for it to be something else than [unlike]. Null: that chat is gone, or this phone is out. */
    private fun status(reply: Reply, unlike: String?): Status? {
        val query = if (unlike == null) "" else "?unlike=$unlike"
        val address = "${reply.design}/api/chats/${URLEncoder.encode(reply.chat, "UTF-8")}/status$query"
        val connection = URL(address).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 45_000
            connection.instanceFollowRedirects = false
            CookieManager.getInstance().getCookie(reply.server)?.let { connection.setRequestProperty("Cookie", it) }
            return when (val code = connection.responseCode) {
                200 -> JSONObject(connection.inputStream.bufferedReader().use { it.readText() }).let { Status(it.getString("state"), it.optString("text")) }
                in 500..599 -> throw IOException("status $code")
                else -> null
            }
        } finally {
            connection.disconnect()
        }
    }

    private fun say(reply: Reply, status: Status) {
        if (_showing.value == reply.design) return
        if (app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && android.os.Build.VERSION.SDK_INT >= 33) return
        val text = when (status.state) {
            "asking" -> "Needs your answer: ${status.text}"
            "failed" -> "Couldn't finish: ${status.text}"
            else -> status.text.ifBlank { "Done" }
        }
        val notification = NotificationCompat.Builder(app, FormaApp.REPLIES)
            .setSmallIcon(R.drawable.ic_mark)
            .setColor(app.getColor(R.color.brand))
            .setContentTitle(reply.name.ifBlank { app.getString(R.string.app_name) })
            .setContentText(text.replace('\n', ' '))
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(open(app, reply))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .build()
        notifications.notify(reply.id, REPLY, notification)
    }

    /** What the service shows while it's waiting. */
    fun ongoing(): Notification {
        val replies = _working.value.values
        val one = replies.singleOrNull()
        return NotificationCompat.Builder(app, FormaApp.WORKING)
            .setSmallIcon(R.drawable.ic_mark)
            .setColor(app.getColor(R.color.brand))
            .setContentTitle(if (one == null) "The AI is working" else "The AI is working on ${one.name}")
            .setContentIntent(open(app, one))
            .setOngoing(true)
            .setSilent(true)
            .setProgress(0, 0, true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .build()
    }

    companion object {
        private const val REPLY = 1

        private fun open(context: Context, reply: Reply?): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (reply != null) {
                intent.setAction(MainActivity.OPEN_CHAT)
                    .putExtra("server", reply.server)
                    .putExtra("path", reply.path)
                    .putExtra("chat", reply.chat)
            }
            return PendingIntent.getActivity(
                context,
                reply?.id.hashCode(),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
