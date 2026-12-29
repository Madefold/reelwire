package studio.editor

import com.google.android.libraries.ads.mobile.sdk.common.AdRequest
import com.google.android.libraries.ads.mobile.sdk.common.FullScreenContentError
import com.google.android.libraries.ads.mobile.sdk.rewarded.RewardedAd
import com.google.android.libraries.ads.mobile.sdk.rewarded.RewardedAdEventCallback
import android.app.Dialog
import android.content.Context
import android.content.Intent
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.edit
import androidx.core.net.toUri
import androidx.core.widget.doAfterTextChanged
import androidx.core.view.doOnLayout
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.ads.mobile.sdk.MobileAds
import com.google.android.libraries.ads.mobile.sdk.banner.AdSize
import com.google.android.libraries.ads.mobile.sdk.banner.AdView
import com.google.android.libraries.ads.mobile.sdk.banner.BannerAd
import com.google.android.libraries.ads.mobile.sdk.banner.BannerAdRequest
import com.google.android.libraries.ads.mobile.sdk.common.AdLoadCallback
import com.google.android.libraries.ads.mobile.sdk.common.LoadAdError
import com.google.android.libraries.ads.mobile.sdk.initialization.InitializationConfig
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
        val density = host.resources.displayMetrics.density
        val inset = (24 * density).toInt()
        val hint = TextView(host).apply {
            setText(R.string.age_error)
            textSize = 14f
            setTextColor(host.getColor(R.color.studio_accent))
            setPadding(inset / 3, inset / 3, 0, 0)
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            visibility = View.GONE
        }
        field.doAfterTextChanged { hint.visibility = View.GONE }
        val input = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(inset, inset / 2, inset, inset / 3)
            addView(field, -1, -2)
            addView(hint, -1, -2)
        }
        field.apply {
            setSingleLine()
            minHeight = (52 * density).toInt()
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
            setHintTextColor(host.getColor(R.color.studio_accent))
            setPadding(inset * 2 / 3, 0, inset * 2 / 3, 0)
            background = android.graphics.drawable.GradientDrawable().apply {
                cornerRadius = 14 * density
                setColor(host.getColor(R.color.studio_surface))
                setStroke(density.toInt().coerceAtLeast(1), host.getColor(R.color.studio_accent))
            }
        }
        val card = StudioCard(host).setTitle("How old are you?")
            .setMessage("Your age helps us choose ad settings. We never save your exact age. Skip to keep ads off and use every editing tool.")
            .setView(input).setNegativeButton("Skip", null).setPositiveButton("Continue", null)
            .setOnDismissListener {
                if (!adult && !settings.contains("restricted")) settings.edit { putBoolean("restricted", false) }
            }
        val dialog = card.show()
        card.primary.setOnClickListener {
            val age = field.text.toString().toIntOrNull()
            if (age == null || age !in 0..130) {
                hint.visibility = View.VISIBLE
                field.requestFocus()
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
                    sync()
                }
            }
        }, { busy = false })
    }

    fun preferences() {
        val text = if (adult) "Banners may appear while browsing projects or after saving. An optional rewarded ad pauses banners for an hour. Google may process your IP address, device IDs, ad interactions and diagnostics for advertising, measurement and fraud prevention. Your media is never sent to the ad service."
            else "Advertising is off. Editing and exporting are available without ads."
        val policy = com.google.android.material.button.MaterialButton(host, null,
            com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
            strokeWidth = 0
            setText(R.string.privacy_policy)
            isAllCaps = false
            setOnClickListener {
                val url = "https://reelwire.royalpinto007.com/android-privacy".toUri()
                try { host.startActivity(Intent(Intent.ACTION_VIEW, url)) }
                catch (_: android.content.ActivityNotFoundException) { host.notice("No browser available") }
            }
        }
        val dialog = StudioCard(host).setTitle("Privacy").setMessage(text).setView(policy)
            .setNegativeButton("Close", null)
        if (!adult && !settings.getBoolean("restricted", false)) {
            dialog.setPositiveButton("Age settings") { _, _ -> screen() }
        } else if (adult && !busy) {
            if (consent.privacyOptionsRequirementStatus == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED) {
                dialog.setPositiveButton("Privacy choices") { _, _ ->
                    ready = false
                    busy = true
                    clear()
                    UserMessagingPlatform.showPrivacyOptionsForm(host) {
                        busy = false
                        ready = it == null && consent.canRequestAds()
                        sync()
                        if (it != null) host.notice("Please try again later")
                    }
                }
            } else if (!ready) dialog.setPositiveButton("Retry consent check") { _, _ -> refresh() }
        }
        dialog.show()
    }

    private fun allowed() = adult && ready && !busy && !host.isDestroyed && !host.isFinishing &&
        settings.getLong("quietUntil", 0) <= System.currentTimeMillis() && consent.canRequestAds()

    private suspend fun initialize() = withContext(Dispatchers.IO) {
        lock.withLock {
            if (!initialized) initialized = runCatching {
                MobileAds.initialize(host.applicationContext, InitializationConfig.Builder(BuildConfig.ADS_ID).build())
            }.isSuccess
            initialized
        }
    }

    val shelf by lazy {
        LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            visibility = View.GONE
        }
    }
    private var browsing = false
    private var inDialog = false
    private var active: AdView? = null
    private var generation = 0
    private val showShelf = Runnable {
        if (browsing && !inDialog && allowed()) display(shelf)
    }

    fun browse(value: Boolean) {
        if (browsing == value) return
        browsing = value
        if (!inDialog) sync()
    }

    fun clear() {
        generation++
        shelf.removeCallbacks(showShelf)
        active?.destroy()
        active = null
        shelf.removeAllViews()
        shelf.visibility = View.GONE
    }

    private fun sync() {
        clear()
        if (browsing && !inDialog && allowed()) shelf.postDelayed(showShelf, 900)
    }

    fun attach(area: LinearLayout, dialog: Dialog) {
        inDialog = true
        clear()
        // Dismissal is asynchronous. Hand the slot directly to the loading
        // dialog instead of scheduling a new shelf behind it.
        var requestedBreak = false
        dialog.setOnDismissListener {
            inDialog = false
            if (requestedBreak && allowed()) offerBreak() else sync()
        }
        if (!allowed()) { area.visibility = View.GONE; return }
        val button = com.google.android.material.button.MaterialButton(host, null,
            com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
            setText(R.string.reward_break)
            cornerRadius = (16 * host.resources.displayMetrics.density).toInt()
            textSize = 13f
            setPadding((8 * host.resources.displayMetrics.density).toInt(), 0, (8 * host.resources.displayMetrics.density).toInt(), 0)
            minHeight = (48 * host.resources.displayMetrics.density).toInt()
            isAllCaps = false
            setOnClickListener {
                requestedBreak = true
                dialog.dismiss()
            }
        }
        area.addView(button, LinearLayout.LayoutParams(-1, -2).apply {
            val margin = (20 * host.resources.displayMetrics.density).toInt()
            setMargins(margin, 0, margin, margin)
        })
        val slot = LinearLayout(host).apply { orientation = LinearLayout.VERTICAL }
        area.addView(slot, -1, -2)
        display(slot)
    }

    private fun display(area: LinearLayout) {
        val token = generation
        val density = host.resources.displayMetrics.density
        if (host.resources.configuration.screenHeightDp < (if (area === shelf) 600 else 560)) return
        val target = if (area === shelf) shelf.parent as View else area
        target.doOnLayout { measured ->
            if (token != generation || !area.isAttachedToWindow || !allowed()) return@doOnLayout
            val available = measured.width - measured.paddingLeft - measured.paddingRight
            val width = (available / density).toInt().coerceAtMost(560)
            if (width < 320) return@doOnLayout
            host.lifecycleScope.launch {
                if (!initialize() || token != generation || !area.isAttachedToWindow || !allowed()) return@launch
                val banner = AdView(host)
                active = banner
                area.gravity = Gravity.CENTER_HORIZONTAL
                area.addView(TextView(host).apply {
                    setText(R.string.advertisement)
                    gravity = Gravity.CENTER
                    letterSpacing = 0.04f
                    textSize = 11f
                    alpha = 0.78f
                    setPadding(0, 0, 0, (4 * density).toInt())
                })
                area.addView(banner, kotlin.math.ceil(width * density).toInt(), kotlin.math.ceil(60 * density).toInt())
                val padding = (10 * density).toInt()
                area.setPadding(0, padding, 0, padding)
                area.visibility = View.VISIBLE
                val size = AdSize.getInlineAdaptiveBannerAdSize(width, 60)
                banner.loadAd(BannerAdRequest.Builder(BuildConfig.BANNER, size).build(), object : AdLoadCallback<BannerAd> {
                    override fun onAdLoaded(ad: BannerAd) = Unit
                    override fun onAdFailedToLoad(adError: LoadAdError) {
                        area.post {
                            if (active === banner) {
                                clear()
                                area.visibility = View.GONE
                            }
                        }
                    }
                })
            }
        }
    }

    // No reward requests until the user explicitly opts in. Cancelling the loading
    // dialog also cancels presentation if the SDK returns after the user leaves.
    private fun offerBreak() {
        if (!allowed()) return
        inDialog = true
        clear()
        val loading = StudioCard(host).setMessage("Loading optional ad…")
            .setNegativeButton("Cancel", null).show()
        var presenting = false
        fun finish() {
            inDialog = false
            sync()
        }
        loading.setOnDismissListener { if (!presenting) finish() }
        fun unavailable() {
            if (loading.isShowing) {
                loading.dismiss()
                host.notice("Ad unavailable. Try again later.")
            }
        }
        host.lifecycleScope.launch {
            if (!initialize() || !allowed()) return@launch unavailable()
            if (!loading.isShowing) return@launch
            RewardedAd.load(AdRequest.Builder(BuildConfig.REWARD).build(), object : AdLoadCallback<RewardedAd> {
                override fun onAdFailedToLoad(adError: LoadAdError) = host.runOnUiThread { unavailable() }
                override fun onAdLoaded(ad: RewardedAd) = host.runOnUiThread {
                    if (!loading.isShowing || !allowed() || !host.lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) {
                        ad.destroy()
                        if (loading.isShowing) loading.dismiss()
                        return@runOnUiThread
                    }
                    presenting = true
                    loading.dismiss()
                    // Next-Gen SDK event callbacks run on a background thread.
                    ad.adEventCallback = object : RewardedAdEventCallback {
                        override fun onAdDismissedFullScreenContent() = host.runOnUiThread {
                            ad.destroy()
                            finish()
                        }
                        override fun onAdFailedToShowFullScreenContent(fullScreenContentError: FullScreenContentError) =
                            host.runOnUiThread {
                                ad.destroy()
                                finish()
                                host.notice("Ad unavailable")
                            }
                    }
                    ad.show(host) {
                        host.runOnUiThread {
                            settings.edit { putLong("quietUntil", System.currentTimeMillis() + 3_600_000L) }
                            // Mediation can report a reward after dismissal.
                            clear()
                            host.notice("Banners paused for one hour")
                        }
                    }
                }
            })
        }
    }
}
