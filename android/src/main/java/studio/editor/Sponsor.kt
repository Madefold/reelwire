package studio.editor

import android.app.Dialog
import android.content.Context
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.edit
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.ads.mobile.sdk.MobileAds
import com.google.android.libraries.ads.mobile.sdk.banner.AdSize
import com.google.android.libraries.ads.mobile.sdk.banner.AdView
import com.google.android.libraries.ads.mobile.sdk.banner.BannerAd
import com.google.android.libraries.ads.mobile.sdk.banner.BannerAdRequest
import com.google.android.libraries.ads.mobile.sdk.common.AdLoadCallback
import com.google.android.libraries.ads.mobile.sdk.common.LoadAdError
import com.google.android.libraries.ads.mobile.sdk.initialization.InitializationConfig
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.ump.ConsentInformation
import com.google.android.ump.ConsentRequestParameters
import com.google.android.ump.UserMessagingPlatform
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** No SDK calls for unknown ages or children. Never pass project or file metadata. */
internal class Sponsor(private val host: StudioActivity) {
    private companion object {
        val lock = Mutex()
        var initialized = false
    }

    private val settings by lazy { host.getSharedPreferences("privacy", Context.MODE_PRIVATE) }
    private val consent by lazy { UserMessagingPlatform.getConsentInformation(host) }
    private var adult = false
    private var ready = false
    private var busy = false

    fun start() {
        if (!settings.contains("restricted")) screen()
    }

    private fun screen() {
        val field = EditText(host).apply {
            hint = "Age in years"
            inputType = InputType.TYPE_CLASS_NUMBER
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            isSaveEnabled = false
        }
        val dialog = MaterialAlertDialogBuilder(host).setTitle("How old are you?")
            .setMessage("Your age helps choose privacy settings on this device. Your exact age stays unsaved. You can skip and use every editing tool.")
            .setView(field).setNegativeButton("Skip", null).setPositiveButton("Continue", null)
            .setOnDismissListener {
                if (!adult && !settings.contains("restricted")) settings.edit { putBoolean("restricted", false) }
            }.show()
        dialog.getButton(android.content.DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val age = field.text.toString().toIntOrNull()
            if (age == null || age !in 0..130) {
                field.error = "Enter your age in whole years"
                return@setOnClickListener
            }
            field.text.clear()
            adult = age >= 18
            settings.edit { if (adult) remove("restricted") else putBoolean("restricted", true) }
            dialog.dismiss()
            if (adult) refresh()
        }
    }

    private fun refresh() {
        if (!adult || busy) return
        busy = true
        ready = false
        consent.requestConsentInfoUpdate(host, ConsentRequestParameters.Builder().build(), {
            if (!host.isDestroyed && !host.isFinishing) {
                UserMessagingPlatform.loadAndShowConsentFormIfRequired(host) {
                    busy = false
                    ready = it == null && consent.canRequestAds()
                }
            }
        }, { busy = false })
    }

    fun preferences() {
        val text = if (adult) "A banner may appear after saving a file. Google may process your IP address, device IDs, ad interactions and diagnostics for advertising, measurement and fraud prevention. Your media is never sent to the ad service."
            else "Advertising is off. Editing and exporting are available without ads."
        val dialog = MaterialAlertDialogBuilder(host).setTitle("Privacy").setMessage(text)
            .setNegativeButton("Close", null)
        if (!adult && !settings.getBoolean("restricted", false)) {
            dialog.setPositiveButton("Age settings") { _, _ -> screen() }
        } else if (adult && !busy) {
            if (consent.privacyOptionsRequirementStatus == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED) {
                dialog.setPositiveButton("Privacy choices") { _, _ ->
                    ready = false
                    busy = true
                    UserMessagingPlatform.showPrivacyOptionsForm(host) {
                        busy = false
                        ready = it == null && consent.canRequestAds()
                        if (it != null) Toast.makeText(host, "Please try again later", Toast.LENGTH_SHORT).show()
                    }
                }
            } else if (!ready) dialog.setPositiveButton("Retry consent check") { _, _ -> refresh() }
        }
        dialog.show()
    }

    private fun allowed() = adult && ready && !busy && consent.canRequestAds()

    fun attach(area: LinearLayout, dialog: Dialog) {
        if (!allowed()) return
        val density = host.resources.displayMetrics.density
        if (host.resources.configuration.screenHeightDp < 460) return
        area.post {
            val width = (area.width / density).toInt()
            if (width < 320 || !dialog.isShowing || !allowed()) return@post
            host.lifecycleScope.launch {
                val ok = withContext(Dispatchers.IO) {
                    lock.withLock {
                        if (!initialized) {
                            initialized = runCatching {
                                MobileAds.initialize(host.applicationContext, InitializationConfig.Builder(BuildConfig.ADS_ID).build())
                            }.isSuccess
                        }
                        initialized
                    }
                }
                if (!ok || !dialog.isShowing || !allowed()) return@launch
                val banner = AdView(host)
                val label = TextView(host).apply { setText(R.string.advertisement); gravity = Gravity.CENTER; textSize = 12f }
                area.addView(label)
                area.addView(banner, -1, (60 * density).toInt())
                area.setPadding(0, (12 * density).toInt(), 0, (24 * density).toInt())
                dialog.setOnDismissListener { banner.destroy() }
                val size = AdSize.getInlineAdaptiveBannerAdSize(width, 60)
                banner.loadAd(BannerAdRequest.Builder(BuildConfig.BANNER, size).build(), object : AdLoadCallback<BannerAd> {
                    override fun onAdLoaded(ad: BannerAd) = Unit
                    override fun onAdFailedToLoad(adError: LoadAdError) {
                        area.post { area.visibility = View.GONE }
                    }
                })
            }
        }
    }
}
