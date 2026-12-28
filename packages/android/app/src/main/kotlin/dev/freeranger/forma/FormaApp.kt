package dev.freeranger.forma

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.pm.PackageManager
import android.util.Log
import androidx.camera.camera2.Camera2Config
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraXConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

class FormaApp : Application(), CameraXConfig.Provider {
    val servers by lazy { Servers(this) }
    val watcher by lazy { Watcher(this) }

    /** For what goes on after its screen is gone. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    override fun onCreate() {
        super.onCreate()
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannels(
            listOf(
                NotificationChannel(REPLIES, getString(R.string.channel_done), NotificationManager.IMPORTANCE_DEFAULT),
                NotificationChannel(WORKING, getString(R.string.channel_working), NotificationManager.IMPORTANCE_LOW).apply {
                    setShowBadge(false)
                },
                // Shown over what's on the screen, but without a sound.
                NotificationChannel(UPDATES, getString(R.string.channel_updates), NotificationManager.IMPORTANCE_HIGH).apply {
                    setSound(null, null)
                    setShowBadge(false)
                },
            ),
        )
    }

    /** Only the camera on the back is needed: not looking for the others makes it start sooner. */
    override fun getCameraXConfig(): CameraXConfig {
        val config = CameraXConfig.Builder.fromConfig(Camera2Config.defaultConfig()).setMinimumLoggingLevel(Log.WARN)
        if (packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA)) config.setAvailableCamerasLimiter(CameraSelector.DEFAULT_BACK_CAMERA)
        return config.build()
    }

    companion object {
        const val REPLIES = "replies"
        const val WORKING = "working"
        const val UPDATES = "updates"
    }
}
