package dev.freeranger.forma

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import org.json.JSONObject

/** In a build without the updater (src/updates has the real one): the app isn't updated from inside. */
object AppUpdates {
    val on = false
    val status: Flow<JSONObject> = emptyFlow()

    fun check() = Unit

    fun install() = Unit

    @Suppress("UNUSED_PARAMETER")
    fun set(channel: String?, mode: String?) = Unit

    @Suppress("UNUSED_PARAMETER")
    fun hold(on: Boolean) = Unit
}
