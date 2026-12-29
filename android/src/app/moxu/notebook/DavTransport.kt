package app.moxu.notebook

import okhttp3.Credentials
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.util.concurrent.TimeUnit

internal data class DavAccount(val endpoint: String, val username: String, val password: String)

internal class DavTransport(base: OkHttpClient = OkHttpClient()) {
    private val client = base.newBuilder().followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).connectTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).callTimeout(8, TimeUnit.MINUTES).build()

    companion object {
        fun endpoint(input: String): HttpUrl {
            val url = input.trim().toHttpUrl()
            require(url.isHttps && url.username.isEmpty() && url.password.isEmpty() && url.query == null && url.fragment == null)
            return if (url.encodedPath.endsWith('/')) url else url.newBuilder().addPathSegment("").build()
        }
        private val collection = Regex("MoxuSync-v1/(?:commits/|assets/)?")
        private val commit = Regex("MoxuSync-v1/commits/[0-9a-f]{64}\\.json")
        private val asset = Regex("MoxuSync-v1/assets/[0-9a-f]{64}")
    }

    fun execute(account: DavAccount, method: String, raw: String, depth: String, body: RequestBody?): Response {
        val base = endpoint(account.endpoint)
        val url = raw.toHttpUrl()
        require(url.scheme == base.scheme && url.host == base.host && url.port == base.port &&
            url.username.isEmpty() && url.password.isEmpty() && url.query == null && url.fragment == null &&
            url.encodedPath.startsWith(base.encodedPath))
        val path = url.encodedPath.removePrefix(base.encodedPath)
        val dir = collection.matches(path)
        val objectFile = commit.matches(path) || asset.matches(path)
        require(dir || objectFile)
        val request = Request.Builder().url(url)
        if (account.username.isNotEmpty() || account.password.isNotEmpty()) {
            request.header("Authorization", Credentials.basic(account.username, account.password, Charsets.UTF_8))
        }
        when (method) {
            "PROPFIND" -> {
                require(depth == "0" || (depth == "1" && path == "MoxuSync-v1/commits/"))
                val xml = "<?xml version=\"1.0\"?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:resourcetype/></d:prop></d:propfind>"
                request.header("Depth", depth).method(method, xml.toRequestBody("application/xml; charset=utf-8".toMediaType()))
            }
            "MKCOL" -> { require(dir); request.method(method, null) }
            "GET" -> { require(objectFile); request.get() }
            "PUT" -> { require(objectFile && body != null); request.header("If-None-Match", "*").put(body) }
            else -> throw IllegalArgumentException()
        }
        return client.newCall(request.build()).execute()
    }
    fun close() { client.dispatcher.cancelAll(); client.connectionPool.evictAll() }
}
