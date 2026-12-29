package app.moxu.notebook

import android.app.Activity
import android.app.AlertDialog
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.text.InputType
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Toast
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.Closeable
import java.io.File
import java.io.InputStream
import java.security.KeyStore
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Each bridge is attached only to the bundled editor. Account secrets never cross the JS bridge. */
class MoxuSyncBridge(private val activity: Activity, private val web: WebView) : Closeable {
    private val prefs = activity.getSharedPreferences("moxu-webdav", 0)
    private val transport = DavTransport()
    private val io = ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, ArrayBlockingQueue(4))
    private val root = File(activity.cacheDir, "webdav-staging").apply { mkdirs() }
    private val work = File(root, UUID.randomUUID().toString()).apply { mkdir() }
    private val files = mutableMapOf<String, File>()
    @Volatile private var closed = false
    @Volatile private var generation = 0
    private var dialog: AlertDialog? = null
    companion object {
        private const val CHUNK = 196608
        private const val MAX = 1024L * 1024 * 1024
        private const val ALIAS = "moxu.webdav.credentials.v1"
        private val requestId = Regex("[A-Za-z0-9-]{1,80}")
    }
    init { root.listFiles()?.filter { it != work && it.lastModified() < System.currentTimeMillis() - 86400000L }?.forEach { it.deleteRecursively() } }
    private fun trusted(): Boolean {
        val url = Uri.parse(web.url ?: return false)
        return !closed && url.scheme == "https" && url.host == "appassets.androidplatform.net" && url.port == -1 && url.path.orEmpty().startsWith("/assets/web/")
    }
    @Synchronized private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    }
    private fun account(): DavAccount? {
        val encoded = prefs.getString("account", null) ?: return null
        val bytes = Base64.decode(encoded, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        val obj = JSONObject(String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
        return DavAccount(obj.getString("url"), obj.getString("user"), obj.getString("password"))
    }
    private fun save(value: DavAccount) {
        val obj = JSONObject().put("url", value.endpoint).put("user", value.username).put("password", value.password)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE, key())
        val secret = Base64.encodeToString(cipher.iv + cipher.doFinal(obj.toString().toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
        check(prefs.edit().putString("account", secret).commit()); generation++
    }
    @JavascriptInterface fun configuration(): String = try {
        val a = account()
        if (a == null) "{}" else {
            val id = MessageDigest.getInstance("SHA-256").digest((a.endpoint + "\u0000" + a.username).toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
            JSONObject().put("url", a.endpoint).put("remoteId", id).toString()
        }
    } catch (_: Exception) { JSONObject().put("error", "本机账户密钥无法读取，请重新配置").toString() }
    private fun reply(id: String, result: JSONObject) {
        if (!requestId.matches(id)) return
        activity.runOnUiThread {
            if (trusted()) web.evaluateJavascript("window.moxuDavResponse?.(" + JSONObject.quote(id) + "," + JSONObject.quote(result.toString()) + ")", null)
        }
    }
    @JavascriptInterface fun configure(id: String) {
        if (!requestId.matches(id)) return
        activity.runOnUiThread {
            if (!trusted()) return@runOnUiThread
            if (dialog != null) { reply(id, JSONObject().put("error", "已有配置窗口")); return@runOnUiThread }
            val old = runCatching { account() }.getOrNull()
            val layout = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL; setPadding(28, 12, 28, 0) }
            fun field(hintText: String, initial: String, type: Int) = EditText(activity).apply {
                hint = hintText; inputType = type; isSingleLine = true; setText(initial); layout.addView(this)
            }
            val url = field("HTTPS WebDAV 目录地址", old?.endpoint ?: "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
            val user = field("用户名", old?.username ?: "", InputType.TYPE_CLASS_TEXT)
            val pass = field(if (old != null) "同一账户留空保留密码" else "应用密码", "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
            var replied = false
            val d = AlertDialog.Builder(activity).setTitle("WebDAV 账户")
                .setMessage("坚果云可使用 https://dav.jianguoyun.com/dav/ 和应用密码。NAS 请填写已创建的 HTTPS 目录。")
                .setView(ScrollView(activity).apply { addView(layout) }).setPositiveButton("保存", null)
                .setNeutralButton("移除账户") { _, _ -> prefs.edit().remove("account").apply(); generation++; replied = true; reply(id, JSONObject()) }
                .setNegativeButton("取消", null).create()
            dialog = d
            d.setOnDismissListener { dialog = null; if (!replied) reply(id, JSONObject().put("cancelled", true)) }
            d.setOnShowListener {
                d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                    try {
                        val base = DavTransport.endpoint(url.text.toString()).toString()
                        val name = user.text.toString().trim(); require(':' !in name && name.length <= 512 && pass.text.length <= 4096)
                        val secret = pass.text.toString().ifEmpty { if (old?.endpoint == base && old.username == name) old.password else "" }
                        save(DavAccount(base, name, secret))
                        replied = true; reply(id, JSONObject()); d.dismiss()
                    } catch (_: Exception) { Toast.makeText(activity, "请检查 HTTPS 目录地址、用户名和本机密钥", Toast.LENGTH_SHORT).show() }
                }
            }
            d.show()
        }
    }
    @Synchronized @JavascriptInterface fun beginFile(): String {
        if (closed || files.size >= 5) return ""
        val token = UUID.randomUUID().toString()
        return try { files[token] = File.createTempFile("part-", ".tmp", work); token } catch (_: Exception) { "" }
    }
    @Synchronized @JavascriptInterface fun appendFile(token: String, base64: String): Boolean = try {
        val f = files[token] ?: throw IllegalArgumentException()
        require(base64.length <= CHUNK * 4 / 3 + 4)
        val bytes = Base64.decode(base64, Base64.NO_WRAP); require(bytes.size <= CHUNK && f.length() + bytes.size <= MAX)
        f.appendBytes(bytes); true
    } catch (_: Exception) { false }
    @Synchronized @JavascriptInterface fun readFile(token: String, offset: Long, limit: Int): String = try {
        val f = files[token] ?: throw IllegalArgumentException()
        require(limit in 1..CHUNK && offset >= 0 && offset <= f.length())
        val bytes = ByteArray(minOf(limit.toLong(), f.length() - offset).toInt())
        java.io.RandomAccessFile(f, "r").use { it.seek(offset); it.readFully(bytes) }
        Base64.encodeToString(bytes, Base64.NO_WRAP)
    } catch (_: Exception) { "" }
    @Synchronized @JavascriptInterface fun dropFile(token: String) { files.remove(token)?.delete() }
    @Synchronized private fun staged(token: String) = files[token] ?: throw IllegalArgumentException()

    private fun stage(input: InputStream, size: Long, collection: String?): JSONObject {
        require(size <= MAX)
        val token = beginFile(); check(token.isNotEmpty())
        try {
            var total = 0L
            val bounded = object : InputStream() {
                private fun count(n: Int): Int {
                    if (n > 0) total += n
                    require(total <= MAX && !closed)
                    return n
                }
                override fun read(): Int = input.read().also { count(if (it < 0) 0 else 1) }
                override fun read(buffer: ByteArray, offset: Int, length: Int): Int =
                    count(input.read(buffer, offset, length))
            }
            val file = staged(token)
            file.outputStream().buffered().use { target ->
                if (collection != null) DavListing.writeIndex(bounded, target, collection)
                else bounded.copyTo(target, 32768)
            }
            require((size < 0 || total == size) && file.length() <= MAX)
            return JSONObject().put("file", token).put("size", file.length()).put("commitIndex", collection != null)
        } catch (ex: Exception) { dropFile(token); throw ex }
    }

    @JavascriptInterface fun httpRequest(reqId: String, method: String, url: String, headersJson: String, bodyBase64: String) {
        if (!requestId.matches(reqId)) return
        activity.runOnUiThread {
            if (!trusted()) return@runOnUiThread
            val configVersion = generation
            try {
                io.execute {
                    try {
                        require(!closed && generation == configVersion && url.length <= 4096 && headersJson.length <= 2048 && bodyBase64.length <= CHUNK * 4 / 3 + 4)
                        val account = account() ?: error("account")
                        val headers = JSONObject(headersJson)
                        require(headers.keys().asSequence().all { it == "Depth" || it == "X-Moxu-File" })
                        val upload = headers.optString("X-Moxu-File")
                        val body = if (method != "PUT") null else if (upload.isNotEmpty()) staged(upload).asRequestBody() else Base64.decode(bodyBase64, Base64.NO_WRAP).toRequestBody()
                        val depth = headers.optString("Depth", "0")
                        transport.execute(account, method, url, depth, body).use { response ->
                            val stream = response.body
                            val data = when {
                                !response.isSuccessful || stream == null -> JSONObject()
                                method == "GET" -> stage(stream.byteStream(), stream.contentLength(), null)
                                method == "PROPFIND" && depth == "1" && response.code == 207 ->
                                    stage(stream.byteStream(), stream.contentLength(), url)
                                // Existence checks use only the HTTP status.
                                else -> JSONObject()
                            }
                            if (configVersion != generation) { data.optString("file").let { if (it.isNotEmpty()) dropFile(it) }; error("changed") }
                            reply(reqId, data.put("status", response.code))
                        }
                    } catch (_: Exception) { reply(reqId, JSONObject().put("error", "请求未完成，请检查 HTTPS 地址、证书、网络及可用空间")) }
                }
            } catch (_: Exception) { reply(reqId, JSONObject().put("error", "网络任务正在进行，请稍后重试")) }
        }
    }
    override fun close() {
        closed = true; dialog?.dismiss(); transport.close(); io.shutdownNow()
        synchronized(this) { files.clear(); work.deleteRecursively() }
    }
}
