package dev.freeranger.forma.updates

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Base64
import org.json.JSONObject

/** The app in a release: [page] is what's new in it. */
internal data class Build(val code: Long, val version: String, val page: String, val apk: String, val sha512: String)

/** Reads what has been published. Plain HTTPS: no account, no library. Blocks. */
internal object Source {
    /** From a release's forma-update.json (packages/desktop/scripts/update-manifest.mjs). Null: that one has no Android app. */
    fun newest(url: String): Build? {
        val connection = open(url)
        val release = try {
            JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
        } finally {
            connection.disconnect()
        }
        val files = release.getJSONArray("files")
        val apk = (0 until files.length()).map(files::getJSONObject).find { it.getString("name").endsWith(".apk") } ?: return null
        return Build(apk.getLong("versionCode"), release.getString("version"), release.getString("page"), apk.getString("url"), apk.getString("sha512"))
    }

    /** Leaves nothing behind unless all of it arrived and is what was published. [onPercent] may throw to stop. */
    fun download(build: Build, to: File, onPercent: (Int) -> Unit) {
        to.parentFile?.mkdirs()
        val connection = open(build.apk)
        var whole = false
        try {
            val size = connection.contentLengthLong
            val digest = MessageDigest.getInstance("SHA-512")
            connection.inputStream.use { from ->
                to.outputStream().use { out ->
                    val buffer = ByteArray(64 * 1024)
                    var done = 0L
                    var percent = -1
                    while (true) {
                        val n = from.read(buffer)
                        if (n < 0) break
                        out.write(buffer, 0, n)
                        digest.update(buffer, 0, n)
                        done += n
                        val now = if (size > 0) (done * 100 / size).toInt() else 0
                        if (now != percent) {
                            percent = now
                            onPercent(now)
                        }
                    }
                }
            }
            if (Base64.getEncoder().encodeToString(digest.digest()) != build.sha512) throw IOException("Not the file that was published")
            whole = true
        } finally {
            connection.disconnect()
            if (!whole) to.delete()
        }
    }

    private fun open(url: String): HttpURLConnection {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 15_000
        connection.readTimeout = 30_000
        connection.useCaches = false
        connection.setRequestProperty("User-Agent", "Forma")
        val code = try {
            connection.responseCode
        } catch (e: IOException) {
            connection.disconnect()
            throw e
        }
        if (code !in 200..299) {
            connection.disconnect()
            throw IOException("HTTP $code")
        }
        return connection
    }
}
