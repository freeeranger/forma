package dev.freeranger.forma.tests

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import java.util.regex.Pattern
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** The app gets the newer one that's published (scripts/update.mjs): the first time it asks, later it's by itself. */
@RunWith(AndroidJUnit4::class)
class UpdateTest : OnPhone() {
    private val version get() = arguments.getString("version")!!

    private fun installed() = instrumentation.context.packageManager.getPackageInfo(APP, 0).versionName

    @Test
    fun asks() {
        phone.executeShellCommand("cmd uimode night yes")
        // Android's own pages from an earlier try would come back instead of the question.
        for (app in listOf(APP, "com.android.settings", "com.google.android.packageinstaller")) phone.executeShellCommand("am force-stop $app")
        phone.executeShellCommand("pm grant $APP android.permission.POST_NOTIFICATIONS")
        launch()
        see("Update available", 60_000)
        see(version)
        shot("u1-available")
        tap("Update")
        // Android has to allow the app to install anything, once: it says so, and leads to the switch.
        see("Let Forma install updates")
        shot("u2-allow")
        tap("Continue")
        see(Pattern.compile("Allow from this source.*")).click()
        shot("u2-source")
        phone.pressBack()
        // Back in the app, it goes on by itself. Some phones ask once more.
        val confirm = By.text(Pattern.compile("(?i)update")).pkg(Pattern.compile(".*packageinstaller"))
        val until = System.currentTimeMillis() + 90_000
        while (installed() != version && System.currentTimeMillis() < until) {
            runCatching { phone.findObject(confirm)?.click() }
            Thread.sleep(500)
        }
        pause(1_500)
        shot("u3-installed")
        arrives(30_000)
        // The app is closed, and a notification leads back into it.
        phone.openNotification()
        val back = see("Forma is updated")
        shot("u4-notification")
        back.click()
        see("Version $version", 30_000)
        shot("u5-updated")
    }

    @Test
    fun byItself() {
        phone.executeShellCommand("am force-stop $APP")
        launch()
        see("Update available", 60_000)
        see(version)
        shot("u6-ready")
        phone.pressHome()
        // A minute or so after leaving; Android decides when exactly.
        arrives(10 * 60_000)
        launch()
        see("Version $version", 30_000)
        shot("u7-updated-by-itself")
    }

    private fun arrives(wait: Long) {
        val until = System.currentTimeMillis() + wait
        while (installed() != version && System.currentTimeMillis() < until) Thread.sleep(2_000)
        if (installed() != version) shot("missing-update")
        assertEquals(version, installed())
        pause(3_000)
        assertTrue(phone.pressHome())
    }
}
