package dev.freeranger.forma

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TargetTest {
    @Test
    fun `a scanned link has the address and the code`() {
        val target = Target.parse("https://studio.tail1234.ts.net/pair/7KQFM2XA")
        assertEquals(Target(listOf("https://studio.tail1234.ts.net"), "7KQFM2XA"), target)
        assertEquals("http://192.168.1.5:7777", Target.parse("http://192.168.1.5:7777/pair/7KQF-M2XA")?.origins?.single())
    }

    @Test
    fun `a browser hands the link over`() {
        val target = Target.parse("forma://pair?link=https%3A%2F%2Fstudio.tail1234.ts.net%2Fpair%2F7KQFM2XA")
        assertEquals(Target(listOf("https://studio.tail1234.ts.net"), "7KQFM2XA"), target)
        assertEquals(Target(listOf("http://studio:7777"), null), Target.parse("forma://pair?link=http%3A%2F%2Fstudio%3A7777%2Fpair"))
        assertNull(Target.parse("forma://pair"))
        assertNull(Target.parse("forma://pair?link=%"))
        assertNull(Target.parse("forma://pair?link=forma%3A%2F%2Fpair%3Flink%3Dx"))
    }

    @Test
    fun `a typed name is tried over https first, a number on your network isn't`() {
        assertEquals(listOf("https://studio.tail1234.ts.net", "http://studio.tail1234.ts.net:7777"), Target.parse(" Studio.tail1234.ts.net ")?.origins)
        assertEquals(listOf("http://192.168.1.5:7777", "https://192.168.1.5"), Target.parse("192.168.1.5")?.origins)
        assertEquals(listOf("http://10.0.2.2:8080", "https://10.0.2.2:8080"), Target.parse("10.0.2.2:8080")?.origins)
        assertEquals(listOf("http://studio:7777", "https://studio"), Target.parse("studio")?.origins)
    }

    @Test
    fun `the address and the code can be pasted at once`() {
        val both = Target(listOf("http://100.64.0.1:7777"), "7KQFM2XA")
        for (text in listOf("http://100.64.0.1:7777\n7KQF-M2XA", "http://100.64.0.1:7777 7KQF-M2XA\n", "\u2060http://100.64.0.1:7777\u200b\r\n7kqf m2xa"))
            assertEquals(text, both, Target.parse(text))
        assertNull(Target.parse("http://100.64.0.1:7777 and more"))
    }

    @Test
    fun `what isn't an address is none`() {
        for (text in listOf("", "hello there", "ftp://example.com", "javascript:alert(1)", "WIFI:S:Home;T:WPA;P:secret;;")) assertNull(text, Target.parse(text))
        assertNull(Target.parse("https://example.com/menu")?.code)
    }

    @Test
    fun `codes are read as they're typed`() {
        assertEquals("7KQFM2XA", Target.code("7kqf m2xa"))
        assertEquals("7KQFM2XA", Target.code("7KQF-M2XA"))
        assertNull(Target.code("7KQF"))
        assertNull(Target.code("7KQF-M2X1"))
    }

    @Test
    fun `a server is called by its machine on a private network`() {
        assertEquals("studio", Server.nameOf("https://studio.tail1234.ts.net"))
        assertEquals("studio", Server.nameOf("http://studio.local:7777"))
        assertEquals("studio", Server.nameOf("http://studio:7777"))
        assertEquals("forma.example.com", Server.nameOf("https://forma.example.com"))
        assertEquals("192.168.1.5:7777", Server.nameOf("http://192.168.1.5:7777"))
    }

    @Test
    fun `a computer's name is looked for on the phone's network too`() {
        val origins = Target.parse("Oracle")!!.origins
        assertEquals(listOf("http://oracle:7777", "https://oracle"), origins)
        assertEquals(listOf("http://oracle.tail1234.ts.net:7777"), Connect.full(origins, listOf("tail1234.ts.net")))
        assertEquals(listOf("http://oracle.lan"), Connect.full(listOf("http://oracle"), listOf("lan")))
        for (whole in listOf("studio.tail1234.ts.net", "100.64.0.1", "[fd7a::1]")) assertEquals(emptyList<String>(), Connect.full(Target.parse(whole)!!.origins, listOf("lan")))
    }

    @Test
    fun `what's on Tailscale is told by its address`() {
        for (host in listOf("studio.tail1234.ts.net", "100.64.0.1", "100.127.255.254")) assertTrue(host, Tailscale.has(host))
        for (host in listOf("studio", "studio.local", "100.128.0.1", "192.168.1.5", "100.64.0", "example.com")) assertFalse(host, Tailscale.has(host))
    }
}
