package dev.freeranger.forma.updates

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Updates while the app isn't in use, on [Mode.Auto]: a little after it's left, and once a day. */
class UpdateJob : JobService() {
    private var work: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        work = Updates.scope.launch {
            try {
                Updates.updateUnseen()
            } finally {
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        work?.cancel()
        return false
    }

    internal companion object {
        private const val DAILY = 0x5a6e_1001
        private const val LEFT = 0x5a6e_1002

        fun daily(context: Context, on: Boolean) {
            val jobs = context.getSystemService(JobScheduler::class.java)
            if (!on) {
                jobs.cancel(DAILY)
                jobs.cancel(LEFT)
            } else {
                val daily = job(context, DAILY).setPeriodic(TimeUnit.DAYS.toMillis(1)).build()
                // One from before 0.5.0 names a service that's gone.
                if (jobs.getPendingJob(DAILY)?.service != daily.service) jobs.schedule(daily)
            }
        }

        /** Not at once: the app may still be saving something, or be back in a moment. */
        fun soon(context: Context) {
            context.getSystemService(JobScheduler::class.java)
                .schedule(job(context, LEFT).setMinimumLatency(TimeUnit.MINUTES.toMillis(1)).build())
        }

        private fun job(context: Context, id: Int) = JobInfo.Builder(id, ComponentName(context, UpdateJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
    }
}

/** Android makes this before anything else in the app, which is all it's for. */
class UpdatesStarter : ContentProvider() {
    override fun onCreate(): Boolean {
        context?.let(Updates::start)
        return true
    }

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, args: Array<String>?, order: String?) = null
    override fun getType(uri: Uri) = null
    override fun insert(uri: Uri, values: ContentValues?) = null
    override fun delete(uri: Uri, selection: String?, args: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<String>?) = 0
}
