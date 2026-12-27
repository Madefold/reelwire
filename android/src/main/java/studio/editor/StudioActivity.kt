package studio.editor

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.*
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.android.material.dialog.MaterialAlertDialogBuilder

class StudioActivity : AppCompatActivity() {
    private val site = BundledSite(this)
    private val export = Export(this)
    private val ads = Sponsor(this)
    private lateinit var editor: WebView
    private var rendererGone = false
    private var files: ValueCallback<Array<Uri>>? = null
    private var capture: PermissionRequest? = null
    private val picker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        val result = it.data?.takeIf { _ -> it.resultCode == RESULT_OK }
        val uris = result?.let { intent ->
            val clip = intent.clipData
            val selected = if (clip == null) listOfNotNull(intent.data)
                else (0 until clip.itemCount).mapNotNull { index -> clip.getItemAt(index).uri }
            selected.filter { uri -> uri.scheme == "content" && uri.authority != null }
                .distinct().takeIf { list -> list.isNotEmpty() }?.toTypedArray()
        }
        files?.onReceiveValue(uris)
        files = null
    }
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val request = capture ?: return@registerForActivityResult
        capture = null
        if (it.isNotEmpty() && it.values.all { granted -> granted } && site.trusted(request.origin)) {
            request.grant(request.resources)
        } else request.deny()
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            if (files != null || !site.trusted(view.url.orEmpty().toUri())) return false
            val types = params.acceptTypes.flatMap { it.split(',') }.map { it.trim() }.filter { '/' in it }
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(types.singleOrNull() ?: "*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            if (types.size > 1) intent.putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
            files = callback
            try { picker.launch(intent) } catch (_: android.content.ActivityNotFoundException) {
                files = null
                callback.onReceiveValue(null)
            }
            return true
        }

        override fun onPermissionRequest(request: PermissionRequest) {
            if (!site.trusted(request.origin) || capture != null) return request.deny()
            val needed = request.resources.map {
                when (it) {
                    PermissionRequest.RESOURCE_VIDEO_CAPTURE -> Manifest.permission.CAMERA
                    PermissionRequest.RESOURCE_AUDIO_CAPTURE -> Manifest.permission.RECORD_AUDIO
                    else -> return request.deny()
                }
            }
            if (needed.isEmpty()) return request.deny()
            if (needed.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) return request.grant(request.resources)
            capture = request
            permissions.launch(needed.toTypedArray())
        }
        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (capture === request) capture = null
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val area = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(area.left, area.top, area.right, area.bottom)
            WindowInsetsCompat.CONSUMED
        }
        val pad = (resources.displayMetrics.density * 16).toInt()
        root.addView(LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(pad, 0, pad / 2, 0)
            addView(android.widget.ImageView(context).apply {
                setImageResource(R.drawable.icon)
                background = android.graphics.drawable.GradientDrawable().apply {
                    cornerRadius = pad * 0.42f
                    setColor(getColor(R.color.studio_surface))
                }
                clipToOutline = true
            }, pad * 3 / 2, pad * 3 / 2)
            addView(TextView(context).apply {
                textSize = 16f
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
                text = applicationInfo.loadLabel(packageManager)
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                setPadding(pad / 2, 0, 0, 0)
            }, LinearLayout.LayoutParams(0, -2, 1f))
            addView(com.google.android.material.button.MaterialButton(context, null,
                com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
                setText(R.string.privacy)
                strokeWidth = 0
                setIconResource(R.drawable.privacy)
                iconPadding = pad / 3
                minHeight = pad * 3
                setPadding(pad / 2, 0, pad / 2, 0)
                isAllCaps = false
                setOnClickListener { ads.preferences() }
            })
        })
        editor = WebView(this)
        root.addView(editor, LinearLayout.LayoutParams(-1, 0, 1f))
        root.addView(ads.shelf, LinearLayout.LayoutParams(-1, -2))
        setContentView(root)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
            editor.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }
            editor.webViewClient = site
            editor.webChromeClient = Chrome()
            WebViewCompat.addWebMessageListener(editor, "StudioPort", setOf(site.origin)) { _, message, origin, main, reply ->
                if (main && site.trusted(origin)) export.receive(message, reply)
            }
            WebViewCompat.addWebMessageListener(editor, "StudioBrowse", setOf(site.origin)) { _, message, origin, main, _ ->
                if (main && site.trusted(origin) && message.type == androidx.webkit.WebMessageCompat.TYPE_STRING)
                    ads.browse(message.data == "browse")
            }
            WebViewCompat.addDocumentStartJavaScript(editor,
                assets.open("export.js").bufferedReader().use { it.readText() }, setOf(site.origin))
        } else {
            MaterialAlertDialogBuilder(this).setTitle("Update Android System WebView")
                .setMessage("Update Android System WebView and Chrome in Google Play to enable video editing and file export.")
                .setPositiveButton("Close") { _, _ -> finish() }.setOnCancelListener { finish() }.show()
            return
        }
        editor.loadUrl(BuildConfig.HOME)
        onBackPressedDispatcher.addCallback(this) {
            if (editor.canGoBack()) editor.goBack()
            else MaterialAlertDialogBuilder(this@StudioActivity).setTitle("Close the editor?")
                .setMessage("Save your work before leaving. An active export will stop.")
                .setNegativeButton("Keep editing", null).setPositiveButton("Close") { _, _ -> finish() }.show()
        }
        ads.start()
    }

    internal fun saved(name: String, type: String, uri: Uri) {
        if (isDestroyed || isFinishing) return
        val area = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val dialog = MaterialAlertDialogBuilder(this)
            .setBackgroundInsetStart(0).setBackgroundInsetEnd(0)
            .setTitle("Saved to your device")
            .setMessage(name).setView(area).setNegativeButton("Done", null)
            .setPositiveButton("Share") { _, _ ->
                val send = Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                send.clipData = ClipData.newRawUri(name, uri)
                try { startActivity(Intent.createChooser(send, "Share file")) }
                catch (_: android.content.ActivityNotFoundException) {
                    Toast.makeText(this, "No sharing app available", Toast.LENGTH_SHORT).show()
                }
            }.show()
        // The default Material margins leave less than 320dp on many phones.
        val width = resources.displayMetrics.widthPixels
        val density = resources.displayMetrics.density
        dialog.window?.setLayout(minOf(width - (24 * density).toInt(), (560 * density).toInt()),
            ViewGroup.LayoutParams.WRAP_CONTENT)
        ads.attach(area, dialog)
    }

    internal fun lostRenderer() {
        ads.browse(false)
        rendererGone = true
        export.cancel("Editor closed", notifyPage = false)
        if (isFinishing || isDestroyed) return
        MaterialAlertDialogBuilder(this).setTitle("The editor stopped")
            .setMessage("Unsaved edits may be lost. Reopen the editor to continue.")
            .setPositiveButton("Reopen") { _, _ -> recreate() }
            .setNegativeButton("Close") { _, _ -> finish() }
            .setCancelable(false).show()
    }

    override fun onPause() { if (!rendererGone) editor.onPause(); super.onPause() }
    override fun onResume() { super.onResume(); if (!rendererGone) editor.onResume() }
    override fun onDestroy() {
        ads.clear()
        export.close()
        files?.onReceiveValue(null)
        capture?.deny()
        (editor.parent as? ViewGroup)?.removeView(editor)
        editor.destroy()
        super.onDestroy()
    }
}
