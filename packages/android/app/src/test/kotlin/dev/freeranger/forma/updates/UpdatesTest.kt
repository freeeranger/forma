package dev.freeranger.forma.updates

import android.app.Activity
import android.app.Application
import android.app.NotificationManager
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageInstaller
import com.sun.net.httpserver.HttpServer
import java.io.File
import java.io.IOException
import java.net.InetSocketAddress
import java.security.MessageDigest
import java.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

/** Against a server that answers as GitHub's releases do, and Android's installer as Robolectric plays it. */
@RunWith(RobolectricTestRunner::class)
class UpdatesTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val apk = ByteArray(300_000) { (it * 31).toByte() }
    private val right = Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-512").digest(apk))
    private val installed = app.packageManager.getPackageInfo(app.packageName, 0).longVersionCode
    private var code = installed + 1
    private var sha512 = right
    private var hasApk = true
    private val asked = java.util.concurrent.CopyOnWriteArrayList<String>()
    private lateinit var server: HttpServer
    private lateinit var url: String

    /** What a release's forma-update.json says: the desktop app's installers are in it too. */
    private fun release(version: String, tag: String, code: Long): ByteArray {
        val at = "http://127.0.0.1:${server.address.port}"
        val installer = """{"name":"Forma-$version-linux-amd64.deb","url":"$at/download/$tag/Forma-$version-linux-amd64.deb","size":1,"sha512":"AA=="}"""
        val app = """{"name":"Forma-android.apk","url":"$at/download/$tag/Forma-android.apk","size":${apk.size},"sha512":"$sha512","versionCode":$code}"""
        return """{"version":"$version","page":"$at/tag/$tag","files":[$installer${if (hasApk) ",$app" else ""}]}""".toByteArray()
    }

    private fun ready(version: String = "1.7.0", tag: String = "v1.7.0", later: Boolean = false, problem: Problem? = null) =
        Status.Ready(version, "${Updates.releases}/tag/$tag", later, problem)

    private val installing get() = Status.Installing("1.7.0", "${Updates.releases}/tag/v1.7.0")

    @Before fun serve() {
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { exchange ->
            val path = exchange.requestURI.path
            asked += path
            val body = when (path) {
                "/latest/download/forma-update.json" -> release("1.7.0", "v1.7.0", code)
                "/download/canary/forma-update.json" -> release("1.8.0-canary.2", "canary", installed + 2)
                // Sent on to where the files are.
                "/download/v1.7.0/Forma-android.apk" -> null.also { exchange.responseHeaders.add("Location", "/stored") }
                "/stored" -> apk
                else -> ByteArray(0).also { exchange.sendResponseHeaders(404, -1) }
            }
            if (body == null) exchange.sendResponseHeaders(302, -1)
            else if (body.isNotEmpty()) {
                exchange.sendResponseHeaders(200, body.size.toLong())
                exchange.responseBody.write(body)
            }
            exchange.close()
        }
        server.start()
        silently(false)
        Updates.releases = "http://127.0.0.1:${server.address.port}"
        url = "${Updates.releases}/latest/download/forma-update.json"
        Updates.start(app)
        Updates.hold.value = false
        Updates.setMode(Mode.Off)
        Updates.setChannel(Channel.Stable)
        Updates.forgetForTest()
    }

    @After fun stop() = server.stop(0)

    private fun until(what: String, is_: () -> Boolean) {
        val end = System.nanoTime() + 10_000_000_000
        while (!is_()) {
            check(System.nanoTime() < end) { "Never: $what, but ${Updates.status.value}" }
            shadowOf(app.mainLooper).idle()
            Thread.sleep(10)
        }
    }

    private val handedOver get() = Installer.current != 0

    private fun silently(yes: Boolean) {
        shadowOf(app.packageManager).setInstallSourceInfo(app.packageName, null, if (yes) app.packageName else "a.browser")
        shadowOf(app.packageManager).setCanRequestPackageInstalls(yes)
    }

    private fun setModeQuietly(mode: Mode) = Updates.setMode(mode).also { until("a look") { Updates.status.value is Status.Ready } }

    @Test fun downloadsWhatWasPublished() {
        val to = File(app.cacheDir, "a.apk")
        val percents = ArrayList<Int>()
        Source.download(Source.newest(url)!!, to) { percents += it }
        assertArrayEquals(apk, to.readBytes())
        assertEquals(100, percents.last())
    }

    @Test fun keepsNothingElse() {
        sha512 = "AA$right".take(88)
        val to = File(app.cacheDir, "a.apk")
        assertThrows(IOException::class.java) { Source.download(Source.newest(url)!!, to) {} }
        assertFalse(to.exists())
        assertThrows(IOException::class.java) { Source.newest(url.replace("latest", "none")) }
    }

    @Test fun findsAndInstallsWhenTold() {
        Updates.check()
        until("found") { Updates.status.value == ready() }
        Updates.update()
        until("installing") { Updates.status.value == installing && handedOver }
        assertTrue("/stored" in asked)
    }

    @Test fun eachChannelHasItsOwn() {
        Updates.setMode(Mode.Ask)
        until("the stable one") { Updates.status.value == ready() }
        Updates.setChannel(Channel.Canary)
        until("the canary one") { Updates.status.value == ready("1.8.0-canary.2", "canary") }
        Updates.setChannel(Channel.Stable)
        until("the stable one") { Updates.status.value == ready() }
    }

    @Test fun staysOnTheChannelPicked() {
        Updates.setChannel(Channel.Canary)
        Updates.start(app)
        assertEquals(Channel.Canary, Updates.channel.value)
        assertTrue(asked.isEmpty())
    }

    /** Before 0.5.0 it was called Nightly. */
    @Test fun whoFollowedNightlyFollowsCanary() {
        app.getSharedPreferences("updates", Context.MODE_PRIVATE).edit().putString("channel", "Nightly").commit()
        Updates.start(app)
        assertEquals(Channel.Canary, Updates.channel.value)
    }

    @Test fun refusesAnythingTamperedWith() {
        sha512 = "ab".repeat(44)
        Updates.update()
        until("refused") { Updates.status.value == ready(problem = Problem.Download) }
        assertFalse(handedOver)
        // It stays on offer, and works once what's there is right.
        sha512 = right
        Updates.update()
        until("installing") { handedOver }
    }

    @Test fun aLookThatFailsKeepsWhatWasFound() {
        Updates.check()
        until("found") { Updates.status.value == ready() }
        val there = Updates.releases
        Updates.releases = "http://127.0.0.1:1"
        val seen = java.util.concurrent.CopyOnWriteArrayList<Status>()
        val watching = CoroutineScope(Dispatchers.Unconfined).launch { Updates.status.collect(seen::add) }
        Updates.update()
        until("given up") { Updates.status.value == ready(problem = Problem.Download).copy(page = "$there/tag/v1.7.0") }
        // At once, and never as if there were nothing.
        assertEquals(0, (seen[1] as Status.Downloading).percent)
        assertTrue(seen.all { it is Status.Newer })
        watching.cancel()
    }

    @Test fun toldTwiceOrDuringALookItInstallsOnce() {
        Updates.check()
        Updates.update()
        Updates.update()
        until("installing") { handedOver }
        assertEquals(1, asked.count { it == "/stored" })
    }

    @Test fun nothingNewerIsUpToDate() {
        code = installed
        Updates.check()
        until("up to date") { Updates.status.value == Status.Current }
    }

    @Test fun aReleaseWithoutTheAppIsNoUpdate() {
        hasApk = false
        Updates.check()
        until("up to date") { Updates.status.value == Status.Current }
    }

    @Test fun looksDailyAfterMovingFromTheOldUpdater() {
        val jobs = app.getSystemService(JobScheduler::class.java)
        Updates.setMode(Mode.Auto)
        val daily = jobs.allPendingJobs.single { it.isPeriodic }
        jobs.schedule(JobInfo.Builder(daily.id, ComponentName(app, "dev.freeranger.updates.UpdateJob")).setPeriodic(daily.intervalMillis).build())
        Updates.setMode(Mode.Auto)
        assertEquals(daily.service, jobs.allPendingJobs.single { it.isPeriodic }.service)
    }

    @Test fun waitsForAHold() {
        Updates.hold.value = true
        Updates.update()
        until("downloaded") { Updates.status.value is Status.Waiting }
        Thread.sleep(200)
        assertFalse(handedOver)
        Updates.hold.value = false
        until("installing") { handedOver }
    }

    @Test fun installsUnseenOnlyWhenAndroidWontAsk() {
        silently(false)
        setModeQuietly(Mode.Auto)
        assertEquals(ready(), Updates.status.value)
        runBlocking { Updates.updateUnseen() }
        assertFalse(handedOver)
        silently(true)
        runBlocking { Updates.updateUnseen() }
        assertTrue(handedOver)
    }

    @Test fun neverUnseenWhileInUseOrNotOnAuto() {
        silently(true)
        setModeQuietly(Mode.Ask)
        runBlocking { Updates.updateUnseen() }
        assertFalse(handedOver)
        val screen = Robolectric.buildActivity(Activity::class.java)
        app.registerActivityLifecycleCallbacks(Updates.screensForTest)
        screen.setup()
        setModeQuietly(Mode.Auto)
        assertEquals(ready(later = true), Updates.status.value)
        runBlocking { Updates.updateUnseen() }
        assertFalse(handedOver)
        screen.pause().stop()
        // Leaving sets it up for a little later.
        val jobs = app.getSystemService(JobScheduler::class.java).allPendingJobs
        assertTrue(jobs.any { !it.isPeriodic && it.minLatencyMillis == 60_000L })
        assertTrue(jobs.any { it.isPeriodic })
        app.unregisterActivityLifecycleCallbacks(Updates.screensForTest)
    }

    @Test fun offNeverLooks() {
        app.registerActivityLifecycleCallbacks(Updates.screensForTest)
        val screen = Robolectric.buildActivity(Activity::class.java).setup()
        Thread.sleep(200)
        screen.pause().stop()
        app.unregisterActivityLifecycleCallbacks(Updates.screensForTest)
        assertTrue(asked.isEmpty())
    }

    @Test fun debugBuildsStayAsTheyAre() = assertFalse(Updates.on)

    @Test fun turnedDownIsOfferedAgain() {
        Updates.update()
        until("installing") { Updates.status.value == installing && handedOver }
        val result = android.content.Intent().putExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE_ABORTED)
        // About an older try: no matter.
        InstallResult().onReceive(app as Context, android.content.Intent(result).putExtra(PackageInstaller.EXTRA_SESSION_ID, 999_999))
        assertEquals(installing, Updates.status.value)
        InstallResult().onReceive(app as Context, result.putExtra(PackageInstaller.EXTRA_SESSION_ID, Installer.current))
        assertEquals(ready(), Updates.status.value)
    }

    /** Robolectric's own news doesn't say which install it's about, and can come after the test that made it. */
    @Test fun newsOfNoInstallIsNoMatter() {
        Updates.check()
        until("found") { Updates.status.value == ready() }
        InstallResult().onReceive(app as Context, android.content.Intent())
        assertEquals(ready(), Updates.status.value)
    }

    @Test fun saysWhenAndroidWouldntInstallIt() {
        Updates.update()
        until("installing") { handedOver }
        val result = android.content.Intent()
            .putExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE_STORAGE)
            .putExtra(PackageInstaller.EXTRA_SESSION_ID, Installer.current)
        InstallResult().onReceive(app as Context, result)
        assertEquals(ready(problem = Problem.Install), Updates.status.value)
    }

    private val notifications get() = shadowOf(app.getSystemService(NotificationManager::class.java)).allNotifications

    private fun replaced() = Updated().onReceive(app, android.content.Intent(android.content.Intent.ACTION_MY_PACKAGE_REPLACED))

    @Test fun theUpdateYouAskedForSaysItsDone() {
        replaced()
        assertTrue(notifications.isEmpty())
        Updated.expect(app, Build(installed, "1.7.0", "", "", ""))
        replaced()
        val said = notifications.single()
        assertEquals("Forma is updated", shadowOf(said).contentTitle)
        assertEquals(app.packageName, shadowOf(said.contentIntent).savedIntent.component?.packageName)
        // Another one, by itself, later.
        Updated.seen(app)
        replaced()
        assertTrue(notifications.isEmpty())
    }

    @Test fun oneThatWasntTheOneSaysNothing() {
        Updated.expect(app, Build(installed + 5, "1.8.0", "", "", ""))
        replaced()
        assertTrue(notifications.isEmpty())
    }
}
