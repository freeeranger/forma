package dev.freeranger.forma

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SharedTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private fun send(text: CharSequence? = null, picture: String? = null) = Intent(Intent.ACTION_SEND).apply {
        text?.let { putExtra(Intent.EXTRA_TEXT, it) }
        picture?.let { putExtra(Intent.EXTRA_STREAM, Uri.parse(it)) }
    }

    @Test
    fun `a page's link comes as text`() {
        assertEquals("https://example.com/a", Files.sharedText(context, send(" https://example.com/a\n")))
        assertNull(Files.sharedText(context, send("  ")))
        assertNull(Files.sharedText(context, send()))
        assertNull(Files.sharedText(context, Intent(Intent.ACTION_VIEW).putExtra(Intent.EXTRA_TEXT, "no")))
        assertEquals(20_000, Files.sharedText(context, send("x".repeat(50_000)))?.length)
    }

    @Test
    fun `a picture is the picture, whatever its caption says`() {
        val intent = send("Look at this", "content://photos/1")
        assertNull(Files.sharedText(context, intent))
        assertEquals(1, Files.shared(context, intent).size)
        assertEquals(0, Files.shared(context, send(picture = "content://${context.packageName}.files/secret")).size)
    }
}
