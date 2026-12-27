package dev.freeranger.forma.ui

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import dev.freeranger.forma.Server
import dev.freeranger.forma.Tailscale
import dev.freeranger.forma.Target
import dev.freeranger.forma.web.Trouble
import kotlin.coroutines.cancellation.CancellationException

/** This screen shows behind another one that Back is leaving: nothing in it starts yet. */
val LocalUnder = staticCompositionLocalOf { false }

/** A field that has the keyboard as soon as its screen is in front. */
@Composable
private fun first(): FocusRequester {
    val field = remember { FocusRequester() }
    val under = LocalUnder.current
    LaunchedEffect(under) { if (!under) field.requestFocus() }
    return field
}

/** A screen of the app's own: the background, clear of the bars and the keyboard, no wider than it reads well. */
@Composable
fun Page(content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize().background(LocalColors.current.background).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(), Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 480.dp).fillMaxSize().padding(horizontal = 20.dp), content = content)
    }
}

/** The mark, where Android's own opening screen has it, until the page is there. */
@Composable
fun Cover() {
    Box(Modifier.fillMaxSize().background(LocalColors.current.background), Alignment.Center) { Mark(72.dp) }
}

/** What to do about a problem, when it's something else than trying again. */
class Help(val label: String, val go: () -> Unit)

/** How the connecting goes. */
class Attempt(val busy: Boolean, val problem: String?, val help: Help?)

@Composable
private fun Problem(attempt: Attempt) {
    if (attempt.problem == null) return
    // With something to do about it, it's a step on the way.
    val color = if (attempt.help == null) LocalColors.current.dangerText else LocalColors.current.muted
    Text(attempt.problem, Modifier.padding(bottom = 16.dp).semantics { liveRegion = LiveRegionMode.Polite }, color = color)
}

/** What scrolls on a page. With the keyboard up, or a problem, its end stays in view: that's where the button to press is. */
@Composable
private fun ColumnScope.Scroll(attempt: Attempt, arrangement: Arrangement.Vertical = Arrangement.Top, content: @Composable ColumnScope.() -> Unit) {
    val scroll = rememberScrollState()
    val end = WindowInsets.ime.getBottom(LocalDensity.current) > 0 || attempt.problem != null
    LaunchedEffect(end, scroll.maxValue) { if (end) scroll.scrollTo(scroll.maxValue) }
    Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll), arrangement, content = content)
}

/** Where the server is: a computer's name is enough. Or its code, to scan. */
@Composable
private fun Where(name: TextFieldValue, onName: (TextFieldValue) -> Unit, attempt: Attempt, onConnect: () -> Unit, onScan: () -> Unit, modifier: Modifier = Modifier) {
    val ready = !attempt.busy && name.text.isNotBlank()
    Field(
        "Computer name or address",
        name,
        onName,
        "studio",
        modifier,
        KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
        KeyboardActions(onGo = { if (ready) onConnect() }),
    )
    Spacer(Modifier.height(16.dp))
    Problem(attempt)
    if (attempt.help != null) {
        Button(attempt.help.label, attempt.help.go, Modifier.fillMaxWidth())
    } else {
        Button(if (attempt.busy) "Connecting…" else "Connect", onConnect, Modifier.fillMaxWidth(), enabled = ready)
    }
    Spacer(Modifier.height(10.dp))
    Button("Scan code", onScan, Modifier.fillMaxWidth(), Look.Secondary, icon = Icons.Scan, enabled = !attempt.busy)
    Spacer(Modifier.height(16.dp))
}

/** The first time: what this needs, and the way in. */
@Composable
fun Welcome(
    notice: String?,
    name: TextFieldValue,
    onName: (TextFieldValue) -> Unit,
    attempt: Attempt,
    onConnect: () -> Unit,
    onScan: () -> Unit,
    foot: @Composable () -> Unit,
) = Page {
    Scroll(attempt, Arrangement.Center) {
        Spacer(Modifier.height(24.dp))
        Mark(56.dp)
        Spacer(Modifier.height(28.dp))
        Title("Connect to your server")
        Spacer(Modifier.height(8.dp))
        if (notice != null) {
            Text(notice, color = LocalColors.current.muted)
        } else {
            Text("Your designs and the AI stay on your own computer. Start Forma there, then type that computer's name here.", color = LocalColors.current.muted)
            Spacer(Modifier.height(16.dp))
            Command("forma serve --personal --tailscale")
        }
        Spacer(Modifier.height(24.dp))
        Where(name, onName, attempt, onConnect, onScan)
    }
    foot()
}

@Composable
private fun Command(text: String) = SelectionContainer {
    Text(
        text,
        Modifier.fillMaxWidth().clip(Corners).background(LocalColors.current.fill).padding(horizontal = 14.dp, vertical = 12.dp),
        style = Type.small.copy(fontFamily = FontFamily.Monospace),
    )
}

/** Another server. */
@Composable
fun AddScreen(name: TextFieldValue, onName: (TextFieldValue) -> Unit, attempt: Attempt, onBack: () -> Unit, onConnect: () -> Unit, onScan: () -> Unit) {
    val field = first()
    Page {
        Bar("Add server", onBack)
        Scroll(attempt) { Where(name, onName, attempt, onConnect, onScan, Modifier.focusRequester(field)) }
    }
}

/** [server] doesn't know whose phone this is. */
@Composable
fun CodeScreen(server: Server, attempt: Attempt, onBack: () -> Unit, onCode: (String) -> Unit) {
    var code by remember { mutableStateOf(TextFieldValue()) }
    val field = first()
    val given = Target.code(code.text)
    val ready = !attempt.busy && given != null
    val go = { if (ready) onCode(given) }
    // Nothing is left to do once it's all there.
    LaunchedEffect(given) { go() }
    Page {
        Bar("Enter the code", onBack)
        Scroll(attempt) {
            Text(
                "To let this phone in, ${server.name} wants a code. Run “forma pair” there, or open Settings › Devices where you're already connected.",
                color = LocalColors.current.muted,
            )
            Spacer(Modifier.height(20.dp))
            Field(
                "Code",
                code,
                { code = it.copy(text = it.text.uppercase()) },
                "ABCD-EFGH",
                Modifier.focusRequester(field),
                KeyboardOptions(KeyboardCapitalization.Characters, autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = ImeAction.Go),
                KeyboardActions(onGo = { go() }),
                mono = true,
            )
            Spacer(Modifier.height(16.dp))
            Problem(attempt)
            Button(if (attempt.busy) "Connecting…" else "Connect", go, Modifier.fillMaxWidth(), enabled = ready)
            Spacer(Modifier.height(16.dp))
        }
    }
}

/** The version, or what there is to say about a newer one: here too, as Settings needs a server. */
@Composable
fun Foot(version: String, news: String?, onUpdate: (() -> Unit)?) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(news ?: "Version $version", Modifier.weight(1f), Type.small, LocalColors.current.muted, if (news == null) TextAlign.Center else TextAlign.Start)
        if (onUpdate != null) Button("Update", onUpdate, Modifier.padding(start = 12.dp), Look.Outline, height = 40.dp)
    }
}

/** The servers this phone knows, and connecting to another. */
@Composable
fun ServersScreen(
    servers: List<Server>,
    /** The one the app is on. */
    current: Server?,
    notice: String?,
    onBack: (() -> Unit)?,
    onOpen: (Server) -> Unit,
    onForget: (Server) -> Unit,
    onAdd: () -> Unit,
    foot: @Composable () -> Unit,
) {
    var asking by remember { mutableStateOf<Server?>(null) }
    Page {
        Bar("Servers", onBack)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            if (notice != null) Text(notice, Modifier.padding(bottom = 16.dp), color = LocalColors.current.muted)
            for (server in servers) ServerRow(server, server == current, { onOpen(server) }, { asking = server })
        }
        Spacer(Modifier.height(12.dp))
        Button("Add server", onAdd, Modifier.fillMaxWidth())
        Spacer(Modifier.height(12.dp))
        foot()
    }
    asking?.let { server ->
        Ask(
            title = "Remove “${server.name}”?",
            text = "Its designs stay on the server.",
            confirm = "Remove",
            onConfirm = {
                asking = null
                onForget(server)
            },
            onCancel = { asking = null },
        )
    }
}

@Composable
private fun ServerRow(server: Server, current: Boolean, onOpen: () -> Unit, onForget: () -> Unit) {
    val colors = LocalColors.current
    val presses = remember { MutableInteractionSource() }
    val pressed by presses.collectIsPressedAsState()
    Row(verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier
                .weight(1f)
                .heightIn(min = 64.dp)
                .clip(Corners)
                .background(if (pressed) colors.fill else Color.Transparent)
                .clickable(presses, indication = null, role = Role.Button, onClick = onOpen)
                .padding(vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(40.dp).clip(Corners).background(colors.fill), Alignment.Center) { Icon(Icons.Server, null, size = 20.dp, tint = colors.muted) }
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(server.name, style = Type.body.copy(fontWeight = FontWeight.Medium), maxLines = 1)
                if (current || server.address != server.name) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (current) Box(Modifier.padding(end = 7.dp).size(8.dp).clip(CircleShape).background(colors.ok))
                        Text(if (current) "Connected" else server.address, style = Type.small, color = colors.muted, maxLines = 1)
                    }
                }
            }
        }
        IconButton(Icons.Trash, "Remove ${server.name}", onForget, tint = colors.muted)
    }
}

@Composable
fun Bar(title: String, onBack: (() -> Unit)?) {
    Row(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 12.dp).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) {
            // Its icon lines up with the text below.
            IconButton(Icons.Back, "Back", onBack, Modifier.offset(x = (-13).dp))
        }
        Title(title, if (onBack != null) Modifier.offset(x = (-9).dp) else Modifier)
    }
}

/** The server's page didn't come. */
@Composable
fun TroubleScreen(
    server: Server,
    trouble: Trouble,
    busy: Boolean,
    /** Tailscale is off on this phone, and the server is on it. */
    tailscale: Help?,
    onRetry: () -> Unit,
    onServers: () -> Unit,
    foot: @Composable () -> Unit,
) = Page {
    val (title, text) = when (trouble) {
        Trouble.Unreachable -> "Can't reach ${server.name}" to
            when {
                tailscale != null -> "Tailscale is off on this phone. Forma connects by itself once it's on."
                Tailscale.has(server.host) -> "Check that ${server.name} is on and connected to Tailscale, and that Forma is running there."
                else -> "Check that the server is running, and that this phone is on the same network."
            }
        Trouble.NotRunning -> "Forma isn't running on ${server.name}" to "The computer answers, but Forma on it doesn't. Start it there."
        Trouble.Insecure -> "The connection to ${server.name} isn't secure" to "The certificate it shows isn't valid, so the app won't open it."
    }
    Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.Center) {
        Box(Modifier.size(48.dp).clip(Corners).background(LocalColors.current.fill), Alignment.Center) { Icon(Icons.Server, null, tint = LocalColors.current.muted) }
        Spacer(Modifier.height(20.dp))
        Title(title)
        Spacer(Modifier.height(8.dp))
        Text(text, color = LocalColors.current.muted)
    }
    if (tailscale != null) {
        Button(tailscale.label, tailscale.go, Modifier.fillMaxWidth())
    } else {
        Button(if (busy) "Connecting…" else "Try again", onRetry, Modifier.fillMaxWidth(), enabled = !busy)
    }
    Spacer(Modifier.height(10.dp))
    Button("Servers", onServers, Modifier.fillMaxWidth(), Look.Secondary)
    Spacer(Modifier.height(12.dp))
    foot()
}

/** Without a recent web view there's nothing to show the editor in. */
@Composable
fun OutdatedScreen() = Page {
    Column(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.Center) {
        Mark(56.dp)
        Spacer(Modifier.height(28.dp))
        Title("Android System WebView is out of date")
        Spacer(Modifier.height(8.dp))
        Text("Forma shows the editor in it. Update it in the Play Store, then open Forma again.", color = LocalColors.current.muted)
    }
}

/** A link opened in the app wants to connect it somewhere. */
@Composable
fun ConfirmServer(address: String, onConfirm: () -> Unit, onCancel: () -> Unit) =
    Ask("Connect to this server?", address, "Connect", onConfirm, onCancel, Look.Primary)

@Composable
private fun Ask(title: String, text: String, confirm: String, onConfirm: () -> Unit, onCancel: () -> Unit, look: Look = Look.Danger) = Dialog(onCancel) {
    val leaving = remember { Leaving() }
    PredictiveBackHandler { gesture ->
        try {
            gesture.collect(leaving::hold)
            leaving.leave(onCancel)
        } catch (_: CancellationException) {
            leaving.stay()
        }
    }
    Column(Modifier.leavingDialog(leaving).widthIn(max = 400.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(LocalColors.current.background).padding(20.dp)) {
        Text(title, style = Type.heading)
        Spacer(Modifier.height(6.dp))
        Text(text, color = LocalColors.current.muted)
        Spacer(Modifier.height(20.dp))
        Row {
            Button("Cancel", onCancel, Modifier.weight(1f), Look.Outline)
            Spacer(Modifier.width(10.dp))
            Button(confirm, onConfirm, Modifier.weight(1f), look)
        }
    }
}
