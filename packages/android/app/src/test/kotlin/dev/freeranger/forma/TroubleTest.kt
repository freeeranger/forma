package dev.freeranger.forma

import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Looper
import android.provider.Settings
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.core.view.isVisible
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowNetworkCapabilities

/** What's said when the server can't be reached: what's off, how to turn that on, and that it goes on by itself then. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(shadows = [NewWebView::class, Listeners::class], qualifiers = "w360dp-h780dp-night-420dpi")
class TroubleTest {
    @get:Rule
    val compose = createEmptyComposeRule()

    @get:Rule
    val desk = LocalServer()

    private val app get() = RuntimeEnvironment.getApplication() as FormaApp
    private val connectivity get() = app.getSystemService(ConnectivityManager::class.java)
    private lateinit var activity: MainActivity

    private fun settle(ms: Long = 0) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))
        compose.waitForIdle()
        shadowOf(Looper.getMainLooper()).idle()
    }

    /** The answers come from other threads, and the app's own waiting is Robolectric's clock. */
    private fun until(what: String, ms: Long = 20_000, there: () -> Boolean) {
        val end = System.nanoTime() + ms * 1_000_000
        while (!there()) {
            assertTrue(what, System.nanoTime() < end)
            settle(50)
            Thread.sleep(20)
        }
    }

    private fun says(text: String) = until("it says “$text”") { compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty() }

    private fun network(tailscale: Boolean) {
        val now = ShadowNetworkCapabilities.newInstance()
        shadowOf(now).addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
        if (tailscale) shadowOf(now).addTransportType(NetworkCapabilities.TRANSPORT_VPN)
        shadowOf(connectivity).setNetworkCapabilities(connectivity.activeNetwork, now)
        for (callback in shadowOf(connectivity).networkCallbacks.toList()) callback.onCapabilitiesChanged(connectivity.activeNetwork!!, now)
        settle()
    }

    private fun lost() {
        for (callback in shadowOf(connectivity).networkCallbacks.toList()) callback.onLost(connectivity.activeNetwork!!)
        settle()
    }

    private fun start(server: Server) {
        app.servers.use(server)
        network(tailscale = false)
        activity = Robolectric.buildActivity(MainActivity::class.java).setup().get()
    }

    private fun tailscale(vararg parts: String) {
        val packages = shadowOf(app.packageManager)
        val main = ComponentName("com.tailscale.ipn", "com.tailscale.ipn.MainActivity")
        packages.addActivityIfNotPresent(main)
        packages.addIntentFilterForActivity(main, IntentFilter(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_LAUNCHER) })
        val connects = IntentFilter("com.tailscale.ipn.CONNECT_VPN")
        if ("activity" in parts) {
            val activity = ComponentName("com.tailscale.ipn", "com.tailscale.ipn.AutomationActivity")
            packages.addActivityIfNotPresent(activity)
            packages.addIntentFilterForActivity(activity, connects)
        }
        if ("receiver" in parts) {
            val receiver = ComponentName("com.tailscale.ipn", "com.tailscale.ipn.IPNReceiver")
            packages.addReceiverIfNotPresent(receiver)
            packages.addIntentFilterForReceiver(receiver, connects)
        }
    }

    /** Of the app: the page, and over it its own screens. */
    private val root get() = activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as ViewGroup
    private val web get() = (root.getChildAt(1) as FrameLayout).getChildAt(0) as WebView
    private val screens get() = root.getChildAt(2)

    private val studio = Server("http://100.100.100.99:7777", true, "studio")

    // ----------

    @Test fun tailscaleIsOff() {
        tailscale("activity")
        start(studio)
        says("Tailscale is off")
        compose.onNodeWithText("Turn on Tailscale").performClick()
        settle()
        val asked = shadowOf(app).nextStartedActivity ?: shadowOf(activity).nextStartedActivity
        assertEquals("com.tailscale.ipn.CONNECT_VPN", asked.action)
        assertEquals("com.tailscale.ipn.AutomationActivity", asked.component!!.className)
        compose.onNodeWithText("Turning on…").assertIsDisplayed()

        // It wants something first.
        settle(10_500)
        says("It didn't turn on by itself")
        compose.onNodeWithText("Open Tailscale").performClick()
        settle()
        assertEquals("com.tailscale.ipn.MainActivity", shadowOf(activity).nextStartedActivity.component!!.className)
    }

    @Test fun anOlderTailscale() {
        tailscale("receiver")
        start(studio)
        says("Tailscale is off")
        compose.onNodeWithText("Turn on Tailscale").performClick()
        settle()
        assertEquals("com.tailscale.ipn.CONNECT_VPN", shadowOf(app).broadcastIntents.last().action)
    }

    @Test fun noTailscale() {
        start(studio)
        says("This phone needs Tailscale")
        compose.onNodeWithText("Get Tailscale").performClick()
        settle()
        assertEquals("play.google.com", shadowOf(activity).nextStartedActivity.data!!.host)
    }

    @Test fun offline() {
        desk.off()
        start(Server(desk.url, true, "desk"))
        lost()
        says("You're offline")
        compose.onNodeWithText("Internet settings").performClick()
        settle()
        assertEquals(Settings.Panel.ACTION_INTERNET_CONNECTIVITY, shadowOf(activity).nextStartedActivity.action)
    }

    @Test fun formaIsntRunning() {
        desk.running = false
        start(Server(desk.url, true, "desk"))
        says("Forma isn't running on desk")
        desk.running = true
        compose.mainClock.advanceTimeBy(5_500)
        until("it's tried again by itself") { compose.onAllNodesWithText("Try again").fetchSemanticsNodes().isEmpty() && screens.isVisible }
        assertEquals("${desk.url}/", shadowOf(web).lastLoadedUrl)
    }

    @Test fun nothingAnswers() {
        desk.off()
        start(Server(desk.url, true, "desk"))
        says("desk isn't answering")
        compose.onNodeWithText("Try again").assertIsDisplayed()
        compose.onNodeWithText("Servers").performClick()
        settle(400)
        compose.onNodeWithText("Add server").assertIsDisplayed()
    }
}
