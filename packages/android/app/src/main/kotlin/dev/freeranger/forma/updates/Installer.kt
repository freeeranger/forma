package dev.freeranger.forma.updates

import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageInstaller.SessionParams
import android.content.pm.PackageManager
import android.os.Build
import java.io.File
import java.io.IOException

/** Hands a downloaded APK to Android, which checks it's signed with the same key and replaces the app. */
internal object Installer {
    /** The install under way: news of one that was given up no longer matters. */
    @Volatile
    var current = 0

    /** Whether Android will do it without asking: it does once the app was last installed by itself. */
    fun silent(context: Context): Boolean {
        val packages = context.packageManager
        return packages.canRequestPackageInstalls() &&
            packages.getInstallSourceInfo(context.packageName).installingPackageName == context.packageName
    }

    fun install(context: Context, apk: File) {
        val installer = context.packageManager.packageInstaller
        // Whatever an earlier try left behind.
        current = 0
        for (old in installer.mySessions) runCatching { installer.abandonSession(old.sessionId) }
        val id = installer.createSession(
            SessionParams(SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(context.packageName)
                setSize(apk.length())
                setInstallReason(PackageManager.INSTALL_REASON_USER)
                setRequireUserAction(SessionParams.USER_ACTION_NOT_REQUIRED)
            },
        )
        current = id
        try {
            installer.openSession(id).use { session ->
                session.openWrite("base.apk", 0, apk.length()).use { out ->
                    apk.inputStream().use { it.copyTo(out) }
                    session.fsync(out)
                }
                // Mutable, as Android fills in how it went.
                val result = PendingIntent.getBroadcast(
                    context, id, Intent(context, InstallResult::class.java),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
                )
                session.commit(result.intentSender)
            }
        } catch (e: IOException) {
            runCatching { installer.abandonSession(id) }
            throw e
        }
    }
}

/** Hears from Android how the install goes. When it worked there's nothing to do: the app has been replaced. */
class InstallResult : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, 0)
        if (id == 0 || id != Installer.current) return
        when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_SUCCESS -> Unit
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val ask = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
                }
                // Android only lets an app that's showing open its question.
                if (ask == null || !Updates.showing) return Updates.notInstalled()
                try {
                    context.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    Updates.asked()
                } catch (_: ActivityNotFoundException) {
                    Updates.notInstalled()
                }
            }
            PackageInstaller.STATUS_FAILURE_ABORTED -> Updates.notInstalled()
            else -> Updates.notInstalled(Problem.Install)
        }
    }
}
