package studio.editor

import android.app.Dialog
import android.content.DialogInterface
import android.graphics.Color
import android.graphics.Typeface
import androidx.core.graphics.drawable.toDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.content.res.ColorStateList
import android.view.Gravity
import android.view.View
import android.view.Window
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat

/** All editor prompts use the same typography, branded surface and action layout. */
internal class StudioCard(private val host: StudioActivity) {
    private val surface = host.getColor(R.color.studio_surface)
    private val accent = host.getColor(R.color.studio_accent)
    private val ink = if (ColorUtils.calculateLuminance(surface) < 0.5) Color.WHITE else Color.rgb(32, 29, 32)
    private fun dp(n: Int) = (host.resources.displayMetrics.density * n).toInt()
    private fun shape(color: Int, radius: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radius).toFloat()
    }
    private val dialog = Dialog(host)
    private var heading = ""
    private var message = ""
    private var content: View? = null
    private var saved = false
    private var secondary: Button? = null
    lateinit var primary: Button
        private set

    fun setTitle(text: String) = apply { heading = text }
    fun setMessage(text: String) = apply { message = text }
    fun setView(view: View) = apply { content = view }
    fun savedFile(name: String) = apply { saved = true; heading = "Saved to your device"; message = name }
    fun setCancelable(value: Boolean) = apply { dialog.setCancelable(value) }
    fun setOnDismissListener(listener: DialogInterface.OnDismissListener) = apply { dialog.setOnDismissListener(listener) }
    fun setOnCancelListener(listener: DialogInterface.OnCancelListener) = apply { dialog.setOnCancelListener(listener) }

    private fun action(label: String, main: Boolean, listener: DialogInterface.OnClickListener?) =
        Button(host, null, 0).apply {
            text = label
            isAllCaps = false
            textSize = 15f
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            setTextColor(if (main) surface else accent)
            minHeight = dp(50)
            minWidth = 0
            setPadding(dp(10), dp(12), dp(10), dp(12))
            gravity = Gravity.CENTER
            background = RippleDrawable(ColorStateList.valueOf(ColorUtils.setAlphaComponent(ink, 40)),
                shape(if (main) accent else ColorUtils.blendARGB(surface, accent, 0.10f), 16), null)
            setOnClickListener {
                dialog.dismiss()
                listener?.onClick(dialog, if (main) DialogInterface.BUTTON_POSITIVE else DialogInterface.BUTTON_NEGATIVE)
            }
        }

    fun setPositiveButton(label: String, listener: DialogInterface.OnClickListener?) = apply {
        primary = action(label, true, listener)
    }
    fun setNegativeButton(label: String, listener: DialogInterface.OnClickListener?) = apply {
        secondary = action(label, false, listener)
    }

    fun show(): Dialog {
        val width = minOf(host.resources.displayMetrics.widthPixels - dp(24), dp(460))
        val body = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, dp(24), 0, dp(22))
        }
        val icon = ImageView(host).apply {
            if (saved) {
                background = shape(ColorUtils.blendARGB(surface, accent, 0.12f), 20)
                setImageResource(R.drawable.studio_check)
                setPadding(dp(12), dp(12), dp(12), dp(12))
            } else {
                setImageResource(R.drawable.icon)
                background = shape(surface, 14)
                clipToOutline = true
            }
        }
        val side = dp(if (saved) 56 else 40)
        body.addView(icon, side, side)
        fun line(value: String, title: Boolean) {
            body.addView(TextView(host).apply {
                text = value
                textSize = if (title) 22f else 15f
                gravity = Gravity.CENTER
                if (title) {
                    typeface = Typeface.create("sans-serif", Typeface.BOLD)
                    letterSpacing = -0.025f
                    ViewCompat.setAccessibilityHeading(this, true)
                }
                setLineSpacing(dp(2).toFloat(), 1f)
                setTextColor(if (title) ink else ColorUtils.blendARGB(surface, ink, 0.76f))
                setPadding(dp(24), dp(if (title) 16 else 8), dp(24), 0)
            }, -1, -2)
        }
        if (heading.isNotBlank()) line(heading, true)
        line(message, false)
        if (!saved) content?.let { body.addView(it, -1, -2) }

        val row = LinearLayout(host).apply { setPadding(dp(20), dp(22), dp(20), 0) }
        val actions = listOfNotNull(secondary, if (::primary.isInitialized) primary else null)
        val stack = actions.any { it.paint.measureText(it.text.toString()) + dp(28) > (width - dp(50)) / actions.size }
        row.orientation = if (stack) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
        actions.forEachIndexed { i, button ->
            val params = if (stack) LinearLayout.LayoutParams(-1, -2) else LinearLayout.LayoutParams(0, -2, 1f)
            if (i > 0) {
                if (stack) params.topMargin = dp(10) else params.marginStart = dp(10)
            }
            row.addView(button, params)
        }
        body.addView(row, -1, -2)
        if (saved) content?.let { body.addView(it, LinearLayout.LayoutParams(-1, -2).apply {
            topMargin = dp(18)
        }) }
        val scroll = ScrollView(host).apply {
            background = shape(surface, 28)
            clipToOutline = true
            isVerticalScrollBarEnabled = false
            addView(body, -1, -2)
        }
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        dialog.setContentView(scroll)
        dialog.window?.apply {
            setBackgroundDrawable(Color.TRANSPARENT.toDrawable())
            setDimAmount(0.58f)
        }
        dialog.show()
        dialog.window?.setLayout(width, -2)
        return dialog
    }
}
