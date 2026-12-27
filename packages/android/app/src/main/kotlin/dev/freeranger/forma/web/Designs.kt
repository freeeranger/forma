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
 * From a design back to the list of them. That's another page, which has to load, so what's behind the design during
 * the gesture is a picture: the list as it was when the design was opened. The page itself comes up over it.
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

    init {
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

    /** Of another server. */
    fun forget() {
        picture = null
        reset()
    }

    fun hold(event: BackEventCompat, dark: Boolean?, background: Int) {
        if (away) return
        page.animate().cancel()
        if (behind.visibility != View.VISIBLE) {
            // Not one of the other theme, or from when the phone was held the other way.
            behind.setImageBitmap(picture?.takeIf { it.width == page.width && it.height == page.height && pictureDark == dark })
            behind.setBackgroundColor(background)
        }
        design.hold(event)
    }

    fun stay() {
        away = false
        design.stay()
    }

    /** The list is asked for: the design goes, and what comes next is the list. */
    fun leave() {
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
        page.scaleX = leaving.scale
        page.scaleY = leaving.scale
        page.translationX = leaving.shift(page.width.toFloat(), density)
        page.alpha = leaving.alpha
        radius = leaving.radius(density)
        dim.alpha = (leaving.dim * 255).toInt()
        // The web view draws into a layer while it moves, which is what's made smaller and gets the round corners.
        page.setLayerType(if (leaving.moving) View.LAYER_TYPE_HARDWARE else View.LAYER_TYPE_NONE, null)
        page.clipToOutline = leaving.moving
        edge.cornerRadius = radius
        page.foreground = edge.takeIf { leaving.moving }
        page.invalidateOutline()
        behind.visibility = if (leaving.moving) View.VISIBLE else View.GONE
    }
}
