package dev.freeranger.forma.web

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.BackEventCompat
import androidx.core.graphics.Insets
import androidx.webkit.ScriptHandler
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import dev.freeranger.forma.BuildConfig
import dev.freeranger.forma.MainActivity
import dev.freeranger.forma.Server
import dev.freeranger.forma.Trouble
import dev.freeranger.forma.origin
import org.json.JSONArray
import org.json.JSONObject

/** What Back did. */
enum class Went {
    /** Closed something in the page. */
    Inside,

    /** The designs are on their way. */
    ToDesigns,

    /** There's nowhere to go from here. */
    Nowhere,
}

interface EditorEvents {
    /** A design is opened from the list, which is still on screen: the page at [path] is asked for. */
    fun onOpening(path: String)

    /** Another page is on its way, or came by itself (a design opened from the list). */
    fun onPage(url: String)

    /** The page is there. (The editor's says itself when it can be used: "ready".) */
    fun onLoaded()

    /** The page at [path] didn't come. */
    fun onTrouble(trouble: Trouble, path: String)

    /** This phone isn't connected to its server any more. */
    fun onSignedOut()

    /** A link to somewhere else. */
    fun onLink(uri: Uri)

    fun onChooseFiles(chosen: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean

    /** The system took the page's process away. */
    fun onGone()

    fun onRequest(type: String, body: JSONObject, answer: Bridge.Answer)
}

/** The editor, as [server] serves it: a web view that shows nothing else. */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class EditorView(private val activity: MainActivity, val server: Server, dark: Boolean, private val events: EditorEvents) : WebView(activity) {
    val bridge: Bridge
    private var setup: ScriptHandler? = null
    private var safe = Insets.NONE

    /** Nothing has been shown yet, or the last page didn't come: what's on screen isn't a page of the server. */
    private var failed = false

    init {
        setBackgroundColor(Color.TRANSPARENT)
        // The page draws its own; the web view's glow and bars don't belong to it.
        overScrollMode = OVER_SCROLL_NEVER
        isVerticalScrollBarEnabled = false
        isHorizontalScrollBarEnabled = false
        settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            // Designs are drawn at their own sizes: the phone's font size would change them (the interface's is in Settings).
            textZoom = 100
            useWideViewPort = true
            loadWithOverviewMode = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString += " Forma/${BuildConfig.VERSION_NAME}"
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(settings, false)
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        bridge = Bridge(this, server.url, events::onRequest)
        introduce(dark)
        webViewClient = Client()
        webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, chosen: ValueCallback<Array<Uri>>, params: FileChooserParams) =
                events.onChooseFiles(chosen, params)

            // No poster of a play button while a video in a design loads.
            override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        }
    }

    /** What the page knows before its first script: that it's in the app, and where the system's bars are. */
    private fun introduce(dark: Boolean) {
        val can = JSONArray().put("share").put("save").put("paste").put("back")
        if (activity.canDictate) can.put("dictate")
        if (activity.canUpdate) can.put("updates")
        val info = JSONObject().put("version", BuildConfig.VERSION_NAME).put("device", activity.phoneName).put("dark", dark).put("can", can)
        setup?.remove()
        setup = WebViewCompat.addDocumentStartJavaScript(
            this,
            """
            (() => {
              if (window !== top) return;
              window.formaAppInfo = $info;
              const set = () => { ${safeScript()} };
              if (document.documentElement) set();
              else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); set(); } }).observe(document, { childList: true });
            })();
            """.trimIndent(),
            setOf(server.url),
        )
    }

    private fun safeScript(): String {
        val px = resources.displayMetrics.density
        val sides = listOf("top" to safe.top, "right" to safe.right, "bottom" to safe.bottom, "left" to safe.left)
        return sides.joinToString(" ") { (side, size) -> "document.documentElement.style.setProperty('--safe-$side', '${size / px}px');" }
    }

    /** The bars and the camera's cutout, in pixels: the page keeps its controls out from under them. */
    fun setSafe(insets: Insets, dark: Boolean) {
        if (insets == safe) return
        safe = insets
        introduce(dark)
        evaluateJavascript(safeScript(), null)
    }

    /** The phone's own theme changed, or the one picked in the editor is on. */
    fun setDark(dark: Boolean) {
        introduce(dark)
        bridge.send("scheme", JSONObject().put("dark", dark))
    }

    fun open(path: String) {
        failed = false
        loadUrl(server.url + path)
    }

    /** The page that was asked for isn't coming: the web view would wait for it for minutes. */
    fun giveUp() {
        failed = true
        stopLoading()
    }

    /** The page the web view is on, if it's one of the server's. */
    val path: String? get() = url?.takeIf { !failed && origin(it) == server.url }?.let { Uri.parse(it).path }

    /** The Back gesture while it's held: `start`, `move` and `cancel`. The page says whether there's something to close in it. */
    fun hold(phase: String, at: BackEventCompat? = null) {
        val body = JSONObject().put("phase", phase)
        if (at != null) {
            val edge = when (at.swipeEdge) {
                BackEventCompat.EDGE_LEFT -> "left"
                BackEventCompat.EDGE_RIGHT -> "right"
                else -> "none"
            }
            body.put("progress", at.progress.toDouble()).put("edge", edge)
        }
        bridge.send("back", body)
    }

    /** Back: the page's own first (a dialog, a sheet), then to the designs. */
    fun back(then: (Went) -> Unit) {
        evaluateJavascript("!!(window.formaBack && window.formaBack())") { did ->
            val at = path
            when {
                did == "true" -> then(Went.Inside)
                at == null || at == "/" -> then(Went.Nowhere)
                else -> {
                    then(Went.ToDesigns)
                    val list = copyBackForwardList()
                    val before = list.getItemAtIndex(list.currentIndex - 1)?.url
                    if (before != null && Uri.parse(before).path == "/" && origin(before) == server.url) goBack() else open("/")
                }
            }
        }
    }

    private inner class Client : WebViewClient() {
        private fun ours(uri: Uri) = (uri.scheme == "http" || uri.scheme == "https") && origin(uri.toString()) == server.url

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (ours(request.url)) {
                if (request.isForMainFrame && path == "/" && request.url.path.orEmpty().startsWith("/d/")) events.onOpening(request.url.path.orEmpty())
                return false
            }
            if (request.isForMainFrame) events.onLink(request.url)
            // In a frame: a design's preview, which shows what it links to.
            return request.isForMainFrame
        }

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            bridge.forget()
            failed = false
            if (ours(Uri.parse(url))) events.onPage(url)
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
            if (ours(Uri.parse(url)) && !failed) events.onPage(url)
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (failed || !ours(Uri.parse(url))) return
            // The server sends a phone it doesn't know to its code page: the app has that itself.
            if (server.personal && Uri.parse(url).path.orEmpty().startsWith("/pair")) events.onSignedOut() else events.onLoaded()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            // Another page was asked for before this one came.
            if (error.errorCode == ERROR_UNKNOWN && error.description.contains("ERR_ABORTED")) return
            failed = true
            events.onTrouble(if (error.errorCode == ERROR_FAILED_SSL_HANDSHAKE) Trouble.Insecure else Trouble.Unreachable, request.url.path.orEmpty())
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (!request.isForMainFrame || response.statusCode !in 502..504) return
            failed = true
            events.onTrouble(Trouble.NotRunning, request.url.path.orEmpty())
        }

        @SuppressLint("WebViewClientOnReceivedSslError")
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            if (origin(error.url) != server.url) return
            failed = true
            events.onTrouble(Trouble.Insecure, Uri.parse(error.url).path.orEmpty())
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            events.onGone()
            return true
        }
    }
}
