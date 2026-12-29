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
 * What Back leaves: it slides off to the side, uncovering what's behind it, which comes along from the other side.
 * While the gesture is held it goes a part of the way and never more; when the finger lifts it goes the rest, or back
 * to where it was. Going somewhere is the same the other way around. (What's in the page does this too:
 * packages/editor/src/lib/leaving.ts.)
 */
class Leaving(private val changed: (Leaving) -> Unit = {}) {
    /** 0: it's there. 1: it's gone. */
    private var at by mutableFloatStateOf(0f)

    /** With the finger; a button's goes back to where it came from, the right. */
    private var side = 1
    private var running: ValueAnimator? = null

    /** It's on its way out. */
    var going = false
        private set

    val moving get() = at > 0

    /** How dark it is behind it. */
    val dim get() = DIM * (1 - at)

    fun shift(width: Float) = side * width * at

    /** Where that leaves what's behind it. */
    fun behind(width: Float) = if (moving) -side * width * BEHIND * (1 - at) else 0f

    /** The corners round off at once. */
    fun radius(density: Float) = RADIUS * density * (at / PART * 4).coerceAtMost(1f)

    /** Of a question over a screen, which goes down a little instead, and fades away. */
    fun drop(density: Float) = DROP * density * (at / PART).coerceAtMost(2f)
    val alpha get() = 1 - ((at - PART) / (1 - PART)).coerceAtLeast(0f)

    fun hold(event: BackEventCompat) {
        // Animations are off on this phone.
        if (!ValueAnimator.areAnimatorsEnabled()) return
        finish()
        side = if (event.swipeEdge == BackEventCompat.EDGE_RIGHT) -1 else 1
        // Close under the finger at first, and less and less of it after that.
        at = PART * (1 - (1 - event.progress.coerceIn(0f, 1f)).pow(3))
        changed(this)
    }

    /** The gesture was given up. */
    fun stay(then: () -> Unit = {}) = run(0f, 220, then)

    fun leave(then: () -> Unit) {
        if (!moving) side = 1
        run(1f, 260, then)
    }

    /** The other way around: it comes in. */
    fun enter(then: () -> Unit) {
        finish()
        side = 1
        at = 1f
        changed(this)
        run(0f, 300, then)
    }

    /** As it was, at once. */
    fun reset() {
        running?.apply {
            removeAllListeners()
            cancel()
        }
        running = null
        going = false
        at = 0f
        changed(this)
    }

    /** What's still on its way is there. */
    fun finish() {
        running?.end()
    }

    private fun run(to: Float, ms: Long, then: () -> Unit) {
        finish()
        going = to == 1f
        val from = at
        running = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = ms
            interpolator = OUT
            addUpdateListener {
                at = from + (to - from) * it.animatedValue as Float
                changed(this@Leaving)
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    running = null
                    going = false
                    then()
                }
            })
            start()
        }
    }

    private companion object {
        /** How much of the width a held gesture moves it by, and how far off what's behind it starts. */
        const val PART = 0.24f
        const val BEHIND = 0.25f
        const val DIM = 0.4f

        /** In dp. */
        const val RADIUS = 28
        const val DROP = 24
        val OUT = PathInterpolator(0.22f, 1f, 0.36f, 1f)
    }
}

/** A screen of its own that's being left. */
fun Modifier.leaving(leaving: Leaving) = graphicsLayer {
    if (!leaving.moving) return@graphicsLayer
    translationX = leaving.shift(size.width)
    shape = RoundedCornerShape((leaving.radius(density) / density).dp)
    clip = true
}

/** The screen behind it. */
fun Modifier.behind(leaving: Leaving) = graphicsLayer { translationX = leaving.behind(size.width) }

/** A question over a screen. */
fun Modifier.leavingDialog(leaving: Leaving) = graphicsLayer {
    translationY = leaving.drop(density)
    alpha = leaving.alpha
}
