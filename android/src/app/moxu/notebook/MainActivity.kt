package app.moxu.notebook

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowManager
import android.widget.FrameLayout
import android.webkit.MimeTypeMap
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.webkit.WebViewAssetLoader
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.ByteArrayInputStream
import java.util.UUID

class MainActivity : NotebookActivity() {
    private var mirror: NativeMirror? = null
    private var sync: MoxuSyncBridge? = null
    private var checkingBack = false
    private var backGeneration = 0L
    private var lastShelfBack: Long? = null

    // The native PDF importer copies from the temporary read grant before returning a file ID.
    private val pdfPicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> pdfSelected(uri) }
    private val singlePicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        filesSelected(uri?.let { arrayOf(it) })
    }
    private val multiPicker = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        filesSelected(uris.takeIf { it.isNotEmpty() }?.toTypedArray())
    }

    override fun selectPdf() { pdfPicker.launch(arrayOf("application/pdf")) }
    override fun selectFiles(multiple: Boolean, types: Array<String>?) {
        val accepted = types.orEmpty().flatMap { it.split(',') }.map { it.trim() }.map {
            if (it.startsWith('.')) MimeTypeMap.getSingleton().getMimeTypeFromExtension(it.drop(1))
            else it.takeIf { mime -> '/' in mime }
        }
        val filters = if (accepted.isEmpty() || null in accepted) arrayOf("*/*")
                      else accepted.filterNotNull().distinct().toTypedArray()
        if (multiple) multiPicker.launch(filters) else singlePicker.launch(filters)
    }

    override fun onNotebookReady(view: WebView) {
        view.settings.setSupportZoom(false)
        view.settings.builtInZoomControls = false
        view.settings.displayZoomControls = false
        view.isVerticalScrollBarEnabled = false
        view.isHorizontalScrollBarEnabled = false
        view.overScrollMode = View.OVER_SCROLL_NEVER
        view.settings.cacheMode = WebSettings.LOAD_NO_CACHE
        view.settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        val viewport = FrameLayout(this)
        viewport.addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        ViewCompat.setOnApplyWindowInsetsListener(viewport) { host, insets ->
            val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            host.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            // The WebView already occupies the inset viewport. Passing the same insets to CSS would double-pad it.
            WindowInsetsCompat.CONSUMED
        }
        setContentView(viewport)
        ViewCompat.requestApplyInsets(viewport)
        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(applicationContext))
            .build()
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (trusted(uri)) {
                    if (request.isForMainFrame && legacyHome(uri)) { view.loadUrl(ENTRY); return true }
                    return request.isForMainFrame && uri.encodedPath != INDEX
                }
                if (request.isForMainFrame && request.hasGesture() && uri.scheme in setOf("https", "http")) {
                    try { startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)) }
                    catch (_: ActivityNotFoundException) { toast("设备未提供浏览器") }
                }
                return true
            }

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val uri = request.url
                if (!trusted(uri)) return failed(403, "Forbidden")
                val path = uri.encodedPath.orEmpty()
                val framed = request.requestHeaders.entries.any {
                    it.key.equals("Sec-Fetch-Dest", true) && it.value in setOf("frame", "iframe", "embed", "object")
                }
                if (framed || (!request.isForMainFrame && path.endsWith(".html"))) return failed(403, "Forbidden")
                if (path.startsWith(NativePdfStore.PDF_PREFIX)) return pdfStore.respond(request)
                if (request.method != "GET" && request.method != "HEAD") return failed(405, "Method Not Allowed")
                if (request.isForMainFrame && legacyHome(uri)) {
                    val html = """<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=$INDEX"><a href="$INDEX">打开墨序笔记</a>"""
                    return WebResourceResponse("text/html", "UTF-8", 200, "OK", assetHeaders(true),
                        ByteArrayInputStream(html.toByteArray(Charsets.UTF_8)))
                }
                if (!path.startsWith("/assets/web/") || (request.isForMainFrame && path != INDEX) ||
                    uri.pathSegments.any { it == "." || it == ".." || '/' in it || '\\' in it || '\u0000' in it }) {
                    return failed(404, "Not Found")
                }
                val response = assets.shouldInterceptRequest(uri) ?: return failed(404, "Not Found")
                if (response.data == null) return failed(404, "Not Found")
                if (request.isForMainFrame && path == INDEX && request.method == "GET") {
                    val nonce = UUID.randomUUID().toString()
                    val html = response.data.bufferedReader(Charsets.UTF_8).use { it.readText() }
                    val head = "<head>"
                    if (head !in html) return failed(500, "Invalid Entry")
                    // Relative URL resolution and the old IndexedDB origin are both kept intact.
                    val entry = html.replaceFirst(head, head + localBridges.bootstrap(nonce))
                    return WebResourceResponse("text/html", "UTF-8", 200, "OK", assetHeaders(true, nonce),
                        ByteArrayInputStream(entry.toByteArray(Charsets.UTF_8)))
                }
                when {
                    path.endsWith(".mjs") || path.endsWith(".js") -> response.mimeType = "text/javascript"
                    path.endsWith(".wasm") -> response.mimeType = "application/wasm"
                    path.endsWith(".webmanifest") -> response.mimeType = "application/manifest+json"
                }
                response.responseHeaders = response.responseHeaders.orEmpty() + assetHeaders(path.endsWith(".html"))
                if (request.method == "HEAD") {
                    response.data.close()
                    response.data = ByteArrayInputStream(byteArrayOf())
                }
                return response
            }
        }
        mirror = NativeMirror(this, view).also { addLocalBridge("MoxuMirror", it) }
        sync = MoxuSyncBridge(this, view).also { addLocalBridge("MoxuSyncBridge", it) }
        view.addJavascriptInterface(localBridges, "MoxuBootstrap")
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (checkingBack) return
                checkingBack = true
                val generation = backGeneration
                view.evaluateJavascript("typeof window.moxuHandleBack==='function'?window.moxuHandleBack():null") { result ->
                    if (generation != backGeneration) return@evaluateJavascript
                    checkingBack = false
                    if (isFinishing || isDestroyed || !lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) return@evaluateJavascript
                    if (result != "false") {
                        lastShelfBack = null
                        if (result != "true") toast("页面正在准备，请稍后再试")
                        return@evaluateJavascript
                    }
                    val now = SystemClock.elapsedRealtime()
                    val previous = lastShelfBack
                    if (previous != null && now - previous < 2000L) finish()
                    else { lastShelfBack = now; toast("再按一次退出墨序笔记") }
                }
            }
        })
        view.loadUrl(ENTRY)
    }

    private fun toast(text: String) { Toast.makeText(this, text, Toast.LENGTH_SHORT).show() }
    private fun resetShelfBack() {
        lastShelfBack = null
        backGeneration++ // Ignore any WebView reply requested before the interaction.
        checkingBack = false
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        // A system edge gesture can start in the WebView and end with ACTION_CANCEL.
        if (event.actionMasked == MotionEvent.ACTION_UP) resetShelfBack()
        return super.dispatchTouchEvent(event)
    }

    override fun onStop() { resetShelfBack(); super.onStop() }
    @Deprecated("SAF directory mirror uses a separately acknowledged tree result")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        mirror?.onResult(requestCode, resultCode, data)
    }
    override fun onDestroy() {
        sync?.close(); mirror?.close()
        super.onDestroy()
    }

    companion object {
        private const val INDEX = "/assets/web/index.html"
        private const val ENTRY = NativePdfStore.APP_ORIGIN + INDEX
        private fun trusted(uri: Uri) = uri.scheme == "https" && uri.encodedAuthority == WebViewAssetLoader.DEFAULT_DOMAIN
        private fun legacyHome(uri: Uri) = uri.encodedPath in setOf("/", "/index.html")
        private fun assetHeaders(html: Boolean, nonce: String? = null): Map<String, String> {
            val headers = mutableMapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff",
                "Referrer-Policy" to "same-origin")
            if (html) {
                val allowBootstrap = nonce?.let { " 'nonce-$it'" }.orEmpty()
                headers["Content-Security-Policy"] = "frame-src 'self'; object-src 'none'; base-uri 'self'; " +
                    "connect-src 'self' data: blob:; script-src 'self' 'wasm-unsafe-eval'$allowBootstrap; worker-src 'self' blob:"
            }
            return headers
        }
        private fun failed(code: Int, reason: String) = WebResourceResponse("text/plain", "UTF-8", code, reason,
            assetHeaders(false), ByteArrayInputStream(byteArrayOf()))
    }
}
