package dev.freeranger.forma

import android.content.Context
import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject

/** A Forma server this phone is connected to. [url] is its origin: "https://studio.tail1234.ts.net". */
class Server(
    val url: String,
    /** One person's own, not a team's (with accounts). */
    val personal: Boolean,
    /** What it says it's called (not every server does). */
    val given: String? = null,
) {
    /** What it's called: a machine's name on a private network, else its address. */
    val name = given ?: nameOf(url)

    /** Its address, as you'd type it. */
    val address = url.substringAfter("://")
    val host = URI(url).host.orEmpty()

    override fun equals(other: Any?) = other is Server && other.url == url

    override fun hashCode() = url.hashCode()

    companion object {
        /** As the page says it (serverName in packages/editor/src/dashboard/Dashboard.tsx). */
        fun nameOf(url: String): String {
            val uri = URI(url)
            val host = uri.host.orEmpty()
            return if (host.endsWith(".ts.net") || host.endsWith(".local") || '.' !in host) host.substringBefore('.') else uri.authority.orEmpty()
        }
    }
}

/** A text, or null when there's none (Android's own answers "null"). */
fun JSONObject.text(name: String): String? = if (isNull(name)) null else getString(name)

/** The servers this phone knows, the one used last first. Their sessions are the web view's cookies. */
class Servers(context: Context) {
    private val saved = context.getSharedPreferences("servers", Context.MODE_PRIVATE)

    private val _all = MutableStateFlow(read())
    val all: StateFlow<List<Server>> = _all.asStateFlow()

    /** Connected to it (again): it's the one to open from now on. The same one at another address makes way, and is returned. */
    fun use(server: Server): List<Server> {
        val known = _all.value.find { it == server && server.given == null } ?: server
        val (same, others) = (_all.value - server).partition { it.given != null && it.given == known.given && URI(it.url).port == URI(server.url).port }
        write(listOf(known) + others)
        return same
    }

    fun forget(server: Server) = write(_all.value - server)

    /** What it's called now. */
    fun name(server: Server) = write(_all.value.map { if (it == server) server else it })

    private fun write(servers: List<Server>) {
        _all.value = servers
        val list = JSONArray()
        for (s in servers) list.put(JSONObject().put("url", s.url).put("personal", s.personal).putOpt("name", s.given))
        saved.edit().putString("all", list.toString()).apply()
    }

    private fun read(): List<Server> {
        val list = JSONArray(saved.getString("all", null) ?: return emptyList())
        return List(list.length()) { i -> list.getJSONObject(i).let { Server(it.getString("url"), it.getBoolean("personal"), it.text("name")) } }
    }
}

/** Where to look for a server, best guess first, and the code that connects this phone to it (not every phone needs one). */
data class Target(val origins: List<String>, val code: String?) {
    companion object {
        private const val PORT = 7777
        private val CODE = Regex("[2-9A-Z]{8}")

        /** A code as it's typed: "abcd efgh", "ABCD-EFGH". */
        fun code(text: String): String? = text.uppercase().filter { it.isLetterOrDigit() }.takeIf { CODE.matches(it) }

        /**
         * What was scanned, opened or typed: a link the server showed (https://studio.tail1234.ts.net/pair/ABCDEFGH), the
         * same handed over by a browser (forma://pair?link=…), or an address. The code can follow it, as when both are
         * copied at once. Null when it's none of these.
         */
        fun parse(text: String): Target? {
            // A copied address can bring along characters nobody sees.
            val words = text.filter { it.category != CharCategory.FORMAT }.trim().split(Regex("\\s+"), 2)
            if (words.size == 2) return code(words[1])?.let { parse(words[0])?.copy(code = it) }
            val given = words[0]
            if (given.startsWith("forma:")) {
                val link = try {
                    URLDecoder.decode(given.substringAfter("link=", "").substringBefore('&'), "UTF-8")
                } catch (_: IllegalArgumentException) {
                    return null
                }
                return if (link.startsWith("http")) parse(link) else null
            }
            val scheme = given.substringBefore("://", "").lowercase()
            if (scheme.isNotEmpty() && scheme != "http" && scheme != "https") return null
            val uri = try {
                URI(if (scheme.isEmpty()) "any://$given" else given)
            } catch (_: URISyntaxException) {
                return null
            }
            val host = uri.host?.lowercase() ?: return null
            val port = if (uri.port == -1) "" else ":${uri.port}"
            val code = uri.path.orEmpty().substringAfter("/pair/", "").let(::code)
            if (scheme.isNotEmpty()) return Target(listOf("$scheme://$host$port"), code)
            // Typed without a scheme. A name with dots is likely behind https; a number or a bare name on your own network isn't.
            val secure = "https://$host$port"
            val plain = "http://$host${port.ifEmpty { ":$PORT" }}"
            val number = host.all { it.isDigit() || it == '.' } || host.startsWith("[")
            return Target(if (number || '.' !in host) listOf(plain, secure) else listOf(secure, plain), code)
        }
    }
}
