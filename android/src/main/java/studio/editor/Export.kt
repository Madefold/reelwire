package studio.editor

import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.activity.result.contract.ActivityResultContracts
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.OutputStream
import java.util.concurrent.Executors

/** One user-selected destination, one acknowledged chunk at a time. No storage permissions. */
internal class Export(private val host: StudioActivity) {
    private val writer = Executors.newSingleThreadExecutor()
    private var pending: Job? = null
    private class Job(val name: String, val type: String, val size: Long, val reply: JavaScriptReplyProxy) {
        var uri: Uri? = null
        var output: OutputStream? = null
        var written = 0L
        var writing = false
    }

    private val picker = host.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val job = pending ?: return@registerForActivityResult
        val uri = result.data?.data
        if (result.resultCode != android.app.Activity.RESULT_OK || uri?.scheme != "content") {
            cancel("Save cancelled")
        } else {
            job.uri = uri
            write(job) {
                job.output = checkNotNull(host.contentResolver.openOutputStream(uri, "wt"))
            }
        }
    }

    private fun JavaScriptReplyProxy.respond(message: String) {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) postMessage(message)
    }

    fun receive(message: WebMessageCompat, reply: JavaScriptReplyProxy) {
        val job = pending
        if (job == null) {
            if (message.type != WebMessageCompat.TYPE_STRING || message.data == "abort") return
            try {
                val meta = JSONObject(message.data!!)
                val name = meta.getString("name").substringAfterLast('/').replace(Regex("[\\\\\\p{Cntrl}]"), "_")
                val size = meta.getLong("size")
                require(name.isNotBlank() && name.length <= 255 && size > 0)
                val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.').lowercase())
                    ?: meta.optString("type").takeIf { it.matches(Regex("[a-z]+/[a-zA-Z0-9.+-]+")) } ?: "application/octet-stream"
                pending = Job(name, type, size, reply)
                picker.launch(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(type).putExtra(Intent.EXTRA_TITLE, name))
            } catch (_: Exception) {
                pending = null
                reply.respond("Could not start saving")
            }
            return
        }
        if (message.type == WebMessageCompat.TYPE_STRING && message.data == "abort") return cancel("Save cancelled")
        if (job.writing || job.uri == null) return cancel("Save interrupted")
        if (message.type == WebMessageCompat.TYPE_ARRAY_BUFFER) {
            val bytes = message.arrayBuffer
            if (bytes.size !in 1..262144 || job.written + bytes.size > job.size) return cancel("Invalid export size")
            write(job) {
                checkNotNull(job.output).write(bytes)
                job.written += bytes.size
            }
        } else if (message.data == "finish" && job.written == job.size) {
            write(job, finish = true) { checkNotNull(job.output).close() }
        } else cancel("Incomplete export")
    }

    // The picker can rename the file, including when another file already exists.
    // Query on the writer thread. Missing provider metadata must not fail a completed save.
    private fun savedName(uri: Uri): String? = try {
        val column = OpenableColumns.DISPLAY_NAME
        host.contentResolver.query(uri, arrayOf(column), null, null, null)?.use { cursor ->
            val index = cursor.getColumnIndex(column)
            if (index >= 0 && cursor.moveToFirst()) cursor.getString(index)?.takeIf { it.isNotBlank() }
            else null
        }
    } catch (_: Exception) {
        null
    }

    private fun write(job: Job, finish: Boolean = false, action: () -> Unit) {
        job.writing = true
        writer.execute {
            val success = runCatching(action).isSuccess
            val displayName = if (finish && success) job.uri?.let(::savedName) else null
            host.runOnUiThread {
                if (pending !== job) return@runOnUiThread
                job.writing = false
                if (!success) return@runOnUiThread cancel("Could not save file. Check available storage.")
                if (finish) pending = null
                job.reply.respond("ok")
                if (finish) host.saved(displayName ?: job.name, job.type, checkNotNull(job.uri))
            }
        }
    }

    fun cancel(reason: String, notifyPage: Boolean = true) {
        val job = pending ?: return
        pending = null
        writer.execute { runCatching { job.output?.close() } }
        if (notifyPage) job.reply.respond(reason)
    }

    fun close() {
        cancel("Editor closed")
        writer.shutdown()
    }
}
