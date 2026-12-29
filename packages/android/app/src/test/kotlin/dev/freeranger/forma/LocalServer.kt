package dev.freeranger.forma

import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread
import org.junit.rules.ExternalResource

/** Something that answers as a server does when the app asks whether it's there ([Connect]). Its pages are stood in for. */
class LocalServer : ExternalResource() {
    /** Whether Forma runs on it. */
    @Volatile var running = true
    private lateinit var socket: ServerSocket
    val url get() = "http://127.0.0.1:${socket.localPort}"

    @Volatile private var on = true
    private lateinit var serving: Thread

    override fun before() {
        socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")).apply { soTimeout = 50 }
        serving = thread(isDaemon = true) {
            while (on) {
                try {
                    socket.accept().use(::answer)
                } catch (_: IOException) {
                    // Nobody asked, or they left.
                }
            }
            socket.close()
        }
    }

    private fun answer(client: Socket) {
        val asked = client.getInputStream().bufferedReader()
        while (!asked.readLine().isNullOrEmpty()) continue
        val body = """{"mode":"hosted","publicUrl":"$url","personal":{"tailscale":null}}"""
        val (status, sent) = if (running) "200 OK" to body else "502 Bad Gateway" to ""
        client.getOutputStream().write("HTTP/1.1 $status\r\nContent-Length: ${sent.length}\r\nConnection: close\r\n\r\n$sent".toByteArray())
    }

    /** Nothing answers any more. */
    fun off() {
        on = false
        serving.join()
    }

    override fun after() = off()
}
