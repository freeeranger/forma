package dev.freeranger.forma.updates

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.ApplicationInfo
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import dev.freeranger.forma.BuildConfig
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.coroutines.cancellation.CancellationException
import kotlin.coroutines.coroutineContext

/**
 * Keeps the app up to date with Forma's releases on GitHub, the same ones as the desktop app's
 * (packages/desktop/src/updates.ts). It looks each time the app is opened, starts by itself, and never replaces the
 * app while it's in use unless [update] was called.
 */
object Updates {
    /** Only in published builds (scripts/release.mjs): another one isn't signed to be replaced by them. */
    var on = false
        private set

    var version = ""
        private set

    private val _status = MutableStateFlow<Status>(Status.Idle)
    val status: StateFlow<Status> = _status.asStateFlow()

    private val _mode = MutableStateFlow(Mode.Auto)
    val mode: StateFlow<Mode> = _mode.asStateFlow()

    private val _channel = MutableStateFlow(Channel.Stable)
    val channel: StateFlow<Channel> = _channel.asStateFlow()

    /** Holds an install back while the app does something that mustn't be cut off. */
    val hold = MutableStateFlow(false)

    /** Outlives screens, so a download carries on when the settings are closed. */
    internal val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private lateinit var context: Context
    private lateinit var saved: SharedPreferences
    private var installed = 0L

    /** Where the releases are. */
    internal var releases = BuildConfig.RELEASES

    private val address get() = releases + (if (_channel.value == Channel.Nightly) "/download/nightly" else "/latest/download") + "/forma-update.json"
    private val one = Mutex()

    @Volatile
    private var found: Build? = null

    @Volatile
    private var lookedAt = 0L

    /** When it last found out what the newest version is, by the clock. */
    @Volatile
    var checkedAt: Long? = null
        private set

    /** You asked for the update, which is under way. */
    private val updating = AtomicBoolean()

    /** Screens of the app that are up. */
    @Volatile
    private var screens = 0
    internal val showing get() = screens > 0

    /** Android's own question about installing is up, or was. */
    @Volatile
    private var asking = false

    internal fun start(context: Context) {
        val app = context.applicationContext ?: context
        this.context = app
        val info = app.packageManager.getPackageInfo(app.packageName, 0)
        version = info.versionName.orEmpty()
        installed = info.longVersionCode
        saved = app.getSharedPreferences("updates", Context.MODE_PRIVATE)
        _mode.value = Mode.entries.find { it.name == saved.getString("mode", null) } ?: Mode.Auto
        // Until one is picked: the channel this build came from.
        _channel.value = Channel.entries.find { it.name == saved.getString("channel", null) }
            ?: if ("-nightly" in version) Channel.Nightly else Channel.Stable
        on = app.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0 && releases.isNotEmpty()
        if (!on) return
        UpdateJob.daily(app, _mode.value == Mode.Auto)
        (app as Application).registerActivityLifecycleCallbacks(Screens)
    }

    fun setMode(mode: Mode) {
        _mode.value = mode
        saved.edit().putString("mode", mode.name).apply()
        UpdateJob.daily(context, mode == Mode.Auto)
        if (_status.value is Status.Ready) found?.let { _status.value = ready(it) }
        if (mode != Mode.Off && found == null) check()
    }

    fun setChannel(channel: Channel) {
        if (channel == _channel.value) return
        _channel.value = channel
        saved.edit().putString("channel", channel.name).apply()
        found = null
        _status.value = Status.Idle
        // After anything under way, which was about the other channel.
        if (_mode.value != Mode.Off) scope.launch { one.withLock { look() } }
    }

    /** Looks for a newer version now. */
    fun check() {
        scope.launch { alone { look() } }
    }

    /** Downloads and installs the newer version. The app closes when it's replaced. */
    fun update() {
        if (!updating.compareAndSet(false, true)) return
        // Said at once: a look that's under way has to end first.
        found?.let { _status.value = Status.Downloading(it.version, it.page, 0) }
        scope.launch {
            one.withLock {
                try {
                    // Looks again first: only the newest is kept, and there may be a newer one than was found.
                    look()?.let { install(it, seen = true) }
                } finally {
                    updating.set(false)
                }
            }
        }
    }

    /** From the background: only if Android lets it happen without a question, and nobody is looking. */
    internal suspend fun updateUnseen() {
        if (_mode.value != Mode.Auto || showing) return
        alone {
            val build = look()
            if (build != null && Installer.silent(context)) install(build, seen = false)
        }
    }

    private fun opened() {
        Updated.seen(context)
        // Back from Android's question with the same app still here: it was turned down.
        if (asking) notInstalled()
        if (_mode.value == Mode.Off) return
        val now = SystemClock.elapsedRealtime()
        if (lookedAt == 0L || now - lookedAt > LOOK_AGAIN) check()
    }

    private fun left() {
        if (found != null && goesByItself()) UpdateJob.soon(context)
    }

    private suspend fun alone(action: suspend () -> Unit) {
        if (!one.tryLock()) return
        try {
            action()
        } finally {
            one.unlock()
        }
    }

    private suspend fun look(): Build? {
        // One that's known stays in view.
        if (found == null) _status.value = Status.Checking
        val newest = try {
            Source.newest(address)
        } catch (e: Exception) {
            coroutineContext.ensureActive()
            Log.w(TAG, "Couldn't look for an update", e)
            _status.value = found?.let { ready(it, Problem.Download.takeIf { updating.get() }) } ?: Status.Failed
            return null
        }
        lookedAt = SystemClock.elapsedRealtime()
        checkedAt = System.currentTimeMillis()
        val build = newest?.takeIf { it.code > installed }
        found = build
        if (build == null) _status.value = Status.Current else if (!updating.get()) _status.value = ready(build)
        return build
    }

    private suspend fun install(build: Build, seen: Boolean) {
        val folder = File(context.cacheDir, "updates")
        val apk = File(folder, "${build.code}.apk")
        val job = coroutineContext
        var step = Problem.Download
        try {
            folder.listFiles()?.forEach { it.delete() }
            Source.download(build, apk) {
                job.ensureActive()
                _status.value = Status.Downloading(build.version, build.page, it)
            }
            if (hold.value) _status.value = Status.Waiting(build.version, build.page)
            hold.first { !it }
            // Opened again meanwhile: next time, then.
            if (!seen && showing) {
                if (!updating.get()) _status.value = ready(build)
                return
            }
            _status.value = Status.Installing(build.version, build.page)
            step = Problem.Install
            if (seen) Updated.expect(context, build)
            Installer.install(context, apk)
        } catch (e: CancellationException) {
            _status.value = ready(build)
            throw e
        } catch (e: Exception) {
            Log.w(TAG, "Couldn't update", e)
            _status.value = ready(build, step.takeIf { seen })
        } finally {
            apk.delete()
        }
    }

    internal fun asked() {
        asking = true
    }

    /** Without a [problem] it was turned down, or has to wait. */
    internal fun notInstalled(problem: Problem? = null) {
        asking = false
        _status.value = found?.let { ready(it, problem) } ?: Status.Failed
    }

    private fun ready(build: Build, problem: Problem? = null) = Status.Ready(build.version, build.page, later = goesByItself(), problem)

    /** Whether Android lets the app install anything: without that, its question leads to a page of the settings first. */
    val allowed get() = context.packageManager.canRequestPackageInstalls()

    /** Whether Android asks before each install. */
    val asks get() = on && !Installer.silent(context)

    /** Whether it can and may install once the app is left. */
    private fun goesByItself() = _mode.value == Mode.Auto && Installer.silent(context)

    internal val screensForTest: Application.ActivityLifecycleCallbacks get() = Screens

    /** After what the last test left under way. */
    internal fun forgetForTest() = runBlocking {
        one.withLock {
            found = null
            lookedAt = 0
            screens = 0
            asking = false
            updating.set(false)
            Installer.current = 0
            _status.value = Status.Idle
        }
    }

    internal fun showForTest(status: Status) {
        _status.value = status
    }

    private object Screens : Application.ActivityLifecycleCallbacks {
        override fun onActivityStarted(activity: Activity) {
            if (screens++ == 0) opened()
        }

        override fun onActivityStopped(activity: Activity) {
            if (--screens == 0 && !activity.isChangingConfigurations) left()
        }

        override fun onActivityCreated(activity: Activity, state: Bundle?) = Unit
        override fun onActivityResumed(activity: Activity) = Unit
        override fun onActivityPaused(activity: Activity) = Unit
        override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit
        override fun onActivityDestroyed(activity: Activity) = Unit
    }

    private const val TAG = "Updates"
    private const val LOOK_AGAIN = 10 * 60_000L
}
