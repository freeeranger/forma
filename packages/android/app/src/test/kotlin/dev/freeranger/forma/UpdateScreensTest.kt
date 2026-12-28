package dev.freeranger.forma

import android.app.Activity
import android.os.Looper
import android.provider.Settings
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.freeranger.forma.updates.Problem
import dev.freeranger.forma.updates.Status
import dev.freeranger.forma.updates.Updates
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** What the app's own screens say about its updates, and the way to the settings Android has you change once. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(shadows = [NewWebView::class, Listeners::class], qualifiers = "w360dp-h780dp-night-420dpi")
class UpdateScreensTest {
    @get:Rule
    val compose = createEmptyComposeRule()

    private lateinit var activity: MainActivity
    private val ready = Status.Ready("1.7.0", "https://example.com")

    @Before fun start() {
        Updates.start(RuntimeEnvironment.getApplication())
        activity = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        settle()
    }

    @After fun forget() = Updates.forgetForTest()

    private fun settle() {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(300))
        compose.waitForIdle()
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun shows(status: Status, vararg texts: String) {
        // Nothing here goes around: that would never be idle.
        Updates.showForTest(status)
        settle()
        for (text in texts) compose.onNodeWithText(text, substring = true).assertExists()
    }

    @Test fun inWords() {
        shows(Status.Current, "Version ${BuildConfig.VERSION_NAME}")
        shows(ready, "Update available", "1.7.0")
        shows(Status.Downloading("1.7.0", "", 42), "Downloading… 42%", "1.7.0")
        shows(ready.copy(problem = Problem.Download), "Couldn't update", "Check your connection", "Try again")
    }

    @Test fun theFirstOneNeedsASwitch() {
        shadowOf(activity.packageManager).setCanRequestPackageInstalls(false)
        shows(ready)
        compose.onNodeWithText("Update").performClick()
        settle()
        compose.onNodeWithText("Let Forma install updates").assertExists()
        assertNull(shadowOf(activity).nextStartedActivity)
        assertEquals(ready, Updates.status.value)

        compose.onNodeWithText("Continue").performClick()
        settle()
        val page = shadowOf(activity).nextStartedActivityForResult
        assertEquals(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, page.intent.action)
        assertEquals("package:${activity.packageName}", page.intent.dataString)

        // Back with the switch still off: nothing happens. With it on, the update goes on.
        shadowOf(activity).receiveResult(page.intent, Activity.RESULT_CANCELED, null)
        assertEquals(ready, Updates.status.value)
        compose.onNodeWithText("Update").performClick()
        settle()
        compose.onNodeWithText("Continue").performClick()
        settle()
        shadowOf(activity.packageManager).setCanRequestPackageInstalls(true)
        shadowOf(activity).receiveResult(shadowOf(activity).nextStartedActivityForResult.intent, Activity.RESULT_OK, null)
        val end = System.nanoTime() + 10_000_000_000
        while (Updates.status.value == ready && System.nanoTime() < end) Thread.sleep(10)
        assertTrue("${Updates.status.value}", Updates.status.value != ready)
    }
}
