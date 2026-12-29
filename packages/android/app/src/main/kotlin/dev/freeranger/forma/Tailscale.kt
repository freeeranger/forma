package dev.freeranger.forma

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.core.net.toUri

/** The Tailscale app: how a phone reaches a server on your own network from anywhere. */
object Tailscale {
    private const val APP = "com.tailscale.ipn"

    /** Whether a VPN is on. That it's this one can't be told, but it's the likely one. */
    fun on(context: Context): Boolean = context.getSystemService(ConnectivityManager::class.java).run { on(getNetworkCapabilities(activeNetwork)) }

    fun on(network: NetworkCapabilities?) = network?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true

    fun installed(context: Context) = start(context) != null

    /**
     * Turns it on, as Tailscale lets other apps do (its IPNReceiver, and the AutomationActivity of newer versions, which
     * wakes it for sure). False: this version of it can't. When it wants something from you first, like signing in, it
     * says so in a notification.
     */
    fun turnOn(context: Context): Boolean {
        val ask = Intent("$APP.CONNECT_VPN")
        val screen = Intent(ask).setClassName(APP, "$APP.AutomationActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
        try {
            if (context.packageManager.resolveActivity(screen, 0) != null) {
                context.startActivity(screen)
                return true
            }
        } catch (_: RuntimeException) {
            // Not there, or not for us: the older way.
        }
        val receiver = Intent(ask).setClassName(APP, "$APP.IPNReceiver").addFlags(Intent.FLAG_INCLUDE_STOPPED_PACKAGES or Intent.FLAG_RECEIVER_FOREGROUND)
        if (context.packageManager.queryBroadcastReceivers(receiver, 0).isEmpty()) return false
        context.sendBroadcast(receiver)
        return true
    }

    /** Opens it, or the store it's in. */
    fun open(context: Context): Intent = start(context) ?: Intent(Intent.ACTION_VIEW, "https://play.google.com/store/apps/details?id=$APP".toUri())

    /** The network's own names: with them a computer's name alone is enough to find it. */
    fun domains(context: Context): List<String> = context.getSystemService(ConnectivityManager::class.java)
        .run { getLinkProperties(activeNetwork) }?.domains.orEmpty().split(' ', ',').filter { it.isNotBlank() }

    /** Whether [host] is on a Tailscale network: a name it gives out, or one of its numbers (100.64.0.0/10). */
    fun has(host: String): Boolean {
        if (host.endsWith(".ts.net")) return true
        val parts = host.split('.').map { it.toIntOrNull() ?: return false }
        return parts.size == 4 && parts[0] == 100 && parts[1] in 64..127
    }

    private fun start(context: Context) = context.packageManager.getLaunchIntentForPackage(APP)
}
