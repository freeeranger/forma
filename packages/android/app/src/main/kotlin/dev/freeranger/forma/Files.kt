package dev.freeranger.forma

import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import java.io.File
import java.io.IOException
import org.json.JSONObject

/** Files on their way in and out: the page has them as text (AppFile in packages/editor/src/lib/app.ts). */
object Files {
    /** Larger pictures than this aren't handed to the page. */
    private const val LIMIT = 24L * 1024 * 1024
    private const val MOST_TEXT = 20_000

    fun name(file: JSONObject) = file.optString("name").replace(Regex("[/\\\\\\x00-\\x1f]"), "-").trim('.', ' ').ifEmpty { "Forma" }

    private fun bytes(file: JSONObject): ByteArray = Base64.decode(file.getString("data"), Base64.DEFAULT)

    /** The system's share sheet, for a picture and/or a text. */
    fun shareIntent(context: Context, what: JSONObject): Intent {
        val send = Intent(Intent.ACTION_SEND)
        what.optString("text").takeIf { it.isNotEmpty() }?.let { send.putExtra(Intent.EXTRA_TEXT, it) }
        val title = what.optString("title").takeIf { it.isNotEmpty() }
        title?.let { send.putExtra(Intent.EXTRA_SUBJECT, it).putExtra(Intent.EXTRA_TITLE, it) }
        val file = what.optJSONObject("file")
        if (file == null) {
            send.type = "text/plain"
        } else {
            val folder = File(context.cacheDir, "shared").apply { mkdirs() }
            // Only what's being shared now is kept.
            folder.listFiles()?.forEach { it.delete() }
            val copy = File(folder, name(file)).apply { writeBytes(bytes(file)) }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", copy)
            send.type = file.optString("type").ifEmpty { "application/octet-stream" }
            send.putExtra(Intent.EXTRA_STREAM, uri)
            // The preview in the share sheet, too.
            send.clipData = ClipData.newUri(context.contentResolver, copy.name, uri)
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        return Intent.createChooser(send, title)
    }

    /** Into the phone's Downloads. */
    fun save(context: Context, file: JSONObject) {
        val resolver = context.contentResolver
        val values = ContentValues()
        values.put(MediaStore.Downloads.DISPLAY_NAME, name(file))
        values.put(MediaStore.Downloads.MIME_TYPE, file.optString("type").ifEmpty { "application/octet-stream" })
        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IOException("Downloads can't be written to.")
        resolver.openOutputStream(uri)?.use { it.write(bytes(file)) } ?: throw IOException("Downloads can't be written to.")
    }

    /** The pictures shared to the app, for the page. (Not this app's own files: whoever sent it could be after those.) */
    fun shared(context: Context, intent: Intent): List<Uri> = when (intent.action) {
        Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
        Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
        else -> emptyList()
    }.filter { it.scheme == "content" && it.authority != "${context.packageName}.files" }

    /** The text shared to the app (a browser sends a page's link), when it's no picture. */
    fun sharedText(context: Context, intent: Intent): String? {
        if (intent.action != Intent.ACTION_SEND || shared(context, intent).isNotEmpty()) return null
        return intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim()?.take(MOST_TEXT)?.ifEmpty { null }
    }

    /** Null when it can't be read, or is too large. */
    fun read(context: Context, uri: Uri): JSONObject? {
        val resolver = context.contentResolver
        return try {
            var name = "Picture"
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
                if (it.moveToFirst()) {
                    it.getString(0)?.let { given -> name = given }
                    if (!it.isNull(1) && it.getLong(1) > LIMIT) return null
                }
            }
            val data = resolver.openInputStream(uri)?.use { it.readBytes() } ?: return null
            if (data.size > LIMIT) return null
            JSONObject()
                .put("name", name)
                .put("type", resolver.getType(uri) ?: "image/jpeg")
                .put("data", Base64.encodeToString(data, Base64.NO_WRAP))
        } catch (_: IOException) {
            null
        } catch (_: SecurityException) {
            null
        }
    }
}
