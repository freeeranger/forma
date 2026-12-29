package dev.freeranger.forma.web

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.ViewOutlineProvider
import android.view.Window
import android.widget.ImageView
import androidx.activity.BackEventCompat
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.freeranger.forma.ui.Leaving
import kotlin.math.roundToInt

/**
 * From the list of designs to one of them and back. Each is a page, which has to load, so what's behind the design
 * while it slides in, or out with the gesture, is a picture: the list as it was when the design was opened. Coming
 * back, the page itself comes up over it.
 */
class Designs(private val window: Window, private val page: View, private val behind: ImageView) {
    private var picture: Bitmap? = null
    private var pictureDark: Boolean? = null

    /** The design is off the screen, and the list is there. */
    private var left = false
    private var arrived = false

    /** On the way there. */
    var away by mutableStateOf(false)
        private set

    private val dim = ColorDrawable(Color.BLACK)
    private var radius = 0f

    /** Around the design: on a dark one what's behind it is as dark. */
    private val edge = GradientDrawable().apply { setStroke(page.resources.displayMetrics.density.roundToInt(), 0x33FFFFFF) }
    private val design = Leaving(::draw)

    /** The design slides in, once it's there or it has taken long enough. */
    private val enter = Runnable {
        opening = false
        behind.translationZ = 0f
        design.enter {}
    }
    private var opening = false

    init {
        // It casts no shadow when it's in front.
        behind.outlineProvider = null
        behind.visibility = View.GONE
        behind.scaleType = ImageView.ScaleType.FIT_XY
        behind.foreground = dim
        page.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) = outline.setRoundRect(0, 0, view.width, view.height, radius)
        }
    }

    /** The list, as it is on screen now. */
    fun remember(dark: Boolean?) {
        if (page.width == 0 || page.height == 0) return
        val to = Bitmap.createBitmap(page.width, page.height, Bitmap.Config.ARGB_8888)
        val at = IntArray(2).also(page::getLocationInWindow)
        PixelCopy.request(window, Rect(at[0], at[1], at[0] + to.width, at[1] + to.height), to, { result ->
            if (result == PixelCopy.SUCCESS) {
                picture = to
                pictureDark = dark
            }
        }, Handler(Looper.getMainLooper()))
    }

    /** The picture, if it's of this theme and the phone is held the same way. */
    private fun fitting(dark: Boolean?) = picture?.takeIf { it.width == page.width && it.height == page.height && pictureDark == dark }

    /** A design's page is on its way, and the web view about to show it: the list stays in front until there's something to see. */
    fun opening(dark: Boolean?) {
        val list = fitting(dark) ?: return
        reset()
        opening = true
        behind.setImageBitmap(list)
        behind.translationX = 0f
        behind.translationZ = 1f
        dim.alpha = 0
        behind.visibility = View.VISIBLE
        page.postDelayed(enter, 500)
    }

    fun opened() {
        if (!opening) return
        page.removeCallbacks(enter)
        enter.run()
    }

    /** Of another server. */
    fun forget() {
        picture = null
        reset()
    }

    fun hold(event: BackEventCompat, dark: Boolean?, background: Int) {
        if (away) return
        opened()
        design.finish()
        prepare(dark, background)
        design.hold(event)
    }

    private fun prepare(dark: Boolean?, background: Int) {
        page.animate().cancel()
        if (behind.visibility == View.VISIBLE) return
        behind.setImageBitmap(fitting(dark))
        behind.setBackgroundColor(background)
    }

    fun stay() {
        away = false
        design.stay()
    }

    /** The list is asked for: the design goes, and what comes next is the list. */
    fun leave(dark: Boolean?, background: Int) {
        prepare(dark, background)
        away = true
        left = false
        arrived = false
        design.leave {
            left = true
            if (arrived) come()
        }
    }

    /** The next page is there (or what there is to say about it). */
    fun arrived() {
        if (!away) return
        arrived = true
        if (left) come()
    }

    fun reset() {
        away = false
        opening = false
        page.removeCallbacks(enter)
        behind.translationZ = 0f
        page.animate().cancel()
        design.reset()
    }

    private fun come() {
        away = false
        design.reset()
        behind.visibility = View.VISIBLE
        dim.alpha = 0
        page.alpha = 0f
        page.animate().alpha(1f).setDuration(150).withLayer().withEndAction { if (!design.moving) behind.visibility = View.GONE }
    }

    private fun draw(leaving: Leaving) {
        val density = page.resources.displayMetrics.density
        page.translationX = leaving.shift(page.width.toFloat())
        behind.translationX = leaving.behind(page.width.toFloat())
        radius = leaving.radius(density)
        dim.alpha = (leaving.dim * 255).toInt()
        // The web view draws into a layer while it moves, which is what gets the round corners.
        page.setLayerType(if (leaving.moving) View.LAYER_TYPE_HARDWARE else View.LAYER_TYPE_NONE, null)
        page.clipToOutline = leaving.moving
        edge.cornerRadius = radius
        page.foreground = edge.takeIf { leaving.moving }
        page.invalidateOutline()
        behind.visibility = if (leaving.moving) View.VISIBLE else View.GONE
    }
}
