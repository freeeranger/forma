package dev.freeranger.forma.tests

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.Build
import android.provider.MediaStore
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import java.net.URL
import java.util.regex.Pattern
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.FixMethodOrder
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestWatcher
import org.junit.runner.Description
import org.junit.runner.RunWith
import org.junit.runners.MethodSorters

/**
 * The app against a real server (scripts/e2e.mjs starts it, with the fake Claude Code), one step after the other:
 * connecting, a design, a reply that comes while you're somewhere else, a shared picture, no connection.
 */
@RunWith(AndroidJUnit4::class)
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class AppTest : OnPhone() {
    /** Each step starts where the last one ended: after one that failed the others say nothing. */
    @get:Rule
    val steps = object : TestWatcher() {
        override fun failed(e: Throwable, step: Description) {
            lost = true
        }
    }

    @Before
    fun before() = assumeTrue(!lost)

    private val address get() = arguments.getString("address")!!

    /** Has the computer the server runs on do something: "code" (a new one), "stop", "start". */
    private fun ask(what: String) = URL("http://${arguments.getString("helper")}/$what").readText()

    @Test
    fun a_firstStart() {
        phone.executeShellCommand("pm clear $APP")
        phone.executeShellCommand("cmd uimode night yes")
        launch()
        see("Connect to your server")
        see("Scan code")
        shot("01-welcome-dark")
        phone.executeShellCommand("cmd uimode night no")
        pause(800)
        see("Connect to your server")
        shot("02-welcome-light")
        phone.executeShellCommand("cmd uimode night yes")
        pause(800)
    }

    @Test
    fun b_connectByAddress() {
        field(0).text = address
        shot("03-address")
        tap("Connect")
        // The server isn't on Tailscale here, so it can't know the phone: it wants a code. That goes in by itself.
        see("Enter the code")
        field(0).text = "ABCD-2345"
        see(Pattern.compile("That code doesn't work.*"))
        shot("04-wrong-code")
        field(0).text = ask("code").lowercase()
        see("Designs", 40_000)
        pause(1_500)
        shot("05-designs")
    }

    @Test
    fun c_servers() {
        tap(Pattern.compile("Connected to .*Switch server"))
        see("Servers")
        see("Connected")
        shot("06-servers")
        phone.pressBack()
        see("Designs")
    }

    @Test
    fun d_scan() {
        tap(Pattern.compile("Connected to .*Switch server"))
        tap("Add server")
        shot("07-add")
        tap("Scan code")
        allow("While using the app")
        see(Pattern.compile("Point it at the code.*|The camera can't be used.*"))
        pause(2_500)
        shot("07-scan")
        phone.pressBack()
        see("Add server")
        // The keyboard goes first.
        phone.pressBack()
        if (!phone.wait(Until.hasObject(By.text("Servers")), 2_000)) phone.pressBack()
        see("Servers")
        phone.pressBack()
        see("Designs")
    }

    @Test
    fun e_newDesign() {
        // There at once, without a question.
        tap("New design")
        see(Pattern.compile("Ask .*|Describe .*"), 30_000)
        pause(1_500)
        shot("08-design")
    }

    @Test
    fun f_replyWhileAway() {
        tap(Pattern.compile("Ask .*|Describe .*"))
        tap("Use Claude Code")
        tap { field(0) }
        pause(1_200)
        shot("10-chat-keyboard")
        field(0).text = "Make a frame SLOWLY"
        tap("Send")
        // Android asks whether the app may notify.
        allow("Allow")
        pause(800)
        shot("11-chat-working")
        phone.pressHome()
        phone.openNotification()
        see(Pattern.compile("The AI is working on Untitled"), 20_000)
        shot("12-notification-working")
        val done = see(Pattern.compile("(?s).*Made a \\**frame.*"), 60_000)
        shot("13-notification-done")
        done.click()
        seeInChat(Pattern.compile("Made a .*|.*frame.* for you.*"))
        pause(800)
        shot("14-chat-answered")
        assertNotNull("the app is in front", phone.wait(Until.hasObject(By.pkg(APP)), 5_000))
    }

    @Test
    fun g_backButton() {
        phone.pressBack()
        see(Pattern.compile("Ask .*|Describe .*"))
        pause(600)
        shot("15-design-with-frame")
        phone.setOrientationLeft()
        pause(2_500)
        shot("16-landscape")
        phone.setOrientationNatural()
        pause(1_500)
        phone.pressBack()
        see("Designs")
        see("Untitled")
        pause(1_500)
        shot("17-designs-one")
    }

    @Test
    fun h_sharedPicture() {
        see("Untitled").click()
        see(Pattern.compile("Ask .*|Describe .*"), 30_000)
        phone.pressHome()
        share()
        see(Pattern.compile("(Remove|Open) .*|.*sketch.*"), 30_000)
        pause(1_000)
        shot("18-shared-picture")
        phone.pressBack()
        phone.pressBack()
        see("Designs")
    }

    @Test
    fun i_noConnection() {
        ask("stop")
        phone.executeShellCommand("am force-stop $APP")
        launch()
        see(Pattern.compile(".* isn't answering"), 40_000)
        shot("19-unreachable")
        ask("start")
        // By itself, once the server is back.
        see("Designs", 60_000)
    }

    @Test
    fun i_offline() {
        // (It's reached over the cable here, which stays.)
        ask("stop")
        phone.executeShellCommand("svc wifi disable")
        phone.executeShellCommand("svc data disable")
        try {
            phone.executeShellCommand("am force-stop $APP")
            pause(3_000)
            launch()
            see("You're offline", 15_000)
            pause(600)
            shot("19-offline")
        } finally {
            phone.executeShellCommand("svc wifi enable")
            phone.executeShellCommand("svc data enable")
            ask("start")
        }
        see("Designs", 60_000)
    }

    @Test
    fun j_pickedTheme() {
        theme("Light")
        tap(Pattern.compile("Connected to .*Switch server"))
        see("Servers")
        pause(600)
        shot("22-servers-light")
        assertTrue("the app's own screens are light too", bright())
        phone.pressBack()
        theme("System")
        see("Designs")
        assertTrue("and follow the phone again", !bright())
    }

    @Test
    fun k_removeServer() {
        tap(Pattern.compile("Connected to .*Switch server"))
        tap(Pattern.compile("Remove .*"))
        see(Pattern.compile("Remove “.*”\\?"))
        shot("23-remove")
        tap("Remove")
        see("Connect to your server")
    }

    @Test
    fun l_openedLink() {
        val link = java.net.URLEncoder.encode("http://$address/pair/${ask("code").replace("-", "")}", "UTF-8")
        start(Intent(Intent.ACTION_VIEW, android.net.Uri.parse("forma://pair?link=$link")).setPackage(APP))
        see("Connect to this server?")
        shot("24-link")
        tap("Connect")
        // They can be there without Android knowing. It does once the app was away.
        if (runCatching { see("Untitled", 20_000) }.isFailure) {
            phone.pressHome()
            launch()
        }
        see("Designs", 40_000)
        see("Untitled")
    }

    @Test
    fun m_scannedCode() {
        assumeTrue(arguments.getString("camera") != null)
        ask("show")
        tap(Pattern.compile("Connected to .*Switch server"))
        tap("Add server")
        tap("Scan code")
        // It's this server again: the app opens it, and the camera goes away.
        if (!phone.wait(Until.gone(By.text("Type the name instead")), 30_000)) shot("missing-scan")
        assertTrue("the code was read", phone.wait(Until.gone(By.text("Type the name instead")), 1_000))
        see("Designs", 60_000)
        pause(1_000)
        shot("25-scanned")
    }

    @Test
    fun n_spokenMessage() {
        see("Untitled").click()
        see(Pattern.compile("Ask .*|Describe .*"), 30_000)
        speak()
        seeInChat(said)
        pause(800)
        shot("26-spoken")
        phone.pressBack()
        // It isn't sent yet, so it's on the bar.
        see("Pages and layers")
        see(said)
    }

    @Test
    fun o_picturePassedOn() {
        assumeTrue(arguments.getString("chromium") != null)
        see(Pattern.compile("Untitled.*")).click()
        pause(600)
        shot("27-menu")
        tap(Pattern.compile("Share as image…?"))
        val sheet = By.pkg("com.android.intentresolver")
        if (!phone.wait(Until.hasObject(sheet), 60_000)) shot("missing-share-sheet")
        assertTrue("the share sheet opens", phone.hasObject(sheet))
        pause(1_500)
        shot("28-share-sheet")
        phone.pressBack()
        see("Pages and layers")
    }

    /** A tablet has the whole editor, which exports to files. */
    @Test
    fun p_tablet() {
        assumeTrue(arguments.getString("chromium") != null && Build.HARDWARE == "ranchu")
        val before = downloads()
        val size = phone.executeShellCommand("wm size").substringAfterLast(' ').trim()
        val density = phone.executeShellCommand("wm density").substringAfterLast(' ').trim()
        try {
            phone.executeShellCommand("wm size 1600x2560")
            phone.executeShellCommand("wm density 320")
            tap(Pattern.compile("Claude Code frame"))
            // Closed at first, on a screen this narrow.
            tap("Show right panel")
            val export = see(Pattern.compile("Export Claude Code frame"), 30_000)
            pause(1_000)
            shot("29-tablet")
            export.click()
            // The file itself, not the message about it: that's gone again before Android has told of it.
            val until = System.currentTimeMillis() + 60_000
            while ((downloads() - before).none { it.startsWith("Claude Code frame") }) {
                if (System.currentTimeMillis() > until) shot("missing-export")
                assertTrue("it's in Downloads", System.currentTimeMillis() < until)
                Thread.sleep(300)
            }
            pause(700)
            shot("30-exported")
        } finally {
            phone.executeShellCommand("wm size $size")
            phone.executeShellCommand("wm density $density")
        }
    }

    // ----------

    /**
     * Now and then the emulator's old web view doesn't tell Android what's in the chat, though it's on the screen: it's
     * opened again, and the keyboard that comes with it put away, as it leaves the messages no room.
     */
    private fun seeInChat(text: Pattern) {
        for (i in 1..3) {
            if (phone.wait(Until.hasObject(By.text(text)), 10_000)) return
            shot("chat-reopened-$i")
            phone.pressBack()
            see("Pages and layers")
            tap(Pattern.compile("Ask for a change|${said.pattern()}"))
            pause(1_500)
            phone.pressBack()
            pause(600)
        }
        see(text)
    }

    private val said = Pattern.compile(Pattern.quote(Listener.SAID))

    private fun speak() {
        tap("Speak")
        // Listener stands in for what listens on a phone; Android may ask which one, or whether it's that one again.
        val once = By.text(Pattern.compile("(?i)just once"))
        phone.wait(Until.hasObject(once), 5_000)
        for (i in 1..5) {
            if (!phone.hasObject(once)) break
            phone.findObject(By.text("Forma tests"))?.click()
            pause(700)
            phone.findObject(once)?.takeIf { it.isEnabled }?.click()
            pause(1_500)
        }
    }

    private fun downloads() = phone.executeShellCommand("ls /sdcard/Download").lines().toSet()

    /** A drawing, shared from another app (this one). */
    private fun share() {
        val picture = Bitmap.createBitmap(600, 400, Bitmap.Config.ARGB_8888)
        Canvas(picture).apply {
            drawColor(Color.WHITE)
            drawRect(80f, 80f, 520f, 320f, Paint().apply { color = Color.rgb(51, 145, 245) })
        }
        val resolver = instrumentation.context.contentResolver
        val values = android.content.ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "sketch.png")
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
        }
        val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)!!
        resolver.openOutputStream(uri)!!.use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }
        start(
            Intent(Intent.ACTION_SEND)
                .setType("image/png")
                .setPackage(APP)
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                .apply { clipData = android.content.ClipData.newUri(resolver, "sketch.png", uri) },
        )
    }

    /** From the designs and back to them. */
    private fun theme(name: String) {
        tap("Settings")
        // As in the chat: a page that slid in can be there without Android knowing what's on it.
        repeat(3) {
            if (runCatching { see(APPEARANCE, 8_000) }.isFailure) {
                phone.pressBack()
                tap("Settings")
            }
        }
        tap(APPEARANCE)
        repeat(3) {
            if (runCatching { see(name, 8_000) }.isFailure) {
                phone.pressBack()
                tap(APPEARANCE)
            }
        }
        tap(name)
        pause(1_200)
        shot("20-theme-${name.lowercase()}")
        // To the list of pages, then out of it.
        phone.pressBack()
        see(APPEARANCE)
        pause(600)
        phone.pressBack()
    }

    private fun bright(): Boolean {
        val screen = instrumentation.uiAutomation.takeScreenshot()
        val spot = screen.getPixel(screen.width / 2, screen.height * 2 / 3)
        return Color.red(spot) + Color.green(spot) + Color.blue(spot) > 600
    }

    private companion object {
        var lost = false
        val APPEARANCE: Pattern = Pattern.compile("Appearance.*")
    }
}
