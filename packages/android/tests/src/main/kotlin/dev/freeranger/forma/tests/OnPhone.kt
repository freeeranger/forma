package dev.freeranger.forma.tests

import android.content.Intent
import android.os.Build
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import java.io.File
import java.util.regex.Pattern
import org.junit.Assert.assertTrue

/** Using the phone: what's on the screen, taps and pictures. */
abstract class OnPhone {
    protected val instrumentation = InstrumentationRegistry.getInstrumentation()
    protected val arguments = InstrumentationRegistry.getArguments()
    protected val phone = UiDevice.getInstance(instrumentation)

    /** "System UI isn't responding": a slow emulator, just started. */
    private fun patience() {
        phone.findObject(By.res("android:id/aerr_wait"))?.click()
    }

    protected fun launch() {
        patience()
        val intent = instrumentation.context.packageManager.getLaunchIntentForPackage(APP)!!
        start(intent)
        val until = System.currentTimeMillis() + 60_000
        while (!phone.wait(Until.hasObject(By.pkg(APP)), 3_000)) {
            patience()
            if (System.currentTimeMillis() > until) shot("missing-app")
            assertTrue("the app opens", System.currentTimeMillis() < until)
        }
    }

    protected fun start(intent: Intent) = instrumentation.context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    /** What the tool knows of a web page can be out of date: it looks again. */
    private fun look() {
        if (Build.VERSION.SDK_INT >= 34) instrumentation.uiAutomation.clearCache()
    }

    protected fun see(what: BySelector, wait: Long = 15_000): UiObject2 {
        val until = System.currentTimeMillis() + wait
        while (true) {
            look()
            phone.findObject(what)?.let { return it }
            if (System.currentTimeMillis() > until) break
            Thread.sleep(200)
        }
        shot("missing-${what.toString().filter { it.isLetterOrDigit() }.takeLast(40)}")
        throw AssertionError("$what isn't there")
    }

    /** By its text, or the name it has for a screen reader. */
    protected fun see(text: Pattern, wait: Long = 15_000): UiObject2 {
        val until = System.currentTimeMillis() + wait
        while (true) {
            look()
            phone.findObject(By.text(text))?.let { return it }
            phone.findObject(By.desc(text))?.let { return it }
            if (System.currentTimeMillis() > until) break
            patience()
            Thread.sleep(200)
        }
        shot("missing-${text.pattern().filter { it.isLetterOrDigit() }.take(40)}")
        throw AssertionError("“$text” isn't there, but this is: ${words()}")
    }

    /** What the screen says. */
    private fun words() = phone.findObjects(By.pkg(Pattern.compile(".*"))).mapNotNull {
        try {
            it.text ?: it.contentDescription
        } catch (_: StaleObjectException) {
            null
        }
    }.filter { it.isNotBlank() }.joinToString(" | ")

    protected fun see(text: String, wait: Long = 15_000) = see(Pattern.compile(Pattern.quote(text)), wait)

    protected fun tap(text: Pattern) = tap { see(text) }

    protected fun tap(text: String) = tap { see(text) }

    /** Once it stands still: what slides in is somewhere else by the time it's tapped. The page can draw it again in between. */
    protected fun tap(find: () -> UiObject2) {
        repeat(3) {
            try {
                resting(find()).click()
                return
            } catch (_: StaleObjectException) {
                Thread.sleep(300)
            }
        }
        find().click()
    }

    /** Where a page says something is can be a moment old: it has to say the same three times. */
    private fun resting(it: UiObject2): UiObject2 {
        var at = it.visibleBounds
        var same = 0
        repeat(15) { _ ->
            Thread.sleep(300)
            look()
            val now = it.visibleBounds
            same = if (now == at) same + 1 else 0
            if (same == 3) return it
            at = now
        }
        return it
    }

    /** Answers a question of Android's, which doesn't listen while it slides in. */
    protected fun allow(answer: String) {
        see(answer)
        repeat(5) {
            pause(1_000)
            phone.findObject(By.text(answer))?.click()
            if (phone.wait(Until.gone(By.text(answer)), 2_000)) return
        }
        throw AssertionError("“$answer” doesn't go away")
    }

    /** The nth field on the screen. */
    protected fun field(n: Int): UiObject2 {
        see(By.clazz("android.widget.EditText"))
        return phone.findObjects(By.clazz("android.widget.EditText"))[n]
    }

    protected fun pause(ms: Long) = Thread.sleep(ms)

    protected fun shot(name: String) {
        phone.executeShellCommand("mkdir -p $SHOTS")
        phone.executeShellCommand("screencap -p $SHOTS/$name.png")
        if (!name.startsWith("missing")) return
        // What was there instead, in full.
        val dump = File(instrumentation.context.getExternalFilesDir(null), "screen.xml")
        phone.dumpWindowHierarchy(dump)
        phone.executeShellCommand("cp $dump $SHOTS/$name.xml")
    }

    protected companion object {
        const val APP = "dev.freeranger.forma"
        const val SHOTS = "/sdcard/Pictures/forma"
    }
}
