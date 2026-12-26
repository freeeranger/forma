package dev.freeranger.forma

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.ServiceCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** Keeps the app running after you've left it, only while the AI is working on something you asked for. */
class WatchService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var awake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val watcher = (application as FormaApp).watcher
        ServiceCompat.startForeground(this, ONGOING, watcher.ongoing(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        if (awake == null) {
            // The screen is off, and the phone would sleep through the answer.
            awake = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "forma:reply")
                .apply { acquire(60 * 60_000L) }
            scope.launch {
                // Done, or the app is open again: it can do without.
                combine(watcher.working, watcher.showing) { working, showing -> working.isEmpty() || showing != null }.first { it }
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    /** Android allows this a few hours a day. */
    override fun onTimeout(startId: Int, fgsType: Int) = stopSelf()

    override fun onDestroy() {
        scope.cancel()
        awake?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }

    companion object {
        private const val ONGOING = 2

        /** Called as the app is left. */
        fun start(app: FormaApp) {
            if (app.watcher.working.value.isEmpty() || !app.watcher.allowed) return
            try {
                app.startForegroundService(Intent(app as Context, WatchService::class.java))
            } catch (e: IllegalStateException) {
                // Left too long ago for Android to allow it. The reply goes on; this phone just won't say when it's done.
                Log.w("Forma", "Couldn't watch the reply", e)
            }
        }
    }
}
