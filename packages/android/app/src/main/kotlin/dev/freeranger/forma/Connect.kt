package dev.freeranger.forma

import android.content.Context
import android.os.Build
import android.provider.Settings
import android.webkit.CookieManager
import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.net.UnknownHostException
import javax.net.ssl.SSLException
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

/** Why connecting didn't work, in words for whoever is holding the phone. */
class ConnectError(message: String) : Exception(message)

/** Finding a server and connecting this phone to it (packages/server/src/hosted/pairing.ts). */
object Connect {
    /** Look for the server at [target] and connect to it with the code. The session ends up in the web view's cookies. */
    suspend fun connect(context: Context, target: Target): Server {
        val server = find(target.origins)
        // A team's server asks who you are itself, on its own page.
        if (!server.personal) return server
        val code = target.code ?: fail("Enter the code too. The server makes one with forma pair.")
        val cookies = pair(server, code, phoneName(context))
        val jar = CookieManager.getInstance()
        for (cookie in cookies) withContext(Dispatchers.Main) { suspendCancellableCoroutine { done -> jar.setCookie(server.url, cookie) { done.resume(Unit) } } }
        withContext(Dispatchers.IO) { jar.flush() }
        return server
    }

    /** What the phone is called: the name you gave it, else its model. */
    fun phoneName(context: Context): String =
        Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() } ?: Build.MODEL

    private suspend fun find(origins: List<String>): Server = withContext(Dispatchers.IO) {
        var first: Exception? = null
        for (origin in origins) {
            try {
                return@withContext look(origin)
            } catch (e: ConnectError) {
                throw e
            } catch (e: Exception) {
                first = first ?: e
            }
        }
        val host = URI(origins.first()).host
        fail(
            when (first) {
                is UnknownHostException -> if (host.endsWith(".ts.net")) "Can't find $host. Is Tailscale on, on this phone?" else "Can't find $host."
                is ConnectException, is SocketTimeoutException -> "$host doesn't answer. Is Forma running there, and is this phone on the same network?"
                is SSLException -> "Can't make a secure connection to $host."
                is JSONException -> "That's not a Forma server."
                else -> "Can't reach $host."
            },
        )
    }

    /** What's at this address, as the editor asks it (GET /api/info). */
    private fun look(origin: String): Server {
        val connection = open("$origin/api/info")
        try {
            when (connection.responseCode) {
                200 -> Unit
                // A proxy in front (tailscale serve) with nothing behind it.
                502, 503, 504 -> fail("${URI(origin).host} is there, but Forma isn't running on it.")
                else -> throw JSONException("status ${connection.responseCode}")
            }
            val info = JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
            if (info.getString("mode") != "hosted") fail("That's a design open on a computer. The app needs a server: forma serve --personal.")
            val url = origin(info.getString("publicUrl"))
            if (local(url) && !local(origin)) fail("This server only answers on its own computer. Start it with --tailscale to use it from a phone.")
            return Server(url, personal = !info.isNull("personal"))
        } finally {
            connection.disconnect()
        }
    }

    private suspend fun pair(server: Server, code: String, phone: String): List<String> = withContext(Dispatchers.IO) {
        val connection = try {
            open("${server.url}/pair").apply {
                doOutput = true
                setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
                outputStream.use { it.write("code=${encode(code)}&device=${encode(phone)}".toByteArray()) }
                responseCode
            }
        } catch (_: IOException) {
            fail("The connection to ${server.name} was cut off. Try again.")
        }
        try {
            when (connection.responseCode) {
                302, 303 -> connection.headerFields.filterKeys { it.equals("Set-Cookie", ignoreCase = true) }.values.flatten()
                401 -> fail("That code doesn't work. Codes work once, for 10 minutes.")
                429 -> fail("Too many tries. Wait a few minutes.")
                else -> fail("${server.name} couldn't connect this phone (${connection.responseCode}).")
            }
        } finally {
            connection.disconnect()
        }
    }

    /** Whether [server] is there again. */
    suspend fun answers(server: Server): Boolean = withContext(Dispatchers.IO) {
        try {
            look(server.url)
            true
        } catch (_: Exception) {
            false
        }
    }

    /** This phone is done with [server]: end its session there (as far as it can be reached), and forget it here. */
    suspend fun leave(server: Server) = withContext(Dispatchers.IO) {
        val jar = CookieManager.getInstance()
        val cookies = jar.getCookie(server.url) ?: return@withContext
        for (cookie in cookies.split("; ")) jar.setCookie(server.url, "${cookie.substringBefore('=')}=; Path=/; Max-Age=0")
        jar.flush()
        try {
            open("${server.url}/logout").run {
                requestMethod = "POST"
                setRequestProperty("Cookie", cookies)
                responseCode
                disconnect()
            }
        } catch (_: IOException) {
            // It isn't there. Settings › Devices can still disconnect this phone.
        }
    }

    private fun open(url: String) = (URL(url).openConnection() as HttpURLConnection).apply {
        connectTimeout = 8_000
        readTimeout = 15_000
        instanceFollowRedirects = false
        useCaches = false
        setRequestProperty("User-Agent", "Forma/${BuildConfig.VERSION_NAME} (Android)")
    }

    private fun encode(text: String) = URLEncoder.encode(text, "UTF-8")

    private fun fail(message: String): Nothing = throw ConnectError(message)
}

/** "https://studio.example.com" of any address there. */
fun origin(url: String): String = URI(url).let { "${it.scheme}://${it.authority}" }.lowercase()

private fun local(url: String) = URI(url).host.let { it == "localhost" || it == "127.0.0.1" || it == "[::1]" }
