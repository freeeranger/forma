package dev.freeranger.forma.ui

import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import java.nio.ByteBuffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class QrReaderTest {
    private val link = "https://studio.tail1234.ts.net/pair/7KQFM2XA"

    /** A camera picture with the code in it: rows are longer than they're wide, and the last one is cut short. */
    private fun picture(ink: Int, paper: Int): ByteBuffer {
        val code = QRCodeWriter().encode(link, BarcodeFormat.QR_CODE, 400, 400)
        val bytes = ByteArray(STRIDE * HEIGHT) { paper.toByte() }
        for (y in 0 until 400) for (x in 0 until 400) if (code[x, y]) bytes[(y + 40) * STRIDE + x + 120] = ink.toByte()
        return ByteBuffer.wrap(bytes, 0, bytes.size - (STRIDE - WIDTH))
    }

    private fun read(ink: Int, paper: Int): String? = QrReader().run {
        read(picture(ink, paper), STRIDE, WIDTH, HEIGHT) ?: read(picture(ink, paper), STRIDE, WIDTH, HEIGHT)
    }

    @Test
    fun `dark on light`() = assertEquals(link, read(30, 220))

    @Test
    fun `light on dark, as in a dark terminal`() = assertEquals(link, read(220, 30))

    @Test
    fun `nothing there`() = assertNull(read(128, 128))

    private companion object {
        const val WIDTH = 640
        const val HEIGHT = 480
        const val STRIDE = 704
    }
}
