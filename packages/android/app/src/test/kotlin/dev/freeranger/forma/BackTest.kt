package dev.freeranger.forma

import android.net.Uri
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.activity.BackEventCompat
import androidx.activity.ComponentDialog
import androidx.activity.OnBackPressedDispatcher
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.webkit.JavaScriptExecutionException
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import androidx.webkit.WebViewOutcomeReceiver
import java.time.Duration
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowChoreographer
import org.robolectric.shadows.ShadowDialog

/** Back, and the gesture for it, through the activity itself. The page is stood in for: what it does is e2e/phone.spec.ts's. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(shadows = [NewWebView::class, Listeners::class], qualifiers = "w412dp-h915dp-night-420dpi")
class BackTest {
    @get:Rule
    val compose = createEmptyComposeRule()

    @get:Rule
    val local = LocalServer()

    private lateinit var activity: MainActivity
    private val back: OnBackPressedDispatcher get() = activity.onBackPressedDispatcher
    private val servers get() = (ApplicationProvider.getApplicationContext<FormaApp>()).servers
    private val studio get() = Server(local.url, true, "studio")

    private fun start() {
        activity = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        settle()
    }

    private fun settle(ms: Long = 0) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))
        compose.waitForIdle()
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun event(progress: Float, edge: Int = BackEventCompat.EDGE_LEFT) = BackEventCompat(0f, 900f, progress, edge)

    private fun hold(vararg progress: Float, edge: Int = BackEventCompat.EDGE_LEFT) {
        back.dispatchOnBackStarted(event(0f, edge))
        settle()
        for (p in progress) {
            back.dispatchOnBackProgressed(event(p, edge))
            settle()
        }
    }

    private fun release(ms: Long = 400) {
        back.onBackPressed()
        settle(ms)
    }

    private fun giveUp() {
        back.dispatchOnBackCancelled()
        settle(400)
    }

    // ---------- The page ----------

    private val root get() = activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as ViewGroup
    private val behind get() = root.getChildAt(0) as ImageView
    private val holder get() = root.getChildAt(1) as FrameLayout
    private val screens get() = root.getChildAt(2)
    private val web get() = holder.getChildAt(0) as WebView
    private val told = mutableListOf<JSONObject>()

    private val reply = object : JavaScriptReplyProxy() {
        override fun postMessage(message: String) {
            JSONObject(message).takeIf { it.has("event") }?.let(told::add)
        }

        override fun postMessage(message: ByteArray) = error("The page speaks JSON.")

        override fun executeJavaScript(script: String, then: WebViewOutcomeReceiver<String, JavaScriptExecutionException>?) = error("Not used.")
    }

    private fun say(type: String, vararg body: Pair<String, Any>) {
        tell(type, *body)
        settle()
    }

    private fun tell(type: String, vararg body: Pair<String, Any>) {
        val message = JSONObject(mapOf("id" to 1, "type" to type, *body)).toString()
        Listeners.listener!!.onPostMessage(web, WebMessageCompat(message), Uri.parse(studio.url), true, reply)
    }

    /** In the middle of it: anywhere else a movement is over as soon as it starts. */
    private fun midway(start: () -> Unit, look: () -> Unit) {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(10))
        try {
            start()
            frames()
            look()
        } finally {
            ShadowChoreographer.setPaused(false)
        }
        settle(600)
    }

    private fun frames() = repeat(8) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(10)) }

    /** The page at [path] is up, with nothing open in it. */
    private fun page(path: String, kind: String) {
        val client = shadowOf(web).webViewClient
        if (web.url != studio.url + path) web.loadUrl(studio.url + path)
        shadowOf(web).pushEntryToHistory(studio.url + path)
        client.onPageStarted(web, web.url, null)
        say("theme", "dark" to true, "background" to "#1f1f22")
        say("ready", "page" to kind)
        if (kind == "start") say("back", "inside" to false)
        settle(300)
    }

    private fun tapDesign() {
        shadowOf(web).webViewClient.shouldOverrideUrlLoading(web, object : WebResourceRequest {
            override fun getUrl() = Uri.parse("${studio.url}/d/one")
            override fun isForMainFrame() = true
            override fun isRedirect() = false
            override fun hasGesture() = true
            override fun getMethod() = "GET"
            override fun getRequestHeaders() = emptyMap<String, String>()
        })
        settle(50)
    }

    /** How far the design has gone, of its width. */
    private val along get() = holder.translationX / holder.width

    /** What the page answers to `formaBack()`. */
    private fun answer(did: Boolean) {
        shadowOf(web).lastEvaluatedJavascriptCallback.onReceiveValue("$did")
        settle()
    }

    // ----------

    @Test
    fun atTheStartItIsAndroids() {
        start()
        compose.onNodeWithText("Connect to your server").assertExists()
        assertFalse(back.hasEnabledCallbacks())
    }

    @Test
    fun screens() {
        servers.use(studio)
        start()
        assertFalse("nothing is there yet: Back leaves the app", back.hasEnabledCallbacks())
        page("/", "start")
        assertFalse("the list of designs is where the app begins", back.hasEnabledCallbacks())
        say("back", "inside" to true)
        assertTrue("something is open in it", back.hasEnabledCallbacks())
        say("back", "inside" to false)

        say("servers")
        compose.onNodeWithText("Servers").assertExists()
        assertTrue(back.hasEnabledCallbacks())
        settle(400)
        assertEquals("the page is in its place behind them", 0f, holder.translationX, 0f)
        hold(0.2f, 1f)
        val held = along
        assertTrue("it shows, on its way back from the side: $held", held in -0.25f..-0.15f)
        giveUp()
        hold(0.2f, 1f, edge = BackEventCompat.EDGE_RIGHT)
        assertEquals("the same way with the finger from the right", held, along, 0f)
        giveUp()
        assertEquals(0f, holder.translationX, 0f)
        compose.onNodeWithText("Servers").assertExists()

        compose.onNodeWithText("Add server").performClick()
        settle(400)
        hold(0.2f, 1f)
        release()
        compose.onNodeWithText("Computer name or address").assertDoesNotExist()
        compose.onNodeWithText("Servers").assertExists()

        hold(1f)
        release()
        assertEquals("the page is there again", View.GONE, screens.visibility)
        assertFalse(back.hasEnabledCallbacks())

        // The arrow goes the same way.
        say("servers")
        settle(400)
        compose.onNodeWithContentDescription("Back").performClick()
        settle(600)
        assertEquals(0f, holder.translationX, 0f)
        assertEquals(View.GONE, screens.visibility)

        // Twice in a row.
        say("servers")
        settle(400)
        compose.onNodeWithText("Add server").performClick()
        settle(400)
        midway({
            back.onBackPressed()
            frames()
            back.onBackPressed()
        }) { assertTrue("the page is on its way back: $along", along in -0.25f..-0.001f) }
        assertEquals(0f, holder.translationX, 0f)
        assertEquals(View.GONE, screens.visibility)
    }

    @Test
    fun fromADesignToTheList() {
        servers.use(studio)
        start()
        page("/", "start")
        tapDesign()
        web.loadUrl("${studio.url}/d/one")
        shadowOf(web).webViewClient.onPageStarted(web, web.url, null)
        settle(50)
        assertEquals("the list stays until the design is there", View.VISIBLE, behind.visibility)
        assertTrue(behind.translationZ > holder.translationZ)
        assertEquals(0f, holder.translationX, 0f)
        midway({ tell("ready", "page" to "design") }) { assertTrue("then that slides in: $along", along > 0 && along < 1) }
        assertEquals(0f, holder.translationX, 0f)
        assertEquals(View.GONE, behind.visibility)
        page("/d/one", "design")
        assertTrue("a design is left for the list", back.hasEnabledCallbacks())

        back.dispatchOnBackStarted(event(0f))
        settle()
        assertEquals("start", told.last().getString("phase"))
        say("back", "inside" to false)
        for (p in listOf(0.05f, 0.4f, 1f)) back.dispatchOnBackProgressed(event(p))
        settle()
        assertTrue("it slides a part of the way, and no more: $along", along in 0.2f..0.25f)
        assertEquals("as big as it is", 1f, holder.scaleX, 0f)
        assertEquals(View.VISIBLE, behind.visibility)
        back.dispatchOnBackProgressed(event(1f, BackEventCompat.EDGE_RIGHT))
        settle()
        assertTrue("to the right from either edge: $along", along in 0.2f..0.25f)
        giveUp()
        assertEquals(0f, holder.translationX, 0f)
        assertEquals(View.GONE, behind.visibility)

        hold()
        say("back", "inside" to false)
        back.dispatchOnBackProgressed(event(0.8f))
        back.onBackPressed()
        settle(50)
        answer(false)
        settle(400)
        assertEquals("the design is gone, the list isn't there yet", 1f, along, 0f)
        assertEquals(View.VISIBLE, behind.visibility)
        assertFalse("Back again leaves the app", back.hasEnabledCallbacks())
        page("/", "start")
        settle(300)
        assertEquals(1f, holder.alpha, 0f)
        assertEquals(0f, holder.translationX, 0f)
        assertEquals(View.GONE, behind.visibility)
        assertFalse(back.hasEnabledCallbacks())
    }

    @Test
    fun aQuestion() {
        servers.use(studio)
        start()
        page("/", "start")
        say("servers")
        compose.onNodeWithContentDescription("Remove studio").performClick()
        settle(100)
        val asked = compose.onNodeWithText("Its designs stay on the server.")
        asked.assertExists()
        val question = (ShadowDialog.getLatestDialog() as ComponentDialog).onBackPressedDispatcher
        question.dispatchOnBackStarted(event(0f))
        question.dispatchOnBackProgressed(event(1f))
        settle()
        question.dispatchOnBackCancelled()
        settle(400)
        asked.assertExists()
        question.dispatchOnBackStarted(event(0f))
        question.dispatchOnBackProgressed(event(1f))
        settle()
        question.onBackPressed()
        settle(400)
        asked.assertDoesNotExist()
        compose.onNodeWithText("Servers").assertExists()
    }

    @Test
    fun inThePage() {
        servers.use(studio)
        start()
        page("/d/one", "design")
        hold()
        say("back", "inside" to true)
        back.dispatchOnBackProgressed(event(0.5f))
        settle()
        assertEquals("move", told.last().getString("phase"))
        assertEquals(0.5, told.last().getDouble("progress"), 0.001)
        assertEquals("the page itself stays", 0f, holder.translationX, 0f)
        giveUp()
        assertEquals("cancel", told.last().getString("phase"))
        release()
        answer(true)
        assertEquals(0f, holder.translationX, 0f)
    }
}

/** A web view as new as the app needs. */
@Implements(WebViewFeature::class)
class NewWebView {
    companion object {
        @JvmStatic
        @Implementation
        fun isFeatureSupported(feature: String) = feature != WebViewFeature.ALGORITHMIC_DARKENING
    }
}

@Implements(WebViewCompat::class)
class Listeners {
    companion object {
        var listener: WebViewCompat.WebMessageListener? = null

        @JvmStatic
        @Implementation
        fun addWebMessageListener(web: WebView, name: String, origins: Set<String>, listener: WebViewCompat.WebMessageListener) {
            this.listener = listener
        }

        @JvmStatic
        @Implementation
        fun addDocumentStartJavaScript(web: WebView, script: String, origins: Set<String>) = ScriptHandler {}
    }
}
