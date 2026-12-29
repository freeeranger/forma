package dev.freeranger.forma.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.freeranger.forma.Server
import dev.freeranger.forma.Tailscale

/** How far this phone gets on its way to the server. */
enum class Reach {
    /** It has no connection at all. */
    Offline,

    /** The server is on Tailscale, which is off on this phone, or isn't there. */
    TailscaleOff,
    TailscaleMissing,

    /** What was missing is back: it's being tried. */
    Connecting,

    /** No answer. */
    Silent,
    NotRunning,
    Insecure,
}

/** The server's page didn't come: where the way there ends, and what to do about it. It's tried again by itself. */
@Composable
fun TroubleScreen(
    server: Server,
    reach: Reach,
    /** Something's being done about it. */
    busy: Boolean,
    /** Tailscale was asked to turn on, and didn't. */
    stuck: Boolean,
    onFix: () -> Unit,
    onServers: () -> Unit,
    foot: @Composable () -> Unit,
) {
    val onTailscale = Tailscale.has(server.host)
    val trying = reach == Reach.Connecting || busy && (reach == Reach.Silent || reach == Reach.NotRunning || reach == Reach.Insecure)
    // Without a name of its own, its port is noise here.
    val name = if (server.name == server.address) server.host else server.name
    val (title, text) = when (reach) {
        Reach.Offline -> "You're offline" to "Forma opens by itself once this phone has a connection."
        Reach.TailscaleOff -> "Tailscale is off" to
            if (stuck) "It didn't turn on by itself. Open Tailscale and turn it on there." else "This phone needs it to reach $name. Forma opens by itself once it's on."
        Reach.TailscaleMissing -> "This phone needs Tailscale" to "It's the way to $name from anywhere. Install it and sign in, then come back."
        Reach.Connecting -> "Connecting to $name" to "This can take a few seconds."
        Reach.Silent -> "$name isn't answering" to
            if (onTailscale) {
                "Check that it's awake and that Forma is running there. This phone keeps trying."
            } else {
                "Check that Forma is running there and this phone is on the same network."
            }
        Reach.NotRunning -> "Forma isn't running on $name" to "The computer is on, but Forma isn't. Start it there, and this phone connects by itself."
        Reach.Insecure -> "The connection to $name isn't secure" to "The certificate it shows isn't valid, so the app won't open it."
    }
    val label = when (reach) {
        Reach.Offline -> "Internet settings"
        Reach.TailscaleOff -> if (busy) "Turning on…" else if (stuck) "Open Tailscale" else "Turn on Tailscale"
        Reach.TailscaleMissing -> "Get Tailscale"
        else -> if (trying) "Connecting…" else "Try again"
    }
    val what = @Composable {
        Way(name, onTailscale, reach, trying)
        Spacer(Modifier.height(32.dp))
        // As tall for the shorter ones: nothing moves when one follows another.
        Column(Modifier.heightIn(min = 88.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
            Title(title)
            Spacer(Modifier.height(8.dp))
            Text(text, color = LocalColors.current.muted)
        }
    }
    val actions = @Composable {
        Button(label, onFix, Modifier.fillMaxWidth(), enabled = !trying && !(busy && reach == Reach.TailscaleOff))
        Spacer(Modifier.height(10.dp))
        Button("Servers", onServers, Modifier.fillMaxWidth(), Look.Secondary)
    }
    // Held sideways, a phone has no room for them above each other.
    if (LocalConfiguration.current.screenHeightDp < 480) {
        Page(width = 760.dp) {
            Row(Modifier.weight(1f), Arrangement.spacedBy(40.dp), Alignment.CenterVertically) {
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(vertical = 16.dp)) { what() }
                Column(Modifier.width(264.dp).padding(top = 48.dp)) {
                    actions()
                    foot()
                }
            }
        }
    } else {
        Page {
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 24.dp), Arrangement.Center) { what() }
            actions()
            Spacer(Modifier.height(12.dp))
            foot()
        }
    }
}

private enum class Stop { Fine, Bad, Unknown }

private enum class Leg { Open, Trying, Closed }

/** The way from this phone to the server, up to where it ends. (The words under it say the same.) */
@Composable
private fun Way(server: String, tailscale: Boolean, reach: Reach, trying: Boolean) {
    val stops = listOfNotNull(Icons.Phone to "Phone", (Icons.Shield to "Tailscale").takeIf { tailscale }, Icons.Server to server)
    val last = stops.lastIndex
    val ends = when (reach) {
        Reach.Offline -> 0
        Reach.TailscaleOff, Reach.TailscaleMissing -> 1
        else -> last
    }
    Row(Modifier.clearAndSetSemantics {}) {
        stops.forEachIndexed { i, (icon, name) ->
            if (i > 0) {
                Leg(
                    when {
                        i < ends -> Leg.Open
                        i > ends -> Leg.Closed
                        trying -> Leg.Trying
                        reach == Reach.NotRunning || reach == Reach.Insecure -> Leg.Open
                        else -> Leg.Closed
                    },
                )
            }
            Stop(
                icon,
                name,
                when {
                    i < ends -> Stop.Fine
                    i > ends || trying -> Stop.Unknown
                    else -> Stop.Bad
                },
            )
        }
    }
}

@Composable
private fun Stop(icon: ImageVector, name: String, stop: Stop) {
    val colors = LocalColors.current
    Column(Modifier.size(width = 60.dp, height = 88.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box {
            Box(Modifier.size(60.dp).clip(RoundedCornerShape(18.dp)).background(colors.fill), Alignment.Center) {
                Icon(icon, null, Modifier.alpha(if (stop == Stop.Unknown) 0.5f else 1f), size = 26.dp)
            }
            if (stop != Stop.Unknown) {
                Box(Modifier.align(Alignment.BottomEnd).offset(6.dp, 6.dp).size(26.dp).clip(CircleShape).background(colors.background), Alignment.Center) {
                    Box(Modifier.size(20.dp).clip(CircleShape).background(if (stop == Stop.Fine) colors.ok else colors.danger), Alignment.Center) {
                        Icon(if (stop == Stop.Fine) Icons.Check else Icons.Close, null, size = 14.dp, tint = Color.White)
                    }
                }
            }
        }
        Spacer(Modifier.weight(1f))
        Text(
            name,
            Modifier.wrapContentWidth(unbounded = true).widthIn(max = 104.dp),
            style = Type.small,
            color = if (stop == Stop.Bad) colors.text else colors.muted,
            maxLines = 1,
        )
    }
}

@Composable
private fun Leg(leg: Leg) {
    val colors = LocalColors.current
    // Dots that go on toward the next stop.
    val turn = if (leg == Leg.Trying) {
        rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(500, easing = LinearEasing)))
    } else {
        null
    }
    Canvas(Modifier.padding(horizontal = 10.dp).size(width = 30.dp, height = 60.dp)) {
        val y = size.height / 2
        val gap = 7.dp.toPx()
        drawLine(
            if (leg == Leg.Open) colors.ok else colors.muted,
            Offset(1.dp.toPx(), y),
            Offset(size.width - 1.dp.toPx(), y),
            2.dp.toPx(),
            StrokeCap.Round,
            if (leg == Leg.Open) null else PathEffect.dashPathEffect(floatArrayOf(0.01f, gap), -(turn?.value ?: 0f) * gap),
            alpha = if (leg == Leg.Closed) 0.6f else 1f,
        )
    }
}
