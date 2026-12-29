package dev.freeranger.forma

import android.Manifest
import android.app.Activity
import android.app.UiModeManager
import android.content.ClipboardManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.speech.RecognizerIntent
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewTreeObserver
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.Toast
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.core.graphics.Insets
import androidx.core.graphics.toColorInt
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewFeature
import dev.freeranger.forma.ui.AddScreen
import dev.freeranger.forma.ui.AllowUpdates
import dev.freeranger.forma.ui.Attempt
import dev.freeranger.forma.ui.CodeScreen
import dev.freeranger.forma.ui.ConfirmServer
import dev.freeranger.forma.ui.Cover
import dev.freeranger.forma.ui.Foot
import dev.freeranger.forma.ui.FormaTheme
import dev.freeranger.forma.ui.Help
import dev.freeranger.forma.ui.Leaving
import dev.freeranger.forma.ui.LocalUnder
import dev.freeranger.forma.ui.OutdatedScreen
import dev.freeranger.forma.ui.Reach
import dev.freeranger.forma.ui.ScanScreen
import dev.freeranger.forma.ui.ServersScreen
import dev.freeranger.forma.ui.TroubleScreen
import dev.freeranger.forma.ui.Welcome
import dev.freeranger.forma.ui.behind
import dev.freeranger.forma.ui.leaving
import dev.freeranger.forma.web.Bridge
import dev.freeranger.forma.web.Designs
import dev.freeranger.forma.web.EditorEvents
import dev.freeranger.forma.web.EditorView
import dev.freeranger.forma.web.Went
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject

/** The app: the editor of the server you're on, and over it the few screens a server can't show itself. */
class MainActivity : ComponentActivity(), EditorEvents {
    private enum class Screen { Editor, Servers, Add, Code, Scan }

    private val app get() = application as FormaApp

    private lateinit var holder: FrameLayout
    private lateinit var screens: ComposeView
    private lateinit var designs: Designs
    private var editor by mutableStateOf<EditorView?>(null)

    private var screen by mutableStateOf(Screen.Editor)

    /** The editor's page isn't there yet: Forma's mark is. */
    private var covered by mutableStateOf(true)
    private var trouble by mutableStateOf<Trouble?>(null)
    private var problem by mutableStateOf<String?>(null)
    private var notice by mutableStateOf<String?>(null)
    private var connecting by mutableStateOf<Job?>(null)

    /** The server's name, as it's being typed. */
    private var name by mutableStateOf(TextFieldValue())

    /** The server that wants a code. */
    private var asking by mutableStateOf<Server?>(null)

    /** What couldn't be reached with Tailscale off: tried again once it's on. */
    private var waiting by mutableStateOf<Target?>(null)
    private var tailscale by mutableStateOf(true)

    /** This phone has no connection at all. */
    private var offline by mutableStateOf(false)

    /** Tailscale has been asked to turn on; and it didn't. */
    private var turning by mutableStateOf<Job?>(null)
    private var stuck by mutableStateOf(false)

    /** The connection is back, and the server being looked for again. */
    private var returning by mutableStateOf(false)

    /** A link from another app asks to connect to a server: you're asked first. */
    private var offered by mutableStateOf<Target?>(null)
    private var updates by mutableStateOf<JSONObject?>(null)

    /** You want the update, which Android hasn't allowed the app yet: you're told what's coming first. */
    private var allowing by mutableStateOf(false)

    private var safe = Insets.NONE

    /** What the page has behind the status bar: whether that's dark. */
    private var darkPage: Boolean? = null
    private var pageColor: Int? = null

    /** Kept for a page that can take them: pictures or a text shared to the app, and the chat of a tapped notification. */
    private var pictures: List<Uri> = emptyList()
    private var text: String? = null
    private var chat: String? = null

    /** The path to go back to when the page has to be loaded again. */
    private var path by mutableStateOf("/")

    /** Whether Back has something to close in the page (null: it hasn't said). */
    private var inside by mutableStateOf<Boolean?>(null)

    /** You disconnected this phone yourself. */
    private var leaving = false

    /** The editor needs a web view of the last few years, which phones update by themselves. */
    private val outdated = !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
        !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)

    private val dark get() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    val phoneName by lazy { Connect.phoneName(this) }
    val canUpdate get() = AppUpdates.on
    val canDictate get() = packageManager.queryIntentActivities(speech(), 0).isNotEmpty()

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        enableEdgeToEdge()
        window.isNavigationBarContrastEnforced = false
        holder = FrameLayout(this)
        screens = ComposeView(this).apply { setContent { FormaTheme { Screens() } } }
        val behind = ImageView(this)
        designs = Designs(window, holder, behind)
        val root = FrameLayout(this)
        root.addView(behind, MATCH_PARENT, MATCH_PARENT)
        root.addView(holder, MATCH_PARENT, MATCH_PARENT)
        root.addView(screens, MATCH_PARENT, MATCH_PARENT)
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(holder, ::inset)
        onBackPressedDispatcher.addCallback(this, back)
        // With nothing of ours to go back from, Back is Android's: it shows what's behind the app during the gesture.
        lifecycleScope.launch { snapshotFlow { goesBack }.collect { back.isEnabled = it } }

        tailscale = Tailscale.on(this)
        offline = getSystemService(ConnectivityManager::class.java).activeNetwork == null
        path = state?.getString("path") ?: "/"
        val last = app.servers.all.value.firstOrNull()?.takeIf { !outdated }
        if (last != null) open(last, path) else screen = Screen.Servers
        if (state == null && !outdated) take(intent)
        holdSplash()

        lifecycleScope.launch {
            AppUpdates.status.collect {
                updates = it
                editor?.bridge?.send("updates", JSONObject().put("status", it))
            }
        }
        lifecycleScope.launch { app.watcher.working.collect { AppUpdates.hold(it.isNotEmpty()) } }
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(online)
    }

    /** Android's opening screen stays until there's something to see. Not for long: the app's own can say what it's waiting for. */
    private fun holdSplash() {
        val until = SystemClock.elapsedRealtime() + SPLASH
        screens.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                val waiting = covered && screen == Screen.Editor && trouble == null && SystemClock.elapsedRealtime() < until
                if (!waiting) screens.viewTreeObserver.removeOnPreDrawListener(this)
                return !waiting
            }
        })
        // Nothing else may draw in the meantime.
        screens.postDelayed({ screens.invalidate() }, SPLASH + 50)
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        state.putString("path", path)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (!outdated) take(intent)
    }

    override fun onResume() {
        super.onResume()
        editor?.onResume()
        showing()
        if (trouble != null) returned() else look()
        again()
    }

    override fun onPause() {
        app.watcher.show(null)
        editor?.onPause()
        super.onPause()
    }

    override fun onStop() {
        WatchService.start(app)
        super.onStop()
    }

    override fun onDestroy() {
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(online)
        drop()
        super.onDestroy()
    }

    override fun onConfigurationChanged(now: Configuration) {
        super.onConfigurationChanged(now)
        window.decorView.setBackgroundColor(getColor(R.color.background))
        editor?.setDark(dark)
        bars()
    }

    // ---------- What's on screen ----------

    @Composable
    private fun Screens() {
        if (outdated) return OutdatedScreen()
        val servers by app.servers.all.collectAsStateWithLifecycle()
        val covering = screen != Screen.Editor || covered || trouble != null
        LaunchedEffect(covering, screen, trouble) {
            if (covering) {
                screens.animate().cancel()
                screens.alpha = 1f
                screens.visibility = View.VISIBLE
                holder.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            } else {
                holder.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
                editor?.requestFocus()
                screens.animate().alpha(0f).setDuration(150).withEndAction { screens.visibility = View.GONE }
            }
            bars()
        }
        // What fades away once the page is there: what was in front of it last.
        var last by remember { mutableStateOf(screen) }
        if (covering) last = screen
        LaunchedEffect(trouble, screen) {
            // The server may be on its way back: starting again, or the phone's connection is.
            while (trouble != null && screen == Screen.Editor) {
                delay(5_000)
                val on = editor ?: break
                if (connecting == null && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) asked(on, ask(on.server))
            }
        }
        val under = under
        Box(Modifier.fillMaxSize()) {
            // Keyed, so that the one Back goes to is the same one afterwards.
            for (at in listOfNotNull(under, if (covering) screen else last).distinct()) key(at) {
                if (at == under) {
                    // The page itself is behind these screens.
                    if (at != Screen.Editor || covered || trouble != null) {
                        CompositionLocalProvider(LocalUnder provides true) {
                            Box(Modifier.fillMaxSize().behind(front).clearAndSetSemantics {}) { Show(at, servers) }
                        }
                    }
                    Box(Modifier.fillMaxSize().drawBehind { drawRect(Color.Black, alpha = front.dim) })
                } else {
                    Box(Modifier.fillMaxSize().leaving(front)) { Show(at, servers) }
                }
            }
        }
        offered?.let { target ->
            ConfirmServer(target.origins.first().substringAfter("://"), { offered = null; connect(target) }, { offered = null })
        }
        if (allowing) AllowUpdates({ allowing = false; allow() }, { allowing = false })
    }

    @Composable
    private fun Show(at: Screen, servers: List<Server>) {
        val busy = connecting != null
        val on = editor?.server
        val failed = trouble
        val foot = @Composable { Foot(BuildConfig.VERSION_NAME, AppUpdates.now.collectAsStateWithLifecycle().value, ::update) }
        val help = if (tailscale) null else Help(if (!Tailscale.installed(this)) "Get Tailscale" else if (stuck) "Open Tailscale" else if (turning != null) "Turning on…" else "Turn on Tailscale", ::turnOn)
        val attempt = Attempt(busy, problem, help.takeIf { waiting != null })
        when (at) {
            Screen.Editor -> if (failed != null && on != null) {
                val reach = reach(on, failed)
                TroubleScreen(on, reach, if (reach == Reach.TailscaleOff) turning != null else busy, stuck, { fix(reach) }, { go(Screen.Servers) }, foot)
            } else {
                Cover(on?.name)
            }
            Screen.Servers -> if (servers.isEmpty()) {
                Welcome(notice, name, ::typing, attempt, ::typed, { go(Screen.Scan) }, foot)
            } else {
                ServersScreen(
                    servers = servers,
                    current = on.takeIf { trouble == null },
                    notice = notice,
                    onBack = if (on != null) ::goBack else null,
                    onOpen = { if (it == on && trouble == null) goBack() else open(it) },
                    onForget = ::forget,
                    onAdd = { go(Screen.Add) },
                    foot = foot,
                )
            }
            Screen.Add -> AddScreen(name, ::typing, attempt, ::goBack, ::typed, { go(Screen.Scan) })
            Screen.Code -> asking?.let { server ->
                CodeScreen(server, attempt, ::goBack) { connect(Target(listOf(server.url), it)) }
            }
            Screen.Scan -> ScanScreen(problem, busy, ::goBack, ::goBack, ::scanned)
        }
    }

    /** Where a server's name is typed. */
    private val start get() = if (app.servers.all.value.isEmpty()) Screen.Servers else Screen.Add

    private fun go(to: Screen) {
        problem = null
        waiting = null
        stop()
        if (to == Screen.Add || to == Screen.Editor) notice = null
        if (to != Screen.Editor) {
            WindowCompat.getInsetsController(window, holder).hide(WindowInsetsCompat.Type.ime())
            editor?.clearFocus()
        }
        val from = screen
        screen = to
        // Further in, it slides in over where you were.
        if (to > from && (from != Screen.Editor || editor != null) && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
            front.finish()
            under = from
            screens.animate().cancel()
            screens.alpha = 1f
            screens.visibility = View.VISIBLE
            front.enter(::settled)
        }
        showing()
    }

    // ---------- Back ----------

    /** Where Back goes from a screen of the app's own. */
    private val before get() = when (screen) {
        Screen.Scan, Screen.Code -> start
        Screen.Add -> Screen.Servers
        Screen.Servers -> Screen.Editor.takeIf { editor != null }
        Screen.Editor -> null
    }

    /** Whether Back does something in the app, rather than leave it. */
    private val goesBack
        get() = if (screen == Screen.Editor) trouble == null && !covered && !designs.away && (path != "/" || inside != false) else before != null

    /** What the gesture that's going on moves. (Something open in the page moves by itself.) */
    private enum class Held { Nothing, Screen, Page, Design }

    private var held = Held.Nothing

    /** The screen that shows behind the one that's being left, or that's coming in. */
    private var under by mutableStateOf<Screen?>(null)
    private val front = Leaving { if (under == Screen.Editor && !covered && trouble == null) holder.translationX = it.behind(holder.width.toFloat()) }

    /** Nothing moves any more. */
    private fun settled() {
        under = null
        holder.translationX = 0f
    }

    /** What the arrow at the top does, and the end of a gesture. */
    private fun goBack() {
        // Twice in a row: the second one doesn't wait for the first to be gone.
        if (front.going) front.finish()
        val from = screen
        val to = before ?: return
        if (under != to) {
            front.finish()
            under = to
        }
        front.leave {
            // Uncovered already: there's nothing left to fade away.
            if (to == Screen.Editor && !covered && trouble == null) screens.alpha = 0f
            settled()
            // Unless something else came up in the meantime (the camera found a code).
            if (screen == from) go(to)
            front.reset()
        }
    }

    private val back = object : OnBackPressedCallback(true) {
        /** The gesture's last. */
        private var at: BackEventCompat? = null

        override fun handleOnBackStarted(backEvent: BackEventCompat) {
            front.finish()
            at = backEvent
            under = before
            held = if (under != null) Held.Screen else Held.Page
            if (held == Held.Page) editor?.hold("start")
        }

        override fun handleOnBackProgressed(backEvent: BackEventCompat) {
            at = backEvent
            when (held) {
                Held.Screen -> front.hold(backEvent)
                Held.Page -> editor?.hold("move", backEvent)
                Held.Design -> designs.hold(backEvent, darkPage, pageColor ?: getColor(R.color.background))
                Held.Nothing -> {}
            }
        }

        override fun handleOnBackCancelled() {
            when (held) {
                Held.Screen -> front.stay(::settled)
                Held.Page -> editor?.hold("cancel")
                Held.Design -> designs.stay()
                Held.Nothing -> {}
            }
            held = Held.Nothing
        }

        override fun handleOnBackPressed() {
            val what = held
            held = Held.Nothing
            if (before != null) goBack() else page(what == Held.Design)
        }

        private fun page(moved: Boolean) {
            val on = editor
            if (on == null || trouble != null || covered || designs.away) {
                moveTaskToBack(true)
                return
            }
            val leave = { designs.leave(darkPage, pageColor ?: getColor(R.color.background)) }
            if (moved) leave()
            on.back {
                when (it) {
                    Went.ToDesigns -> {
                        if (!moved) leave()
                        expect(on, "/")
                    }
                    Went.Inside -> if (moved) designs.stay()
                    Went.Nowhere -> {
                        if (moved) designs.stay()
                        moveTaskToBack(true)
                    }
                }
            }
        }

        /** The page has nothing to close: on a design, that's what Back leaves. */
        fun nothingInside() {
            if (held != Held.Page || path == "/") return
            held = Held.Design
            at?.let(::handleOnBackProgressed)
        }
    }

    override fun onOpening(path: String) {
        editor?.let { expect(it, path) }
        if (screens.isVisible) return
        // A menu or a dialog that did it is still closing.
        if (inside == false) designs.remember(darkPage) else holder.postDelayed({ if (this.path == "/" && !screens.isVisible) designs.remember(darkPage) }, 120)
    }

    /** The page is told where the bars are and draws under them; the keyboard makes it shorter. */
    private fun inset(view: View, insets: WindowInsetsCompat): WindowInsetsCompat {
        val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
        view.setPadding(0, 0, 0, keyboard)
        safe = if (keyboard > 0) Insets.of(bars.left, bars.top, bars.right, 0) else bars
        editor?.setSafe(safe, dark)
        return WindowInsetsCompat.CONSUMED
    }

    /** Dark icons on a light bar, and the other way around. */
    private fun bars() {
        val page = screen == Screen.Editor && !covered && trouble == null
        val onDark = if (screen == Screen.Scan) true else if (page) darkPage ?: dark else dark
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !onDark
            // The bottom of the page is the interface's, whatever is at the top (a preview's own background).
            isAppearanceLightNavigationBars = if (page) !dark else !onDark
        }
    }

    /** What you're looking at, for the notifications: none about the design in front of you. */
    private fun showing() {
        val at = if (screen == Screen.Editor && trouble == null && lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) editor?.path else null
        app.watcher.show(if (at != null) editor!!.server.url + at else if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) "" else null)
    }

    // ---------- Servers ----------

    private fun open(server: Server, at: String = "/") {
        for (same in app.servers.use(server)) app.scope.launch { Connect.leave(same) }
        val here = editor?.takeIf { it.server == server } ?: run {
            drop()
            darkPage = null
            pageColor = null
            EditorView(this, server, dark, this).also {
                editor = it
                it.setSafe(safe, dark)
                holder.addView(it, MATCH_PARENT, MATCH_PARENT)
            }
        }
        leaving = false
        path = at
        inside = null
        trouble = null
        covered = true
        designs.reset()
        go(Screen.Editor)
        here.open(at)
        expect(here, at)
    }

    private fun drop() {
        val old = editor ?: return
        watching?.cancel()
        editor = null
        designs.forget()
        holder.removeView(old)
        old.destroy()
    }

    /** What [server] needs to be reached is off on this phone. */
    private fun away(server: Server) = offline || !tailscale && Tailscale.has(server.host)

    private fun reach(server: Server, failed: Trouble) = when {
        failed == Trouble.NotRunning -> Reach.NotRunning
        failed == Trouble.Insecure -> Reach.Insecure
        offline -> Reach.Offline
        away(server) -> if (Tailscale.installed(this)) Reach.TailscaleOff else Reach.TailscaleMissing
        returning -> Reach.Connecting
        else -> Reach.Silent
    }

    private fun fix(reach: Reach) = when (reach) {
        Reach.Offline -> launch(Intent(Settings.Panel.ACTION_INTERNET_CONNECTIVITY))
        Reach.TailscaleOff, Reach.TailscaleMissing -> turnOn()
        else -> retry()
    }

    /** Tailscale, without leaving the app if it can be helped. What's waiting for it goes on once it's on. */
    private fun turnOn() {
        if (turning != null) return
        if (stuck || !Tailscale.installed(this) || !Tailscale.turnOn(this)) return launch(Tailscale.open(this))
        turning = lifecycleScope.launch {
            delay(10_000)
            turning = null
            stuck = true
        }
    }

    /** Looks after a page that was asked for: whether it can come at all. */
    private var watching: Job? = null

    /**
     * What keeps [server] from answering, or null when it does. The web view itself takes minutes to say so, and with
     * what it needs switched off there's no point in waiting (but for a moment: there may be another way).
     */
    private suspend fun ask(server: Server): Trouble? {
        val answer = app.scope.async { Connect.trouble(server) }
        suspend fun within(ms: Long) = withTimeoutOrNull(ms) { answer.join() } != null
        if (away(server) && !within(800) && away(server)) return Trouble.Unreachable
        return if (within(10_000)) answer.await() else Trouble.Unreachable
    }

    /** The page at [at] is on its way to [on], which is watched until it's there. */
    private fun expect(on: EditorView, at: String) {
        watching?.cancel()
        watching = lifecycleScope.launch {
            while (true) {
                ask(on.server)?.let { return@launch missed(on, at, it) }
                delay(10_000)
            }
        }
    }

    /**
     * Back in the app, or a connection is gone: the list of designs is of no use without its server. (A design is: it
     * keeps what you do until the server's back, and says so itself.)
     */
    private fun look() {
        val on = editor ?: return
        if (trouble != null || covered || path != "/" || screen != Screen.Editor || watching?.isActive == true) return
        watching = lifecycleScope.launch {
            var trouble: Trouble? = null
            // A phone that just woke up needs a moment.
            repeat(3) {
                if (it > 0) delay(1_000)
                trouble = ask(on.server) ?: return@launch
            }
            missed(on, "/", trouble!!)
        }
    }

    private fun missed(on: EditorView, at: String, trouble: Trouble) {
        if (editor !== on || this.trouble != null) return
        on.giveUp()
        onTrouble(trouble, at)
    }

    /** What was missing is back, or you are: the server is looked for. (After Tailscale is on it takes a moment to find it.) */
    private fun returned() {
        if (returning) stop()
        if (trouble == null || screen != Screen.Editor || editor?.let { away(it.server) } != false) return
        if (!lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
        stop()
        returning = true
        retry(8_000)
    }

    /** It covers the page until there's an answer: "Connecting…" on the button, not a flash of the mark. */
    private fun retry(ms: Long = 0) {
        val on = editor ?: return
        if (connecting != null) return
        connecting = lifecycleScope.launch {
            // An answer that comes at once would only flicker.
            val seen = launch { delay(600) }
            val until = SystemClock.elapsedRealtime() + ms
            var still = ask(on.server)
            while (still == Trouble.Unreachable && SystemClock.elapsedRealtime() < until) {
                delay(1_000)
                still = ask(on.server)
            }
            if (still != null) seen.join() else seen.cancel()
            returning = false
            connecting = null
            asked(on, still)
        }
    }

    /** What there is to say about [on] now: nothing any more, and its page comes. */
    private fun asked(on: EditorView, still: Trouble?) {
        if (editor !== on || trouble == null || screen != Screen.Editor) return
        if (still == null) open(on.server, path) else trouble = still
    }

    /** What was being tried. */
    private fun stop() {
        connecting?.cancel()
        connecting = null
        returning = false
    }

    private fun forget(server: Server) {
        val current = editor?.server == server
        app.servers.forget(server)
        app.scope.launch { Connect.leave(server) }
        if (current) {
            drop()
            trouble = null
        }
        if (current && screen == Screen.Editor) go(Screen.Servers)
    }

    private fun scanned(text: String) {
        val target = Target.parse(text)
        if (target?.code == null) {
            problem = "That isn't a code from Forma."
            return
        }
        connect(target)
    }

    private fun typing(now: TextFieldValue) {
        // Another name: what was wrong with the last one is history.
        if (now.text != name.text) {
            problem = null
            waiting = null
        }
        name = now
    }

    private fun typed() {
        val target = Target.parse(name.text)
        if (target == null) problem = "That isn't a computer's name or address." else connect(target)
    }

    private fun connect(target: Target, tries: Int = 1) {
        if (connecting != null) return
        problem = null
        waiting = null
        connecting = lifecycleScope.launch {
            try {
                val server = patiently(tries) { Connect.connect(this@MainActivity, target) }
                connecting = null
                screens.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
                name = TextFieldValue()
                open(server)
            } catch (e: NeedsCode) {
                connecting = null
                go(Screen.Code)
                asking = e.server
            } catch (e: ConnectError) {
                connecting = null
                problem = e.message
                if (e.tailscale) waiting = target
                if (screen == Screen.Editor || screen == Screen.Servers) screen = start
            }
        }
    }

    private suspend fun <T> patiently(tries: Int, act: suspend () -> T): T {
        repeat(tries - 1) {
            try {
                return act()
            } catch (_: ConnectError) {
                delay(1_000)
            }
        }
        return act()
    }

    /** Tailscale is on now: what was waiting for it. (It takes a moment to find computers by name.) */
    private fun again() {
        val target = waiting ?: return
        if (tailscale && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) connect(target, tries = 5)
    }

    private fun online(on: Boolean, tailscale: Boolean) {
        if (offline == !on && this.tailscale == tailscale) return
        offline = !on
        this.tailscale = tailscale
        if (tailscale) {
            turning?.cancel()
            turning = null
            stuck = false
        }
        if (trouble != null) returned() else if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) look()
        again()
    }

    private val online = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, now: NetworkCapabilities) = runOnUiThread { online(true, Tailscale.on(now)) }

        override fun onLost(network: Network) = runOnUiThread { online(false, false) }
    }

    // ---------- From other apps ----------

    private fun take(intent: Intent) {
        when (intent.action) {
            Intent.ACTION_VIEW -> {
                offered = intent.dataString?.let(Target::parse) ?: return
            }
            OPEN_CHAT -> {
                val server = app.servers.all.value.find { it.url == intent.getStringExtra("server") } ?: return
                val at = intent.getStringExtra("path")?.takeIf { it.startsWith("/d/") } ?: return
                chat = intent.getStringExtra("chat")
                if (editor?.server == server && editor?.path == at && trouble == null && !covered) {
                    go(Screen.Editor)
                    give("design")
                } else {
                    open(server, at)
                }
            }
            Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
                pictures = Files.shared(this, intent).take(5)
                text = Files.sharedText(this, intent)
                if (pictures.isEmpty() && text == null) return
                val at = editor?.path
                if (covered || trouble != null || at == null) return
                if (screen != Screen.Editor) go(Screen.Editor)
                give(if (at.startsWith("/d/")) "design" else "start")
            }
        }
    }

    /** The page can take what was kept for it. */
    private fun give(page: String) {
        val bridge = editor?.bridge ?: return
        if (page != "design") {
            val what = text?.let { if (it.contains("http://") || it.contains("https://")) R.string.pick_design_link else R.string.pick_design_text }
                ?: R.string.pick_design.takeIf { pictures.isNotEmpty() }
            what?.let { Toast.makeText(this, it, Toast.LENGTH_LONG).show() }
            return
        }
        chat?.let { bridge.send("chat", JSONObject().put("id", it)) }
        chat = null
        text?.let { bridge.send("text", JSONObject().put("text", it)) }
        text = null
        val shared = pictures.ifEmpty { return }
        pictures = emptyList()
        lifecycleScope.launch {
            val files = withContext(Dispatchers.IO) { shared.mapNotNull { Files.read(this@MainActivity, it) } }
            if (files.isEmpty()) {
                Toast.makeText(this@MainActivity, R.string.unreadable_picture, Toast.LENGTH_LONG).show()
            } else {
                bridge.send("attach", JSONObject().put("files", JSONArray(files)))
            }
        }
    }

    // ---------- The page ----------

    override fun onPage(url: String) {
        val at = url.toUri().path ?: "/"
        if (at != path) inside = null
        if (path == "/" && at.startsWith("/d/") && !covered && !screens.isVisible) designs.opening(darkPage)
        path = at
        showing()
        rename()
    }

    /** Added before servers said what they're called: it's asked, once. */
    private fun rename() {
        val server = editor?.server?.takeIf { it.personal && it.given == null } ?: return
        if (renamed == server) return
        renamed = server
        lifecycleScope.launch { Connect.check(server)?.takeIf { it == server && it.given != null }?.let(app.servers::name) }
    }

    private var renamed: Server? = null

    override fun onLoaded() {
        // A page without the editor's scripts (a team server's sign-in) doesn't say it's ready.
        val at = path
        lifecycleScope.launch {
            delay(1_200)
            if (at == path) uncover()
        }
    }

    private fun uncover() {
        if (trouble != null) return
        watching?.cancel()
        covered = false
        if (path == "/") designs.arrived() else designs.opened()
        showing()
    }

    override fun onTrouble(trouble: Trouble, path: String) {
        watching?.cancel()
        this.trouble = trouble
        this.path = path
        covered = false
        designs.arrived()
        designs.opened()
        showing()
    }

    override fun onSignedOut() {
        val server = editor?.server ?: return
        app.servers.forget(server)
        drop()
        notice = if (leaving) null else "This phone was disconnected from ${server.name}. You can connect it again."
        name = (server.given ?: server.address).let { TextFieldValue(it, TextRange(it.length)) }
        problem = null
        screen = Screen.Servers
    }

    override fun onLink(uri: Uri) {
        if (uri.scheme != "https" && uri.scheme != "http" && uri.scheme != "mailto") return
        launch(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
    }

    override fun onGone() {
        val server = editor?.server ?: return
        drop()
        open(server, path)
    }

    override fun onRequest(type: String, body: JSONObject, answer: Bridge.Answer) {
        when (type) {
            "ready" -> {
                uncover()
                give(body.optString("page"))
                answer.value()
            }
            "theme" -> {
                darkPage = body.getBoolean("dark")
                body.optString("background").takeIf { it.matches(COLOR) }?.let {
                    pageColor = it.toColorInt()
                    holder.setBackgroundColor(it.toColorInt())
                }
                bars()
                answer.value()
            }
            "pickTheme" -> {
                // The app's own screens, its opening screen and the page's "system" all follow this.
                getSystemService(UiModeManager::class.java).setApplicationNightMode(
                    when (body.getString("theme")) {
                        "dark" -> UiModeManager.MODE_NIGHT_YES
                        "light" -> UiModeManager.MODE_NIGHT_NO
                        // For an app this means: as the phone is.
                        else -> UiModeManager.MODE_NIGHT_AUTO
                    },
                )
                answer.value()
            }
            "back" -> {
                inside = body.getBoolean("inside")
                if (inside == false) back.nothingInside()
                answer.value()
            }
            "tick" -> {
                holder.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                answer.value()
            }
            "servers" -> {
                notice = null
                go(Screen.Servers)
                answer.value()
            }
            "signedOut" -> {
                leaving = true
                answer.value()
            }
            "watchChat" -> {
                val server = editor?.server ?: return
                app.watcher.watch(Reply(server.url, body.getString("path"), body.getString("chat"), body.optString("name")))
                askToNotify()
                answer.value()
            }
            "dictate" -> dictate(answer)
            // Pages that came over plain http can't read it themselves.
            "paste" -> {
                val copied = getSystemService(ClipboardManager::class.java).primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)
                answer.value(JSONObject().put("html", copied?.htmlText.orEmpty()).put("text", copied?.text?.toString().orEmpty()))
            }
            "share" -> file(answer) { Files.shareIntent(this, body) }?.let(::launch)
            "save" -> lifecycleScope.launch {
                try {
                    withContext(Dispatchers.IO) { Files.save(this@MainActivity, body.getJSONObject("file")) }
                    answer.value()
                } catch (e: IOException) {
                    answer.error(e.message ?: "Couldn't save the file.")
                }
            }
            "updates" -> answer.value(updates)
            "updatePrefs" -> {
                AppUpdates.set(body.optString("channel"), body.optString("mode"))
                answer.value()
            }
            "checkForUpdates" -> {
                AppUpdates.check()
                answer.value()
            }
            "installUpdate" -> {
                update()
                answer.value()
            }
            else -> answer.error("This version of the app doesn't know “$type”.")
        }
    }

    private fun <T> file(answer: Bridge.Answer, make: () -> T): T? = try {
        make().also { answer.value() }
    } catch (e: IOException) {
        answer.error(e.message ?: "Couldn't write the file.")
        null
    }

    private fun launch(intent: Intent) {
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.nothing_opens, Toast.LENGTH_LONG).show()
        }
    }

    // ---------- The app's own updates ----------

    private fun update() {
        if (AppUpdates.allowed) AppUpdates.install() else allowing = true
    }

    /** Back from the settings: with the switch on, the update goes on by itself. */
    private val allowed = registerForActivityResult(StartActivityForResult()) { if (AppUpdates.allowed) AppUpdates.install() }

    private fun allow() = try {
        allowed.launch(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:$packageName".toUri()))
    } catch (_: ActivityNotFoundException) {
        // Android's own question finds the way there, then.
        AppUpdates.install()
    }

    // ---------- Things the page asks the phone for ----------

    private var heard: Bridge.Answer? = null
    private val listen = registerForActivityResult(StartActivityForResult()) { result: ActivityResult ->
        val words = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
        heard?.value(if (result.resultCode == Activity.RESULT_OK) words.orEmpty() else "")
        heard = null
    }

    private fun speech() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)

    private fun dictate(answer: Bridge.Answer) {
        heard?.value("")
        heard = answer
        try {
            listen.launch(speech())
        } catch (_: ActivityNotFoundException) {
            heard = null
            answer.error("This phone has nothing that listens.")
        }
    }

    private val notify = registerForActivityResult(RequestPermission()) {}

    /** Once, when it first makes sense: a reply is on its way. */
    private fun askToNotify() {
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        val saved = getSharedPreferences("asked", MODE_PRIVATE)
        if (saved.getBoolean("notifications", false)) return
        saved.edit().putBoolean("notifications", true).apply()
        notify.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    private var chosen: ValueCallback<Array<Uri>>? = null
    private val one = registerForActivityResult(PickVisualMedia()) { choose(listOfNotNull(it)) }
    private val several = registerForActivityResult(PickMultipleVisualMedia()) { choose(it) }
    private val files = registerForActivityResult(StartActivityForResult()) {
        choose(WebChromeClient.FileChooserParams.parseResult(it.resultCode, it.data)?.toList().orEmpty())
    }

    private fun choose(uris: List<Uri>) {
        chosen?.onReceiveValue(uris.toTypedArray().ifEmpty { null })
        chosen = null
    }

    override fun onChooseFiles(chosen: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
        this.chosen?.onReceiveValue(null)
        this.chosen = chosen
        val types = params.acceptTypes.flatMap { it.split(',') }.map { it.trim() }.filter { it.isNotEmpty() }
        val kind = when {
            types.isNotEmpty() && types.all { it.startsWith("image/") } -> PickVisualMedia.ImageOnly
            types.isNotEmpty() && types.all { it.startsWith("video/") } -> PickVisualMedia.VideoOnly
            else -> null
        }
        try {
            when {
                kind == null -> files.launch(params.createIntent())
                params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE -> several.launch(PickVisualMediaRequest(kind))
                else -> one.launch(PickVisualMediaRequest(kind))
            }
        } catch (_: ActivityNotFoundException) {
            this.chosen = null
            return false
        }
        return true
    }

    companion object {
        const val OPEN_CHAT = "dev.freeranger.forma.OPEN_CHAT"

        /** How long Android's opening screen stays at most, in milliseconds. */
        private const val SPLASH = 1_500L
        private val COLOR = Regex("#[0-9a-fA-F]{6}")
    }
}
