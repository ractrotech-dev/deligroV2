package com.ractrotech.deligro.manager

import android.app.Activity
import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent

/**
 * The siren stops as soon as somebody opens the app or touches its screen
 * (client, 2026-12-24): they have seen it, and the order is on the screen.
 *
 * A locked phone opens the app by itself when it rings (the full-screen
 * intent, [RingService.EXTRA_AUTO]). That is not a person: the siren goes on
 * until the phone is unlocked or the screen is touched.
 *
 * MainActivity passes its own callbacks on. The same file is in the Partner,
 * Rider and Manager apps.
 */
class RingHush(private val activity: Activity) {
    private var openedByRing = false
    private var lockedThen = false

    /** From onCreate (first time only) and onNewIntent. */
    fun onIntent(intent: Intent?) {
        openedByRing = intent?.getBooleanExtra(RingService.EXTRA_AUTO, false) == true
        lockedThen = locked()
        intent?.removeExtra(RingService.EXTRA_AUTO)
    }

    /** From onResume and onWindowFocusChanged(true): the app is on the screen. */
    fun onShown() {
        if (locked()) return
        // Opened by the ring on a phone with no lock: only a touch says somebody is there.
        if (openedByRing && !lockedThen) return
        seen()
    }

    /** From onUserInteraction: a finger or a key. */
    fun onTouched() = seen()

    private fun seen() {
        openedByRing = false
        RingService.quiet(activity)
    }

    /** From onResume: the "still waiting" notices have done their job too. */
    fun clearMissed() {
        if (locked() || openedByRing) return
        val nm = activity.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        try {
            for (n in nm.activeNotifications) if (n.id == RingService.MISSED_ID) nm.cancel(n.tag, n.id)
        } catch (ignored: Exception) {
        }
    }

    private fun locked(): Boolean =
        (activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager)?.isKeyguardLocked == true
}
