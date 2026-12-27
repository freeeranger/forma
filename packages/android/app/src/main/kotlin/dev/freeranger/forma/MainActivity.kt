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
import android.speech.RecognizerIntent
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewTreeObserver
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.core.graphics.Insets
import androidx.core.graphics.toColorInt
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewFeature
import dev.freeranger.forma.ui.AddScreen
import dev.freeranger.forma.ui.Attempt
import dev.freeranger.forma.ui.CodeScreen
import dev.freeranger.forma.ui.ConfirmServer
import dev.freeranger.forma.ui.Cover
import dev.freeranger.forma.ui.Foot
import dev.freeranger.forma.ui.FormaTheme
import dev.freeranger.forma.ui.Help
import dev.freeranger.forma.ui.OutdatedScreen
import dev.freeranger.forma.ui.ScanScreen
import dev.freeranger.forma.ui.ServersScreen
import dev.freeranger.forma.ui.TroubleScreen
import dev.freeranger.forma.ui.Welcome
import dev.freeranger.forma.web.Bridge
import dev.freeranger.forma.web.EditorEvents
import dev.freeranger.forma.web.EditorView
import dev.freeranger.forma.web.Trouble
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** The app: the editor of the server you're on, and over it the few screens a server can't show itself. */
class MainActivity : ComponentActivity(), EditorEvents {
    private enum class Screen { Editor, Servers, Add, Code, Scan }

    private val app get() = application as FormaApp

    private lateinit var holder: FrameLayout
    private lateinit var screens: ComposeView
    private var editor: EditorView? = null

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

    /** A link from another app asks to connect to a server: you're asked first. */
    private var offered by mutableStateOf<Target?>(null)
    private var updates by mutableStateOf<JSONObject?>(null)

    private var safe = Insets.NONE

    /** What the page has behind the status bar: whether that's dark. */
    private var darkPage: Boolean? = null

    /** Kept for a page that can take them: pictures shared to the app, and the chat of a tapped notification. */
    private var pictures: List<Uri> = emptyList()
    private var chat: String? = null

    /** The path to go back to when the page has to be loaded again. */
    private var path = "/"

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
        val root = FrameLayout(this)
        root.addView(holder, MATCH_PARENT, MATCH_PARENT)
        root.addView(screens, MATCH_PARENT, MATCH_PARENT)
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(holder, ::inset)
        onBackPressedDispatcher.addCallback(this, back)

        tailscale = Tailscale.on(this)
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

    /** Android's opening screen stays until there's something to see (for a while: a slow server shouldn't look like a hang). */
    private fun holdSplash() {
        val until = System.currentTimeMillis() + 4_000
        screens.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                val waiting = covered && screen == Screen.Editor && trouble == null && System.currentTimeMillis() < until
                if (!waiting) screens.viewTreeObserver.removeOnPreDrawListener(this)
                return !waiting
            }
        })
        // Nothing else may draw in the meantime.
        screens.postDelayed({ screens.invalidate() }, 4_050)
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
        if (trouble != null) retry()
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
        val busy = connecting != null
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
        LaunchedEffect(trouble, screen) {
            // The server may be on its way back: starting again, or the phone's connection is.
            while (trouble != null && screen == Screen.Editor) {
                delay(5_000)
                val on = editor?.server ?: break
                if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && Connect.check(on) != null && trouble != null) open(on, path)
            }
        }
        val on = editor?.server
        val failed = trouble
        val foot = @Composable { Foot(BuildConfig.VERSION_NAME, updateNews(), if (updates?.optString("phase") in listOf("available", "ready")) AppUpdates::install else null) }
        val help = if (tailscale) null else Help(if (Tailscale.installed(this)) "Open Tailscale" else "Get Tailscale") { launch(Tailscale.open(this)) }
        val attempt = Attempt(busy, problem, help.takeIf { waiting != null })
        when (screen) {
            Screen.Editor -> if (failed != null && on != null) {
                TroubleScreen(on, failed, busy, help.takeIf { failed == Trouble.Unreachable && Tailscale.has(on.host) }, ::retry, { go(Screen.Servers) }, foot)
            } else {
                Cover()
            }
            Screen.Servers -> if (servers.isEmpty()) {
                Welcome(notice, name, ::typing, attempt, ::typed, { go(Screen.Scan) }, foot)
            } else {
                ServersScreen(
                    servers = servers,
                    current = on.takeIf { trouble == null },
                    notice = notice,
                    onBack = if (on != null) ({ go(Screen.Editor) }) else null,
                    onOpen = { if (it == on && trouble == null) go(Screen.Editor) else open(it) },
                    onForget = ::forget,
                    onAdd = { go(Screen.Add) },
                    foot = foot,
                )
            }
            Screen.Add -> AddScreen(name, ::typing, attempt, { go(Screen.Servers) }, ::typed, { go(Screen.Scan) })
            Screen.Code -> asking?.let { server ->
                CodeScreen(server, attempt, { go(start) }) { connect(Target(listOf(server.url), it)) }
            }
            Screen.Scan -> ScanScreen(problem, busy, { go(start) }, { go(start) }, ::scanned)
        }
        offered?.let { target ->
            ConfirmServer(target.origins.first().substringAfter("://"), { offered = null; connect(target) }, { offered = null })
        }
    }

    private fun updateNews(): String? {
        val status = updates ?: return null
        val version = status.optJSONObject("update")?.optString("version") ?: return null
        return when (status.optString("phase")) {
            "available", "ready" -> "Version $version is out"
            "downloading" -> "Downloading $version… ${(status.optDouble("progress", 0.0) * 100).toInt()}%"
            "installing" -> "Installing $version…"
            else -> null
        }
    }

    /** Where a server's name is typed. */
    private val start get() = if (app.servers.all.value.isEmpty()) Screen.Servers else Screen.Add

    private fun go(to: Screen) {
        problem = null
        waiting = null
        connecting?.cancel()
        connecting = null
        if (to == Screen.Add || to == Screen.Editor) notice = null
        if (to != Screen.Editor) {
            WindowCompat.getInsetsController(window, holder).hide(WindowInsetsCompat.Type.ime())
            editor?.clearFocus()
        }
        screen = to
        showing()
    }

    private val back = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            val on = editor
            when {
                offered != null -> offered = null
                screen == Screen.Scan || screen == Screen.Code -> go(start)
                screen == Screen.Add -> go(Screen.Servers)
                screen == Screen.Servers && on != null -> go(Screen.Editor)
                screen == Screen.Editor && trouble == null && !covered && on != null -> on.back { if (!it) moveTaskToBack(true) }
                else -> moveTaskToBack(true)
            }
        }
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
            EditorView(this, server, dark, this).also {
                editor = it
                it.setSafe(safe, dark)
                holder.addView(it, MATCH_PARENT, MATCH_PARENT)
            }
        }
        leaving = false
        path = at
        trouble = null
        covered = true
        go(Screen.Editor)
        here.open(at)
    }

    private fun drop() {
        val old = editor ?: return
        editor = null
        holder.removeView(old)
        old.destroy()
    }

    private fun retry() {
        val on = editor ?: return
        // It covers the page until there's an answer: "Connecting…" on the button, not a flash of the mark.
        if (connecting?.isActive == true) return
        connecting = lifecycleScope.launch {
            val there = Connect.check(on.server)
            connecting = null
            if (there != null && editor === on && screen == Screen.Editor) open(on.server, path)
        }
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

    private val online = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = runOnUiThread {
            if (trouble != null && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) retry()
        }

        override fun onCapabilitiesChanged(network: Network, now: NetworkCapabilities) = runOnUiThread {
            if (tailscale == Tailscale.on(now)) return@runOnUiThread
            tailscale = !tailscale
            again()
        }

        override fun onLost(network: Network) = runOnUiThread { tailscale = Tailscale.on(this@MainActivity) }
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
                if (pictures.isEmpty()) return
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
            if (pictures.isNotEmpty()) Toast.makeText(this, R.string.pick_design, Toast.LENGTH_LONG).show()
            return
        }
        chat?.let { bridge.send("chat", JSONObject().put("id", it)) }
        chat = null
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
        path = url.toUri().path ?: "/"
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
        lifecycleScope.launch {
            delay(1_200)
            uncover()
        }
    }

    private fun uncover() {
        if (trouble != null) return
        covered = false
        showing()
    }

    override fun onTrouble(trouble: Trouble) {
        this.trouble = trouble
        covered = false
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
                body.optString("background").takeIf { it.matches(COLOR) }?.let { holder.setBackgroundColor(it.toColorInt()) }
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
                AppUpdates.install()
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
        private val COLOR = Regex("#[0-9a-fA-F]{6}")
    }
}
