package dev.freeranger.forma.updates

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.content.edit
import dev.freeranger.forma.FormaApp
import dev.freeranger.forma.R
import java.util.concurrent.TimeUnit

/** An update you asked for closes the app, and only you can open it again: a notification is the way back in. */
class Updated : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val now = context.packageManager.getPackageInfo(context.packageName, 0)
        val asked = saved(context).getLong(ASKED, 0)
        saved(context).edit { remove(ASKED) }
        if (asked != now.longVersionCode) return
        val open = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
        val notification = NotificationCompat.Builder(context, FormaApp.UPDATES)
            .setSmallIcon(R.drawable.ic_mark)
            .setColor(context.getColor(R.color.brand))
            .setContentTitle(context.getString(R.string.updated))
            .setContentText(context.getString(R.string.updated_open, now.versionName))
            .setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
            .setAutoCancel(true)
            .setTimeoutAfter(TimeUnit.HOURS.toMillis(1))
            .build()
        context.getSystemService(NotificationManager::class.java).notify(ID, notification)
    }

    internal companion object {
        private const val ASKED = "asked"
        private const val ID = 2

        private fun saved(context: Context) = context.getSharedPreferences("updates", Context.MODE_PRIVATE)

        /** Written down at once: the app is about to be gone. */
        fun expect(context: Context, build: Build) = saved(context).edit(commit = true) { putLong(ASKED, build.code) }

        /** The app is open again. */
        fun seen(context: Context) = context.getSystemService(NotificationManager::class.java).cancel(ID)
    }
}
