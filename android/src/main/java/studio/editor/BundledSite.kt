package studio.editor

import android.content.Intent
import android.net.Uri
import android.webkit.MimeTypeMap
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.net.toUri
import java.io.ByteArrayInputStream
import java.io.FileNotFoundException

/** The editor lives in the APK. Only Zaroor uses its public origin for RSVP calls and links. */
internal class BundledSite(private val context: StudioActivity) : WebViewClient() {
    private val home = BuildConfig.HOME.toUri()
    val origin = "https://${home.authority}"
    fun trusted(uri: Uri) = uri.scheme == "https" && uri.authority == home.authority

    override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
        (view.parent as? android.view.ViewGroup)?.removeView(view)
        context.lostRenderer()
        return true
    }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val url = request.url
        if (!request.isForMainFrame) return true
        if (trusted(url) && !url.path.orEmpty().startsWith("/api/")) return false
        if (request.hasGesture() && url.scheme in setOf("https", "mailto")) {
            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, url)) }
        }
        return true
    }

    private fun missing() = WebResourceResponse("text/plain", "utf-8", 404, "Missing", emptyMap(),
        ByteArrayInputStream(byteArrayOf()))

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val uri = request.url
        if (!trusted(uri)) return if (request.isForMainFrame) missing() else null
        val path = uri.path.orEmpty()
        if (path.startsWith("/api/") && home.host != "appassets.androidplatform.net" && !request.isForMainFrame) return null
        if (uri.pathSegments.any { it == ".." || it == "." } || '\\' in path) return missing()
        val file = "site" + when {
            path.endsWith("/") -> path + "index.html"
            '.' !in path.substringAfterLast('/') -> "$path/index.html"
            else -> path
        }
        val ext = file.substringAfterLast('.')
        val type = when (ext) {
            "mjs", "js" -> "text/javascript"
            "wasm" -> "application/wasm"
            "webmanifest" -> "application/manifest+json"
            "woff2" -> "font/woff2"
            "webp" -> "image/webp"
            "svg" -> "image/svg+xml"
            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
        }
        return try {
            val input = context.assets.open(file)
            val headers = mutableMapOf("X-Content-Type-Options" to "nosniff", "Cache-Control" to "no-store")
            if (type == "text/html") {
                headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob: https:; object-src 'none'; frame-src 'none'; base-uri 'self'"
            }
            WebResourceResponse(type, if (type.startsWith("text/")) "utf-8" else null, 200, "OK", headers, input)
        } catch (_: FileNotFoundException) {
            missing()
        }
    }
}
