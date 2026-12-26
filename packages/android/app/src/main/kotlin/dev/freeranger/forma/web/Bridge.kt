package dev.freeranger.forma.web

import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import org.json.JSONException
import org.json.JSONObject

/**
 * The page's side of the app (packages/editor/src/lib/app.ts): requests `{id, type, …}` get `{id, value}` or
 * `{id, error}` back, and events are `{event, …}`. Only pages of the server the app is on have it.
 */
class Bridge(private val web: WebView, origin: String, private val onRequest: (type: String, body: JSONObject, answer: Answer) -> Unit) {
    /** Answers a request, once. */
    inner class Answer(private val id: Int, private val to: JavaScriptReplyProxy) {
        fun value(value: Any? = null) = to.postMessage(JSONObject().put("id", id).put("value", value ?: JSONObject.NULL).toString())

        fun error(message: String) = to.postMessage(JSONObject().put("id", id).put("error", message).toString())
    }

    /** The page that spoke last: where events go. */
    private var page: JavaScriptReplyProxy? = null

    init {
        WebViewCompat.addWebMessageListener(web, "formaApp", setOf(origin)) { _, message, _, isMainFrame, reply ->
            // Not the frames in the page: a design's own preview runs in one.
            if (!isMainFrame) return@addWebMessageListener
            val body = try {
                JSONObject(message.data ?: return@addWebMessageListener)
            } catch (_: JSONException) {
                return@addWebMessageListener
            }
            page = reply
            val answer = Answer(body.optInt("id"), reply)
            try {
                onRequest(body.optString("type"), body, answer)
            } catch (e: JSONException) {
                answer.error(e.message ?: "That request makes no sense.")
            }
        }
    }

    fun send(event: String, body: JSONObject = JSONObject()) {
        page?.postMessage(body.put("event", event).toString())
    }

    /** A new page is coming: the last one doesn't listen any more. */
    fun forget() {
        page = null
    }
}
