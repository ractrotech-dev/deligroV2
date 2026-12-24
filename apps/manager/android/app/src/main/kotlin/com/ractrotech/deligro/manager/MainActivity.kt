package com.ractrotech.deligro.manager

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.WindowManager
import androidx.core.app.NotificationManagerCompat
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    /** The ring whose notification was tapped; the app reads it once and opens that request. */
    private var tappedRing: String? = null
    private val hush = RingHush(this)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A recreated activity gets its old intent back; that tap was already handled.
        if (savedInstanceState == null) {
            hush.onIntent(intent)
            takeTap(intent)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        hush.onIntent(intent)
        takeTap(intent)
    }

    override fun onResume() {
        super.onResume()
        hush.onShown()
        hush.clearMissed()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hush.onShown()
    }

    override fun onUserInteraction() {
        super.onUserInteraction()
        hush.onTouched()
    }

    private fun takeTap(intent: Intent?) {
        val ring = intent?.getStringExtra(RingService.EXTRA_RING) ?: return
        intent.removeExtra(RingService.EXTRA_RING)
        tappedRing = ring
        RingService.stop(this, "*", 0L)
    }

    // Finance and customer screens ask for FLAG_SECURE while they are on top, which keeps
    // them out of screenshots, screen recordings and the recent-apps thumbnail. The app
    // decides which screens (lib/core/secure_screens.dart); this only applies the flag.
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "deligro/secure")
            .setMethodCallHandler { call, result ->
                if (call.method == "setSecure") {
                    val secure = call.argument<Boolean>("secure") ?: false
                    runOnUiThread {
                        if (secure) {
                            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                        } else {
                            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                        }
                    }
                    result.success(null)
                } else {
                    result.notImplemented()
                }
            }
        // The ring (lib/core/ring.dart): a test ring, what can stop a ring on this
        // phone, the system screen that fixes it, and the ring that was tapped.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "deligro/ring").setMethodCallHandler { call, result ->
            when (call.method) {
                "start" -> result.success(
                    RingService.start(
                        this, call.argument("ringId"), call.argument("title"), call.argument("body"),
                        call.argument<Int>("timeoutSec") ?: 300, 0L
                    )
                )
                "stop" -> {
                    RingService.stop(this, call.argument<String>("ringId") ?: "*", 0L)
                    result.success(true)
                }
                "setup" -> result.success(setup(this))
                "openSettings" -> {
                    openSettings(this, call.argument<String>("which") ?: "notifications")
                    result.success(true)
                }
                "takeTappedRing" -> {
                    result.success(tappedRing)
                    tappedRing = null
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun setup(ctx: Context): Map<String, Any> {
        var fullScreen = true
        if (Build.VERSION.SDK_INT >= 34) {
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            fullScreen = nm?.canUseFullScreenIntent() == true
        }
        val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        return mapOf(
            "notifications" to NotificationManagerCompat.from(ctx).areNotificationsEnabled(),
            "fullScreen" to fullScreen,
            "batteryUnrestricted" to (pm?.isIgnoringBatteryOptimizations(ctx.packageName) == true),
            "manufacturer" to Build.MANUFACTURER,
        )
    }

    private fun openSettings(ctx: Context, which: String) {
        val pkg = Uri.parse("package:${ctx.packageName}")
        if (which == "autostart") {
            openAutostart(ctx, pkg)
            return
        }
        val i = when {
            which == "battery" -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg)
            which == "fullScreen" && Build.VERSION.SDK_INT >= 34 -> Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg)
            else -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
        }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            ctx.startActivity(i)
        } catch (e: Exception) {
            ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    /**
     * The maker's own Autostart screen, where one exists; otherwise the app's
     * details page. These activities are not public API and move between OS
     * versions, so each is tried in turn.
     */
    private fun openAutostart(ctx: Context, pkg: Uri) {
        val screens = arrayOf(
            arrayOf("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
            arrayOf("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
            arrayOf("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"),
            arrayOf("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
            arrayOf("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
        )
        for (c in screens) {
            try {
                ctx.startActivity(Intent().setClassName(c[0], c[1]).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return
            } catch (ignored: Exception) {
                // not this maker / not this OS version
            }
        }
        ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
