package dev.freeranger.forma.ui

import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.freeranger.forma.text
import dev.freeranger.forma.updates.Status

/** At the bottom of the app's own screens: its version, or the newer one, as Settings needs a server. */
@Composable
fun Foot(version: String, status: Status, onUpdate: () -> Unit) {
    // While you type, the room is for what you're typing in.
    if (WindowInsets.ime.getBottom(LocalDensity.current) > 0) return
    if (status is Status.Newer) return UpdateCard(status, onUpdate, Modifier.padding(bottom = 12.dp))
    Box(Modifier.fillMaxWidth().height(48.dp), Alignment.Center) { Text("Version $version", style = Type.small, color = LocalColors.current.muted) }
}

/** The one above the designs (AppUpdate in packages/editor/src/dashboard/Dashboard.tsx), in the same words. */
@Composable
private fun UpdateCard(status: Status.Newer, onUpdate: () -> Unit, modifier: Modifier = Modifier) {
    val colors = LocalColors.current
    val problem = (status as? Status.Ready)?.problem
    val (title, note) = when (status) {
        is Status.Ready -> if (problem != null) "Couldn't update" to problem.text else "Update available" to status.version
        is Status.Downloading -> "Downloading… ${status.percent}%" to status.version
        is Status.Waiting -> "Waiting for the AI to finish" to "Then it installs"
        is Status.Installing -> "Installing…" to "Forma closes when it's done"
    }
    Row(
        modifier.fillMaxWidth().border(1.dp, colors.border, RoundedCornerShape(16.dp)).padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AppIcon(45.dp, busy = status !is Status.Ready, progress = (status as? Status.Downloading)?.let { it.percent / 100f }, failed = problem != null)
        Column(Modifier.weight(1f).padding(horizontal = 15.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
            Text(title, style = Type.body.copy(fontWeight = FontWeight.Medium))
            Text(note, style = Type.small, color = colors.muted)
        }
        if (status is Status.Ready) Button(if (problem != null) "Try again" else "Update", onUpdate, height = 40.dp)
    }
}

/** Once around the tile, from the middle of its top. */
private const val AROUND = "M20 1.25H28A10.75 10.75 0 0 1 38.75 12V28A10.75 10.75 0 0 1 28 38.75H12A10.75 10.75 0 0 1 1.25 28V12A10.75 10.75 0 0 1 12 1.25Z"
private val ring = PathParser().parsePathString(AROUND).toPath()
private val around = PathMeasure().apply { setPath(ring, false) }.length
private val paper = Brush.verticalGradient(listOf(Color(0xFFF8F4ED), Color(0xFFE8E1D4)), 0f, 40f)
private val ink = Color(0xFF18181C)

/**
 * The app's icon, saying how its update goes (packages/editor/src/ui/brand.tsx): a line grows around it, or goes
 * around when nobody knows how far it is ([progress] null).
 */
@Composable
private fun AppIcon(size: Dp, busy: Boolean, progress: Float?, failed: Boolean) {
    val colors = LocalColors.current
    val tile by animateFloatAsState(if (busy) 0.75f else 1f, tween(200, easing = EaseOut))
    val part by animateFloatAsState(maxOf(0.03f, progress ?: 0.25f), tween(200, easing = LinearEasing))
    val turn = if (busy && progress == null) {
        rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(1200, easing = LinearEasing)))
    } else {
        null
    }
    Canvas(Modifier.size(size)) {
        scale(this.size.width / 40f, pivot = Offset.Zero) {
            val whole = Size(40f, 40f)
            scale(tile, pivot = Offset(20f, 20f)) {
                drawRoundRect(paper, size = whole, cornerRadius = CornerRadius(10f))
                drawRoundRect(Color.Black, Offset(0.5f, 0.5f), Size(39f, 39f), CornerRadius(9.5f), Stroke(1f), alpha = 0.1f)
                translate(9.9f, 7.75f) { scale(0.133f, pivot = Offset.Zero) { mark(ink, colors.brand) } }
            }
            if (busy) {
                drawPath(ring, colors.text, alpha = 0.15f, style = Stroke(2.5f))
                val dash = PathEffect.dashPathEffect(floatArrayOf(part * around, (1 - part) * around + 0.01f), -(turn?.value ?: 0f) * around)
                drawPath(ring, colors.brand, style = Stroke(2.5f, cap = StrokeCap.Round, pathEffect = dash))
            }
            if (failed) {
                val at = Offset(34f, 34f)
                drawCircle(colors.background, 10f, at)
                drawCircle(colors.danger, 8f, at)
                drawLine(Color.White, Offset(34f, 30f), Offset(34f, 34.8f), 2f, StrokeCap.Round)
                drawLine(Color.White, Offset(34f, 37.7f), Offset(34f, 37.8f), 2f, StrokeCap.Round)
            }
        }
    }
}
