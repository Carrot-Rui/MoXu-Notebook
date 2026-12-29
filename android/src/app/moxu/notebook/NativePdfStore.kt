package app.moxu.notebook

import android.content.Context
import android.content.Intent
import android.content.res.AssetFileDescriptor
import android.net.Uri
import android.os.CancellationSignal
import android.os.SystemClock
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.system.StructPollfd
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException
import java.io.RandomAccessFile
import java.util.UUID

/** Only IDs leave this class. Provider URIs and private paths never cross the JS boundary. */
internal class NativePdfStore @JvmOverloads constructor(context: Context, private val idleLimitMs: Long = 60_000L) {
    private val app = context.applicationContext
    private val resolver = app.contentResolver
    private val registry by lazy { app.getSharedPreferences("moxu-pdf-sources", Context.MODE_PRIVATE) }
    private val directory by lazy { File(app.filesDir, "pdf-sources").also { it.mkdirs() } }
    private val staging by lazy {
        File(directory, "staging").also { dir ->
            dir.mkdirs()
            val stale = System.currentTimeMillis() - 86400000L
            dir.listFiles()?.filter { it.isFile && it.name.endsWith(".tmp") && it.lastModified() < stale }?.forEach { it.delete() }
        }
    }
    // Both paths are in filesDir. Only count bytes currently writable by the
    // app. A provider import must not evict other apps' caches to make room.
    private val availableBytes: Long get() = directory.usableSpace
    private data class Upload(val writer: ExportStaging, val name: String)
    private data class PendingPick(val file: File, val metadata: JSONObject)
    // Only this WebView may read its unvalidated picks. Their .part files are
    // reclaimed by cleanInterruptedImports if the process dies during parsing.
    private val picked = mutableMapOf<String, PendingPick>()
    private val uploads = mutableMapOf<String, Upload>()
    private val imports = mutableSetOf<CancellationSignal>()
    private val recent = mutableSetOf<String>()
    @Volatile private var closed = false
    companion object {
        const val APP_ORIGIN = "https://appassets.androidplatform.net"
        const val PDF_PREFIX = "/local-pdf/"
        private val uuid = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
        private val registryLock = Any()
        // Do not collect publications still owned by any live activity in this process.
        private val processId = UUID.randomUUID().toString()
        private const val PENDING = "pendingProcess"
        private const val READ = Intent.FLAG_GRANT_READ_URI_PERMISSION
        private const val MIB = 1048576L
    }

    private class Opened(val input: FileInputStream, val offset: Long, val size: Long) : java.io.Closeable {
        fun seek(at: Long): FileInputStream {
            input.channel.position(Math.addExact(offset, at))
            return input
        }
        override fun close() = input.close()
    }

    /** WebView checks available() and skips the HTTP range offset before reading our already-positioned slice. */
    private class WebViewSlice(body: InputStream, private var prefix: Long) : FilterInputStream(body) {
        override fun available(): Int {
            val bytes = prefix + super.available()
            // Chromium treats zero as unknown. Clamping would reject valid offsets above 2 GiB.
            return if (bytes <= Int.MAX_VALUE) bytes.toInt() else 0
        }

        override fun skip(n: Long): Long {
            if (prefix == 0L) return super.skip(n)
            val consumed = n.coerceIn(0L, minOf(prefix, Int.MAX_VALUE.toLong()))
            prefix -= consumed
            return consumed
        }
    }

    private fun provider(uri: Uri): Opened {
        val asset = resolver.openAssetFileDescriptor(uri, "r") ?: throw IOException("无法打开原 PDF")
        try {
            val pfd = asset.parcelFileDescriptor
            val start = asset.startOffset
            val size = if (asset.declaredLength != AssetFileDescriptor.UNKNOWN_LENGTH) asset.declaredLength
                       else Os.lseek(pfd.fileDescriptor, 0, OsConstants.SEEK_END) - start
            check(size > 0 && start >= 0 && start <= Long.MAX_VALUE - size)
            // A reported length alone does not make a provider pipe seekable.
            Os.lseek(pfd.fileDescriptor, start, OsConstants.SEEK_SET)
            return Opened(ParcelFileDescriptor.AutoCloseInputStream(pfd), start, size)
        } catch (failure: Exception) {
            asset.close()
            throw IOException("原 PDF 不支持随机读取", failure)
        }
    }

    private data class Metadata(val name: String = "文档.pdf", val size: Long = AssetFileDescriptor.UNKNOWN_LENGTH)

    private fun metadata(uri: Uri, signal: CancellationSignal): Metadata = try {
        val columns = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        resolver.query(uri, columns, null, null, null, signal)?.use { cursor ->
            if (!cursor.moveToFirst()) return@use null
            val name = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            val size = cursor.getColumnIndex(OpenableColumns.SIZE)
            val reported = if (size >= 0 && !cursor.isNull(size)) cursor.getLong(size) else 0L
            Metadata((if (name >= 0) cursor.getString(name) else null) ?: "文档.pdf",
                reported.takeIf { it > 0 } ?: AssetFileDescriptor.UNKNOWN_LENGTH)
        } ?: Metadata()
    } catch (_: RuntimeException) { Metadata() }

    private fun descriptor(id: String, row: JSONObject) = JSONObject()
        .put("kind", "native-pdf").put("storage", "native").put("fileId", id)
        .put("name", row.getString("name")).put("size", row.getLong("size")).put("type", "application/pdf")

    private fun details(name: String, size: Long): JSONObject {
        if (closed) throw IOException("文档页面已关闭")
        check(size in 1..9007199254740991L)
        return JSONObject().put("name", name.take(512).ifBlank { "文档.pdf" }).put("size", size)
    }

    private fun record(id: String, row: JSONObject) {
        if (!registry.edit().putString(id, row.toString()).commit()) {
            // A failed SharedPreferences disk write has already changed its in-memory map.
            val rolledBack = registry.edit().remove(id).commit()
            val failure = if (availableBytes == 0L) InsufficientSpace(0, 0) else RegistrationFailed()
            if (!rolledBack) failure.addSuppressed(IOException("无法持久化 PDF 登记回滚"))
            throw failure
        }
        recent.add(id)
    }

    class RegistrationFailed : IOException("无法登记 PDF 副本，请检查本机剩余空间后重试。")
    class ReadTimeout : InterruptedIOException("读取 PDF 超时，请检查文件是否可用后重试。")

    class InsufficientSpace(required: Long, available: Long) : IOException(
        if (required > 0L) "本机空间不足，PDF 副本需要约 " + (1 + (required - 1) / MIB) +
            " MiB，可用 " + available / MIB + " MiB。请释放空间后重试。"
        else "本机空间不足，无法保存 PDF 副本。请释放空间后重试。"
    )

    fun cleanInterruptedImports() = ExportStaging.cleanInterrupted(File(app.filesDir, "pdf-sources/staging"))

    private fun copy(asset: AssetFileDescriptor, temp: File, expected: Long): Long {
        // A pipe can stay open forever after its last write. Bound the wait without
        // racing a close on another thread or polling regular files for each chunk.
        val pipe = if (asset.parcelFileDescriptor.statSize >= 0) null else arrayOf(StructPollfd().apply {
            fd = asset.fileDescriptor
            events = OsConstants.POLLIN.toShort()
        })
        val declared = asset.declaredLength
        return asset.createInputStream().use { input ->
            FileOutputStream(temp).use { output ->
                val buffer = ByteArray(65536)
                var bytes = 0L
                var progress = SystemClock.uptimeMillis()
                while (!closed && (declared < 0 || bytes < declared)) {
                    if (pipe != null) {
                        // Only idle time is bounded. A large transfer that keeps
                        // delivering data can run for as long as it needs.
                        val remaining = idleLimitMs - (SystemClock.uptimeMillis() - progress)
                        if (remaining <= 0) throw ReadTimeout()
                        try { if (Os.poll(pipe, minOf(remaining, 200L).toInt()) == 0) continue }
                        catch (failure: ErrnoException) {
                            if (failure.errno == OsConstants.EINTR) continue
                            throw IOException("无法读取原 PDF", failure)
                        }
                    }
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count == 0 || (expected >= 0 && count > expected - bytes)) throw IOException("PDF 文件不完整")
                    output.write(buffer, 0, count)
                    bytes += count
                    if (pipe != null) progress = SystemClock.uptimeMillis()
                }
                if (closed) throw IOException("文档页面已关闭")
                if (bytes <= 0 || (expected >= 0 && bytes != expected)) throw IOException("PDF 文件不完整")
                output.fd.sync()
                bytes
            }
        }
    }

    /** Read the selected slice once. Only legacy records rely on persisted SAF grants. */
    @Throws(IOException::class)
    fun stagePicked(uri: Uri): JSONObject {
        require(uri.scheme == "content" && !uri.authority.isNullOrEmpty())
        val id = UUID.randomUUID().toString()
        val signal = CancellationSignal()
        synchronized(this) {
            if (closed) throw IOException("文档页面已关闭")
            imports.add(signal)
        }
        var expected = AssetFileDescriptor.UNKNOWN_LENGTH
        var partial: File? = null
        try {
            val info = metadata(uri, signal)
            if (closed) throw IOException("文档页面已关闭")
            val size = resolver.openAssetFileDescriptor(uri, "r", signal)?.use { asset ->
                // The descriptor may expose a slice of a larger file. Only use SIZE for unknown lengths.
                expected = asset.length.takeIf { it >= 0 } ?: info.size
                val available = availableBytes
                if (expected > available) throw InsufficientSpace(expected, available)
                val temp = ExportStaging.beginFile(staging).also { partial = it }
                copy(asset, temp, expected)
            } ?: throw IOException("无法读取原 PDF")
            return synchronized(registryLock) {
                val row = details(info.name, size)
                val result = descriptor(id, row).put("pendingImport", true)
                picked[id] = PendingPick(checkNotNull(partial), row)
                partial = null
                result
            }
        } catch (failure: IOException) {
            // Space can run out after the initial check, or the stream may have no declared length.
            if (generateSequence<Throwable>(failure) { it.cause }.any {
                    it is ErrnoException && (it.errno == OsConstants.ENOSPC || it.errno == OsConstants.EDQUOT)
                }) {
                partial?.delete()
                throw InsufficientSpace(expected, availableBytes)
            }
            if (partial != null && availableBytes == 0L) throw InsufficientSpace(0, 0)
            throw failure
        } finally {
            partial?.delete()
            synchronized(this) { imports.remove(signal) }
        }
    }

    @Throws(IOException::class)
    fun confirmPicked(id: String) = synchronized(registryLock) {
        val pick = picked.remove(id) ?: throw IOException("PDF 暂存副本不可用")
        try { publish(pick.file, id, pick.metadata) } finally { pick.file.delete() }
    }

    private fun publish(temp: File, id: String, row: JSONObject) = synchronized(registryLock) {
        if (closed) throw IOException("文档页面已关闭")
        val target = File(directory, "$id.pdf")
        if (temp.length() != row.getLong("size") || target.exists()) throw IOException("无法保存 PDF 副本")
        // Commit intent before rename, closing the crash gap on either side of it.
        record(id, row.put(PENDING, processId))
        if (!temp.renameTo(target)) {
            recent.remove(id)
            if (!registry.edit().remove(id).commit()) throw RegistrationFailed()
            throw IOException("无法保存 PDF 副本")
        }
    }

    fun interruptedImports(): String = synchronized(registryLock) {
        val pending = org.json.JSONArray()
        registry.all.forEach { (id, value) ->
            if (uuid.matches(id) && value is String) {
                val row = runCatching { JSONObject(value) }.getOrNull() ?: return@forEach
                if (row.has(PENDING) && row.optString(PENDING) != processId && !row.has("uri")) pending.put(id)
            }
        }
        pending.toString()
    }

    fun settleImport(id: String, keep: Boolean): Boolean = synchronized(registryLock) {
        if (!uuid.matches(id)) return false
        val row = registry.getString(id, null)?.let(::JSONObject) ?: return false
        if (!row.has(PENDING) || row.has("uri")) return keep
        if (!keep) {
            if (row.optString(PENDING) == processId) return false
            val file = File(directory, "$id.pdf")
            // Keep the recovery marker if disk cleanup failed.
            if (file.exists() && !file.delete()) return false
            return registry.edit().remove(id).commit()
        }
        row.remove(PENDING)
        recent.remove(id)
        registry.edit().putString(id, row.toString()).commit()
    }

    @Synchronized fun beginImport(name: String, size: Long): String {
        if (closed || size !in 1..9007199254740991L || uploads.size >= 4 || size > availableBytes) return ""
        val id = UUID.randomUUID().toString()
        val stage = ExportStaging()
        return try { stage.begin(staging, size); uploads[id] = Upload(stage, name.take(512)); id }
        catch (_: Exception) { stage.abort(); "" }
    }
    @Synchronized fun writeImport(id: String, base64: String): Boolean {
        val stage = uploads[id]?.writer ?: return false
        return try { stage.append(base64); true } catch (_: Exception) { cancelImport(id); false }
    }
    @Synchronized fun finishImport(id: String): Boolean {
        val job = uploads.remove(id) ?: return false
        return try {
            val temp = job.writer.finish()
            try {
                RandomAccessFile(temp, "rw").use { it.fd.sync() }
                publish(temp, id, details(job.name, temp.length()))
                true
            } finally { temp.delete() }
        } catch (_: Exception) { job.writer.abort(); false }
    }
    @Synchronized fun cancelImport(id: String) { uploads.remove(id)?.writer?.abort() }
    private fun release(uri: Uri) {
        try { resolver.releasePersistableUriPermission(uri, READ) } catch (_: RuntimeException) {}
    }
    /** Only roll back sources created by this WebView session, e.g. pdf.js rejected an import. */
    fun discard(id: String): Boolean = synchronized(registryLock) {
        if (!recent.contains(id) && !picked.containsKey(id)) return false
        removeStored(id)
    }

    fun removeStored(id: String): Boolean = synchronized(registryLock) {
        if (!uuid.matches(id)) return false
        picked.remove(id)?.let { return !it.file.exists() || it.file.delete() }
        val row = registry.getString(id, null)?.let(::JSONObject)
        val ownedFile = File(directory, "$id.pdf")
        if (row == null) return !ownedFile.exists() || ownedFile.delete()
        val uri = row.optString("uri", "")
        val lastOwned = uri.isNotEmpty() && registry.getBoolean("grant:$uri", false) &&
            registry.all.none { (key, value) ->
                key != id && uuid.matches(key) && value is String && JSONObject(value).optString("uri") == uri
            }
        val edit = registry.edit().remove(id)
        if (lastOwned) edit.remove("grant:$uri")
        if (!edit.commit()) return false
        recent.remove(id)
        if (lastOwned) release(Uri.parse(uri))
        uri.isNotEmpty() || !ownedFile.exists() || ownedFile.delete()
    }

    fun respond(request: WebResourceRequest): WebResourceResponse {
        val uri = request.url
        val headers = request.requestHeaders.entries.associate { it.key.lowercase(java.util.Locale.ROOT) to it.value }
        val origin = headers["origin"]
        val referer = headers["referer"]?.let(Uri::parse)
        // Same-origin GETs can omit Origin and Referer. The activity rejects all external documents.
        val trusted = (origin == null || origin == APP_ORIGIN) &&
            (referer == null || (referer.scheme == "https" && referer.encodedAuthority == "appassets.androidplatform.net")) &&
            headers["sec-fetch-site"] !in setOf("cross-site", "same-site")
        val cors = mutableMapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff",
            "Cross-Origin-Resource-Policy" to "same-origin", "Vary" to "Origin")
        fun empty(code: Int, reason: String) = WebResourceResponse("text/plain", "UTF-8", code, reason,
            cors + ("Content-Length" to "0"), null)
        if (!trusted || request.isForMainFrame || uri.scheme != "https" || uri.encodedAuthority != "appassets.androidplatform.net") {
            return empty(403, "Forbidden")
        }
        cors["Access-Control-Allow-Origin"] = APP_ORIGIN
        cors["Access-Control-Expose-Headers"] = "Content-Length, Content-Range, Accept-Ranges"
        val id = uri.encodedPath?.removePrefix(PDF_PREFIX) ?: ""
        if (uri.encodedPath != PDF_PREFIX + id || !uuid.matches(id) || uri.encodedQuery != null) return empty(404, "Not Found")
        if (request.method == "OPTIONS") {
            val method = headers["access-control-request-method"]
            val requested = headers["access-control-request-headers"].orEmpty().split(',').map { it.trim() }
            if (method !in listOf("GET", "HEAD") || requested.any { it.isNotEmpty() && !it.equals("range", true) }) {
                return empty(403, "Forbidden")
            }
            cors["Access-Control-Allow-Methods"] = "GET, HEAD, OPTIONS"
            cors["Access-Control-Allow-Headers"] = "Range"
            return empty(204, "No Content")
        }
        return try {
            // Open a local descriptor under the same lock as the promotion rename.
            // Never hold that lock across a call to an external document provider.
            val (row, local) = synchronized(registryLock) {
                val pick = picked[id]
                val entry = pick?.metadata ?: registry.getString(id, null)?.let(::JSONObject)
                    ?: return empty(404, "Not Found")
                val opened = if (entry.optString("uri", "").isNotEmpty()) null else {
                    val input = FileInputStream(pick?.file ?: File(directory, "$id.pdf"))
                    try { Opened(input, 0, input.channel.size()) } catch (e: Exception) { input.close(); throw e }
                }
                entry to opened
            }
            val file = local ?: provider(Uri.parse(row.getString("uri")))
            var delivered = false
            try {
                if (file.size != row.getLong("size")) return empty(410, "Gone")
                var start = 0L
                val reply = PdfRange.serve(request.method, headers["range"], file.size) { at ->
                    start = at
                    file.seek(at)
                }
                val hasBody = request.method == "GET" && reply.status in listOf(200, 206)
                // A null stream lets WebView deliver HEAD/error headers without seeking or synthesizing Content-Length.
                val body = if (!hasBody) null else if (start == 0L) reply.body else WebViewSlice(reply.body, start)
                val responseHeaders = if (hasBody) reply.headers - "Content-Length" else reply.headers
                val response = WebResourceResponse("application/pdf", null, reply.status, reply.reason,
                    responseHeaders + cors, body)
                delivered = hasBody
                response
            } finally { if (!delivered) file.close() }
        } catch (_: Exception) { empty(410, "Gone") }
    }

    @Synchronized fun close() {
        closed = true
        imports.forEach { it.cancel() }
        imports.clear()
        uploads.values.forEach { it.writer.abort() }; uploads.clear()
        synchronized(registryLock) {
            picked.values.forEach { it.file.delete() }
            picked.clear()
            recent.clear()
        }
    }
}
