package app.moxu.notebook

import android.net.Uri
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognition
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModel
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModelIdentifier
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizer
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizerOptions
import com.google.mlkit.vision.digitalink.recognition.Ink
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.Closeable

class InkBridge(private val web: WebView) : Closeable {
    private val lifecycle = SupervisorJob()
    private val scope = CoroutineScope(lifecycle + Dispatchers.Default)
    private val clients = mutableMapOf<String, DigitalInkRecognizer>()
    init {
        lifecycle.invokeOnCompletion {
            clients.values.forEach { it.close() }
            clients.clear()
        }
    }
    private val mutex = Mutex()
    private val manager by lazy { RemoteModelManager.getInstance() }
    private val requestId = Regex("[a-zA-Z0-9-]{1,64}")

    // Only the packaged application's main document can initiate jobs and receive results.
    private fun trustedPage(): Boolean {
        val url = Uri.parse(web.url ?: return false)
        return NativePrivacy.accepted(web.context) && url.scheme == "https" && url.host == "appassets.androidplatform.net" &&
                url.port == -1 && url.encodedPath == "/assets/web/index.html"
    }

    @JavascriptInterface
    fun request(id: String, action: String, language: String, payload: String) {
        if (!requestId.matches(id)) return
        scope.launch {
            if (!withContext(Dispatchers.Main.immediate) { trustedPage() }) return@launch
            val answer = try {
                mutex.withLock { perform(action, language, payload) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("message", e.localizedMessage ?: "无法完成识别")
            }
            withContext(Dispatchers.Main.immediate) {
                if (trustedPage()) {
                    val js = "window.moxuInkResult?.(" + JSONObject.quote(id) + "," + answer.toString() + ")"
                    web.evaluateJavascript(js, null)
                }
            }
        }
    }

    private suspend fun perform(action: String, language: String, payload: String): JSONObject {
        val tag = when (language) {
            "en-US", "math" -> "en-US"
            "zh-Hani-CN" -> language
            else -> error("请选择受支持的语言")
        }
        require(action == "download" || action == "recognize") { "未知识别操作" }
        InkSdkStartup.activate(web.context)
        val identifier = DigitalInkRecognitionModelIdentifier.fromLanguageTag(tag) ?: error("设备没有匹配的语言模型")
        val model = DigitalInkRecognitionModel.builder(identifier).build()
        val result = JSONObject().put("ok", true)
        if (action == "download") {
            if (!manager.isModelDownloaded(model).await()) {
                manager.download(model, DownloadConditions.Builder().build()).await()
            }
            return result
        }
        require(action == "recognize") { "未知识别操作" }
        if (!manager.isModelDownloaded(model).await()) return JSONObject().put("ok", false)
            .put("code", "MODEL_MISSING").put("message", "请先点击「下载离线模型」，准备完成后即可离线识别")
        val strokes = readStrokes(payload)
        val recognizer = clients.getOrPut(tag) {
            DigitalInkRecognition.getClient(DigitalInkRecognizerOptions.builder(model).build())
        }
        val text = if (language == "math") formula(strokes, recognizer, 0) else readText(strokes, recognizer)
        return result.put("text", text)
    }

    private class Stroke(val ink: Ink.Stroke, val l: Float, val t: Float, val r: Float, val b: Float) {
        val midX get() = (l + r) / 2
    }

    private fun readStrokes(payload: String): List<Stroke> {
        require(payload.length <= 6_500_000) { "笔迹过大，请缩小选区" }
        val rows = JSONArray(payload)
        require(rows.length() in 1..2048) { "选区笔画数超出范围" }
        var total = 0
        var lastTime = 0L
        return List(rows.length()) { row ->
            val points = rows.getJSONObject(row).getJSONArray("points")
            total += points.length()
            require(points.length() > 0 && total <= 65000) { "请缩小识别范围" }
            val builder = Ink.Stroke.builder()
            var l = Float.POSITIVE_INFINITY; var t = l
            var r = -l; var b = r
            for (index in 0 until points.length()) {
                val p = points.getJSONArray(index)
                val x = p.getDouble(0).toFloat()
                val y = p.getDouble(1).toFloat()
                require(x.isFinite() && y.isFinite()) { "笔迹坐标无效" }
                lastTime = maxOf(lastTime, p.getLong(2))
                builder.addPoint(Ink.Point.create(x, y, lastTime))
                l = minOf(l, x); r = maxOf(r, x); t = minOf(t, y); b = maxOf(b, y)
            }
            Stroke(builder.build(), l, t, r, b)
        }
    }

    private suspend fun readText(strokes: List<Stroke>, recognizer: DigitalInkRecognizer): String {
        val builder = Ink.builder()
        strokes.forEach { builder.addStroke(it.ink) }
        return recognizer.recognize(builder.build()).await().candidates.firstOrNull()?.text?.trim().orEmpty()
    }

    // Local two-dimensional layout for an isolated fraction or a trailing superscript.
    // The language model reads the one-dimensional groups in their original temporal order.
    private suspend fun formula(strokes: List<Stroke>, recognizer: DigitalInkRecognizer, depth: Int): String {
        if (depth >= 3 || strokes.size < 2) return readText(strokes, recognizer)
        val left = strokes.minOf { it.l }; val right = strokes.maxOf { it.r }
        val top = strokes.minOf { it.t }; val bottom = strokes.maxOf { it.b }
        val width = (right - left).coerceAtLeast(1f)
        val height = (bottom - top).coerceAtLeast(1f)
        val bar = strokes.filter { it.r - it.l >= width * .68f && it.b - it.t < (it.r - it.l) * .105f }
            .sortedByDescending { it.r - it.l }
            .firstOrNull { bar ->
                val others = strokes.filter { it !== bar }
                others.all { it.midX >= bar.l - width * .05f && it.midX <= bar.r + width * .05f &&
                        (it.b < bar.t || it.t > bar.b) } &&
                        others.any { it.b < bar.t } && others.any { it.t > bar.b }
            }
        if (bar != null) {
            val numerator = formula(strokes.filter { it.b < bar.t }, recognizer, depth + 1)
            val denominator = formula(strokes.filter { it.t > bar.b }, recognizer, depth + 1)
            if (numerator.isNotEmpty() && denominator.isNotEmpty()) return "\\frac{" + numerator + "}{" + denominator + "}"
        }
        val exponent = strokes.filter { it.b < top + height * .5f && it.b - it.t < height * .48f }
        val base = strokes.filter { it !in exponent }
        if (base.isNotEmpty() && exponent.isNotEmpty() &&
            exponent.minOf { it.l } >= base.maxOf { it.r } - width * .08f) {
            val root = readText(base, recognizer); val power = readText(exponent, recognizer)
            if (root.isNotEmpty() && power.isNotEmpty()) return root + "^{" + power + "}"
        }
        return readText(strokes, recognizer)
    }

    override fun close() { scope.cancel() }
}
