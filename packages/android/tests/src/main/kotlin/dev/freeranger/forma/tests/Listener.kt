package dev.freeranger.forma.tests

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.speech.RecognizerIntent

/** Hears the same thing every time, instead of what turns speech into text on a phone. */
class Listener : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setResult(RESULT_OK, Intent().putStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS, arrayListOf(SAID)))
        finish()
    }

    companion object {
        const val SAID = "Make the background green"
    }
}
