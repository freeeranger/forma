package dev.freeranger.forma.ui

import com.google.zxing.BinaryBitmap
import com.google.zxing.ChecksumException
import com.google.zxing.FormatException
import com.google.zxing.LuminanceSource
import com.google.zxing.NotFoundException
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.nio.ByteBuffer

/** Finds a QR code in what the camera sees. In a dark terminal it's drawn light on dark: every other picture is turned around. */
class QrReader {
    private val reader = QRCodeReader()
    private var inverted = true
    private var bytes = ByteArray(0)

    /** The code's text, in a picture of how light each point is, whose rows are [stride] apart. */
    fun read(light: ByteBuffer, stride: Int, width: Int, height: Int): String? {
        val size = light.remaining()
        // The last row can end where the picture does: whole ones are what the reader takes.
        val rows = minOf(height, size / stride)
        if (bytes.size != size) bytes = ByteArray(size)
        light.get(bytes)
        val source: LuminanceSource = PlanarYUVLuminanceSource(bytes, stride, rows, 0, 0, width, rows, false)
        inverted = !inverted
        return try {
            reader.decode(BinaryBitmap(HybridBinarizer(if (inverted) source.invert() else source))).text
        } catch (_: NotFoundException) {
            null
        } catch (_: ChecksumException) {
            null
        } catch (_: FormatException) {
            null
        } finally {
            reader.reset()
        }
    }
}
