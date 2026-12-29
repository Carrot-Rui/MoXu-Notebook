package app.moxu.notebook

import com.sun.net.httpserver.HttpsConfigurator
import com.sun.net.httpserver.HttpsServer
import java.io.File
import java.net.InetSocketAddress
import java.security.KeyStore
import java.util.Base64
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody

// Supply the path to a disposable PKCS12 localhost test certificate, password changeit.
fun main(args: Array<String>) {
    val store = KeyStore.getInstance("PKCS12")
    File(args.single()).inputStream().use { store.load(it, "changeit".toCharArray()) }
    val key = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(store, "changeit".toCharArray()) }
    val trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(store) }
    val ssl = SSLContext.getInstance("TLS").apply { init(key.keyManagers, trust.trustManagers, null) }
    val dav = DavTransport(OkHttpClient.Builder().sslSocketFactory(ssl.socketFactory, trust.trustManagers.single() as X509TrustManager).build())
    val host = HttpsServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    host.httpsConfigurator = HttpsConfigurator(ssl)
    val base = "https://localhost:${host.address.port}/dav/"
    val credential = "Basic " + Base64.getEncoder().encodeToString("student:mock-app-password".toByteArray())
    var arrived = 0
    var mode = "normal"
    var stored: ByteArray? = null
    host.createContext("/") { req ->
        arrived++
        val method = req.requestMethod
        val payload = req.requestBody.readAllBytes()
        var response = ByteArray(0)
        val status = when {
            req.requestHeaders.getFirst("Authorization") != credential -> 401
            mode == "redirect" -> { req.responseHeaders.add("Location", "${base}outside-secret-sink"); 307 }
            method == "MKCOL" -> 201
            method == "PROPFIND" -> {
                check(req.requestHeaders.getFirst("Depth") == "1" && String(payload).contains("DAV:"))
                response = "<d:multistatus xmlns:d='DAV:'/>".toByteArray(); 207
            }
            method == "GET" -> { response = stored ?: ByteArray(0); if (stored == null) 404 else 200 }
            method == "PUT" -> {
                check(req.requestHeaders.getFirst("If-None-Match") == "*")
                if (stored != null) 412 else { stored = payload; 201 }
            }
            else -> 405
        }
        req.sendResponseHeaders(status, if (response.isEmpty()) -1 else response.size.toLong())
        if (response.isNotEmpty()) req.responseBody.write(response)
        req.close()
    }
    host.start()
    val account = DavAccount(base, "student", "mock-app-password")
    val path = "${base}MoxuSync-v1/assets/" + "a".repeat(64)
    try {
        check(dav.execute(account, "MKCOL", "${base}MoxuSync-v1/", "0", null).use { it.code } == 201)
        check(dav.execute(account, "PROPFIND", "${base}MoxuSync-v1/commits/", "1", null).use { it.code == 207 && it.body!!.string().contains("multistatus") })
        val payload = ByteArray(270000) { (it % 127).toByte() }
        check(dav.execute(account, "PUT", path, "0", payload.toRequestBody()).use { it.code } == 201)
        check(dav.execute(account, "PUT", path, "0", "conflict".toRequestBody()).use { it.code } == 412)
        check(dav.execute(account, "GET", path, "0", null).use { it.body!!.bytes().contentEquals(payload) })
        check(dav.execute(account.copy(password="wrong"), "GET", path, "0", null).use { it.code } == 401)
        val before = arrived
        mode = "redirect"
        check(dav.execute(account, "GET", path, "0", null).use { it.code } == 307)
        for (target in listOf(path.replace("localhost", "127.0.0.1"), "${base}../other", path.replace("https:", "http:"), "$path?data=wrong")) {
            check(runCatching { dav.execute(account, "GET", target, "0", null).close() }.isFailure)
        }
        check(runCatching { dav.execute(account, "DELETE", path, "0", null).close() }.isFailure)
        check(arrived == before + 1)
        println("PASS all four verbs, exact binary transfer, conditional collision, credentials, 401, blocked redirect, host/path/query/scheme and verb restrictions")
    } finally { host.stop(0); dav.close() }
}
