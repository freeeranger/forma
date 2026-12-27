package dev.freeranger.forma.ui

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.view.animation.PathInterpolator
import androidx.activity.BackEventCompat
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import kotlin.math.pow

/**
 * What Back leaves, during the gesture and right after it. While the gesture is held it shows the beginning of its
 * leaving, never more than a little of it; when the finger lifts it goes the rest of the way, or back to how it was.
 * (What's in the page does the same: packages/editor/src/lib/leaving.ts.)
 */
class Leaving(private val changed: (Leaving) -> Unit = {}) {
    /** 0 to 1: how much of the beginning shows. */
    private var hint by mutableFloatStateOf(0f)

    /** 0 to 1: the rest of the way. */
    private var gone by mutableFloatStateOf(0f)
    private var side = 0
    private var running: ValueAnimator? = null

    val moving get() = hint > 0 || gone > 0
    val scale get() = 1 - HINT * hint - (GONE - HINT) * gone
    val alpha get() = 1 - gone

    /** How dark it is behind it. */
    val dim get() = DIM * (1 - gone)

    /** The corners round off at once. */
    fun radius(density: Float) = RADIUS * density * (hint * 5).coerceAtMost(1f)

    /** Toward where the finger is going, and still clear of the screen's edge. */
    fun shift(width: Float, density: Float) = side * (width * HINT / 2 - EDGE * density).coerceAtLeast(0f) * (hint + gone)

    fun hold(event: BackEventCompat) {
        // Animations are off on this phone.
        if (!ValueAnimator.areAnimatorsEnabled()) return
        finish()
        side = when (event.swipeEdge) {
            BackEventCompat.EDGE_LEFT -> 1
            BackEventCompat.EDGE_RIGHT -> -1
            else -> 0
        }
        // The first bit of the finger's way counts most: it answers right away, and hardly moves after that.
        hint = 1 - (1 - event.progress.coerceIn(0f, 1f)).pow(4)
        changed(this)
    }

    /** The gesture was given up. */
    fun stay(then: () -> Unit = {}) = run(0f, 0f, 180, then)

    fun leave(then: () -> Unit) = run(hint, 1f, 170, then)

    /** As it was, at once. */
    fun reset() {
        running?.apply {
            removeAllListeners()
            cancel()
        }
        running = null
        hint = 0f
        gone = 0f
        changed(this)
    }

    /** What's still on its way is there. */
    fun finish() {
        running?.end()
    }

    private fun run(toHint: Float, toGone: Float, ms: Long, then: () -> Unit) {
        finish()
        val fromHint = hint
        val fromGone = gone
        running = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = ms
            interpolator = OUT
            addUpdateListener {
                val t = it.animatedValue as Float
                hint = fromHint + (toHint - fromHint) * t
                gone = fromGone + (toGone - fromGone) * t
                changed(this@Leaving)
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    running = null
                    then()
                }
            })
            start()
        }
    }

    private companion object {
        /** How much smaller it gets while the gesture is held, and by the time it's gone. */
        const val HINT = 0.08f
        const val GONE = 0.14f
        const val DIM = 0.35f

        /** In dp. */
        const val RADIUS = 28
        const val EDGE = 8
        val OUT = PathInterpolator(0.22f, 1f, 0.36f, 1f)
    }
}

/** A screen of its own that's being left. */
fun Modifier.leaving(leaving: Leaving) = graphicsLayer {
    if (!leaving.moving) return@graphicsLayer
    scaleX = leaving.scale
    scaleY = leaving.scale
    translationX = leaving.shift(size.width, density)
    alpha = leaving.alpha
    shape = RoundedCornerShape((leaving.radius(density) / density).dp)
    clip = true
}

/** A question over a screen: it only gets smaller. */
fun Modifier.leavingDialog(leaving: Leaving) = graphicsLayer {
    scaleX = leaving.scale
    scaleY = leaving.scale
    alpha = leaving.alpha
}
