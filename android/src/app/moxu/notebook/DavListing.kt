package app.moxu.notebook

import android.util.Xml
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.xmlpull.v1.XmlPullParser
import java.io.InputStream
import java.io.OutputStream

/** Preserve the v1 collection on disk. Stream the XML, returning just direct commit names. */
internal object DavListing {
    private val commit = Regex("[0-9a-f]{64}\\.json")
    private const val DAV = "DAV:"

    fun writeIndex(input: InputStream, target: OutputStream, url: String) {
        val base = url.toHttpUrl()
        require(base.encodedPath.endsWith('/'))
        val parser = Xml.newPullParser()
        parser.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL, false)
        parser.setInput(input, null)
        var root = false
        var response = false
        var seenHref = false
        var href: StringBuilder? = null
        while (true) {
            when (parser.nextToken()) {
                XmlPullParser.END_DOCUMENT -> {
                    require(root && parser.depth == 0)
                    return
                }
                XmlPullParser.DOCDECL -> throw IllegalArgumentException("Unexpected document declaration")
                XmlPullParser.START_TAG -> {
                    require(parser.depth <= 128 && href == null)
                    when (parser.depth) {
                        1 -> {
                            require(!root && parser.name == "multistatus" && parser.namespace == DAV)
                            root = true
                        }
                        2 -> {
                            response = parser.namespace == DAV && parser.name == "response"
                            seenHref = false
                        }
                        3 -> if (response && !seenHref && parser.namespace == DAV && parser.name == "href") {
                            href = StringBuilder()
                            seenHref = true
                        }
                    }
                }
                XmlPullParser.CDSECT, XmlPullParser.TEXT, XmlPullParser.ENTITY_REF -> {
                    href?.let {
                        val part = requireNotNull(parser.text)
                        require(it.length + part.length <= 16384)
                        it.append(part)
                    }
                }
                XmlPullParser.END_TAG -> {
                    if (parser.depth != 3 || href == null) continue
                    val value = href.toString().trim()
                    href = null
                    val item = base.resolve(value) ?: continue
                    if (item.scheme != base.scheme || item.host != base.host || item.port != base.port ||
                        item.username.isNotEmpty() || item.password.isNotEmpty() ||
                        !item.encodedPath.startsWith(base.encodedPath)) continue
                    val name = item.encodedPath.removePrefix(base.encodedPath)
                    if (commit.matches(name)) target.write((name.dropLast(5) + "\n").toByteArray(Charsets.US_ASCII))
                }
            }
        }
    }
}
