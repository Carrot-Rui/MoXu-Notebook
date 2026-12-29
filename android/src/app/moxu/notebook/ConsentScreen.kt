package app.moxu.notebook

import android.animation.ValueAnimator
import android.app.Activity
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Build
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsetsController
import android.view.animation.DecelerateInterpolator
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.math.roundToInt

/** First launch uses only framework views and bundled resources. */
internal class ConsentScreen(private val host: Activity) {
    private val config = host.resources.configuration
    private val dark = (config.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    private val background = color(0xf3f5f8, 0x14161a)
    private val surface = color(0xffffff, 0x20242c)
    private val ink = color(0x1c1c20, 0xf4f5f8)
    private val muted = color(0x565e6b, 0xb3bfcd)
    private val accent = color(0x075cbe, 0x83bcff)
    private val short = config.screenHeightDp < 630

    private fun color(light: Int, night: Int) = Color.BLACK or (if (dark) night else light)
    private fun dp(value: Int) = (value * host.resources.displayMetrics.density).roundToInt()
    private fun plate(fill: Int, radius: Int) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(radius).toFloat()
    }
    private fun column() = LinearLayout(host).apply { orientation = LinearLayout.VERTICAL }
    private fun label(id: Int, size: Int, strong: Boolean = false) = TextView(host).apply {
        setText(id)
        textSize = size.toFloat()
        setTextColor(if (strong) ink else muted)
        if (strong) setTypeface(typeface, Typeface.BOLD)
        includeFontPadding = false
        setLineSpacing(0f, 1.17f)
    }

    private fun group(icon: Int, heading: Int, detail: Int) = LinearLayout(host).apply {
        val gap = dp(if (short) 10 else 15)
        setPadding(dp(18), gap, dp(18), gap)
        addView(ImageView(host).apply {
            setImageResource(icon)
            setColorFilter(accent)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }, LinearLayout.LayoutParams(dp(24), dp(24)).apply { marginEnd = dp(14) })
        addView(column().apply {
            addView(label(heading, 16, true))
            addView(label(detail, 14).apply { setPadding(0, dp(4), 0, 0) })
        }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
    }

    private fun button(id: Int, filled: Boolean = true) = Button(host).apply {
        setText(id)
        isAllCaps = false
        setTextColor(accent)
        textSize = 16f
        minHeight = dp(52)
        minWidth = 0
        setPadding(dp(6), dp(10), dp(6), dp(10))
        stateListAnimator = null
        val fill = if (filled) surface else Color.TRANSPARENT
        val states = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), plate(fill, 16).apply { setStroke(dp(2), accent) })
            addState(intArrayOf(), plate(fill, 16))
        }
        background = RippleDrawable(ColorStateList.valueOf(0x260867db), states, plate(Color.WHITE, 16))
    }

    fun show(accept: Runnable) {
        val content = column().apply {
            gravity = Gravity.CENTER_HORIZONTAL
            val mark = dp(if (short) 48 else 68)
            addView(ImageView(host).apply {
                setImageResource(R.drawable.welcome_book)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }, mark, mark)
            addView(label(R.string.welcome_title, if (short) 23 else 27, true).apply {
                gravity = Gravity.CENTER
                setPadding(0, dp(if (short) 10 else 18), 0, dp(6))
                if (Build.VERSION.SDK_INT >= 28) isAccessibilityHeading = true
            })
            addView(label(R.string.welcome_intro, 15).apply {
                gravity = Gravity.CENTER
                setPadding(0, 0, 0, dp(if (short) 14 else 24))
            })
            addView(column().apply {
                background = plate(surface, 22)
                addView(group(R.drawable.welcome_storage, R.string.welcome_local, R.string.welcome_local_detail))
                fun separator() = addView(View(host).apply { setBackgroundColor(color(0xe3e6eb, 0x3c424e)) },
                    LinearLayout.LayoutParams(MATCH_PARENT, 1).apply { marginStart = dp(56); marginEnd = dp(16) })
                separator()
                addView(group(R.drawable.welcome_ink, R.string.welcome_ink, R.string.welcome_ink_detail))
                separator()
                addView(group(R.drawable.welcome_cloud, R.string.welcome_cloud, R.string.welcome_cloud_detail))
            }, MATCH_PARENT, WRAP_CONTENT)
            addView(button(R.string.welcome_read, false).apply {
                setOnClickListener { NativePrivacy.showPolicy(host) }
            }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                topMargin = dp(4)
                bottomMargin = dp(if (short) 4 else 10)
            })
            val stacked = config.screenWidthDp < 320 || config.fontScale > 1.2f
            addView(LinearLayout(host).apply {
                orientation = if (stacked) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
                fun action(id: Int, second: Boolean, onClick: (View) -> Unit) {
                    val params = if (stacked) LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
                        else LinearLayout.LayoutParams(0, MATCH_PARENT, 1f)
                    if (second && stacked) params.topMargin = dp(10)
                    if (second && !stacked) params.marginStart = dp(12)
                    addView(button(id).apply { setOnClickListener(onClick) }, params)
                }
                action(R.string.welcome_decline, false) { host.finishAndRemoveTask() }
                action(R.string.welcome_accept, true) { accept.run() }
            }, MATCH_PARENT, WRAP_CONTENT)
        }
        val gap = dp(if (short) 14 else 20)
        val center = FrameLayout(host).apply {
            setPadding(gap, gap, gap, gap)
            addView(content, FrameLayout.LayoutParams(minOf(dp(480), dp(config.screenWidthDp) - 2 * gap),
                WRAP_CONTENT, Gravity.CENTER))
        }
        val screen = ScrollView(host).apply {
            isFillViewport = true
            fitsSystemWindows = true
            setBackgroundColor(this@ConsentScreen.background)
            addView(center, MATCH_PARENT, WRAP_CONTENT)
        }
        host.setContentView(screen)
        if (Build.VERSION.SDK_INT >= 30) {
            val bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            host.window.insetsController?.setSystemBarsAppearance(if (dark) 0 else bars, bars)
        }
        if (ValueAnimator.areAnimatorsEnabled()) {
            content.alpha = .5f
            content.translationY = dp(10).toFloat()
            content.animate().alpha(1f).translationY(0f).setDuration(240).setInterpolator(DecelerateInterpolator()).start()
        }
    }
}
