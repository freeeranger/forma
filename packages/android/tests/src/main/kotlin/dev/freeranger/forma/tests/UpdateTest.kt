package dev.freeranger.forma.tests

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import java.util.regex.Pattern
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** The published app gets the newer one that's published (scripts/update.mjs): the first time it asks, later it's by itself. */
@RunWith(AndroidJUnit4::class)
class UpdateTest : OnPhone() {
    private val version get() = arguments.getString("version")!!

    private fun installed() = instrumentation.context.packageManager.getPackageInfo(APP, 0).versionName

    @Test
    fun asks() {
        phone.executeShellCommand("cmd uimode night yes")
        // Android's own pages from an earlier try would come back instead of the question.
        for (app in listOf(APP, "com.android.settings", "com.google.android.packageinstaller")) phone.executeShellCommand("am force-stop $app")
        launch()
        see("Version $version is out", 60_000)
        shot("u1-available")
        tap("Update")
        // "Your phone isn't allowed to install apps from this source": once, for each app that does.
        val settings = phone.wait(Until.findObject(By.text(Pattern.compile("(?i)settings"))), 90_000)
        shot("u2-source")
        val confirm = By.text(Pattern.compile("(?i)update")).pkg(Pattern.compile(".*packageinstaller"))
        if (settings != null) {
            settings.click()
            see(Pattern.compile("Allow from this source.*")).click()
            // Newer phones go on by themselves; others once you're back.
            if (!phone.wait(Until.hasObject(confirm), 8_000)) phone.pressBack()
        }
        pause(1_000)
        shot("u3-confirm")
        see(confirm, 30_000).click()
        arrives(120_000)
        launch()
        see("Version $version", 30_000)
        shot("u4-updated")
    }

    @Test
    fun byItself() {
        phone.executeShellCommand("am force-stop $APP")
        launch()
        see("Version $version is out", 60_000)
        shot("u5-ready")
        phone.pressHome()
        // A minute or so after leaving; Android decides when exactly.
        arrives(10 * 60_000)
        launch()
        see("Version $version", 30_000)
        shot("u6-updated-by-itself")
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
