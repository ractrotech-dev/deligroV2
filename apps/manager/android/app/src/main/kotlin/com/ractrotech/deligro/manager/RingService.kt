package com.ractrotech.deligro.manager

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.ConcurrentHashMap

/**
 * Rings until a manager looks: a new order, a rider at a door waiting on a
 * decision, or a rider's SOS (`ops:` rings, src/lib/alerts/ring.ts). The Partner app's
 * RingService, with three differences:
 *
 *  - tapping the notification opens the request itself and stops the sound,
 *    because the manager has seen it; "Stop sound" does only that;
 *  - the full-screen intent a locked phone launches by itself does NOT stop the
 *    sound: nobody has looked at the phone yet;
 *  - the text can name a rider and their phone number, so the lock screen
 *    follows the phone's own setting for private notifications.
 *
 * Plays on the ALARM stream, so a phone on silent still rings. One timeout per
 * ring id; a ring nobody answered leaves a notification behind.
 */
class RingService : Service() {
    private val active = HashMap<String, Runnable>()
    private val texts = HashMap<String, Array<String>>()
    private var lastStartId = 0
    private val handler = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var wake: PowerManager.WakeLock? = null

    companion object {
        const val CHANNEL = "deligro_ring"
        const val NOTIF_ID = 4711
        const val MISSED_ID = 4712
        // A channel's sound cannot change once created, so the siren needed a
        // new id; the old silent-default channel is deleted when this is made.
        const val MISSED_CHANNEL = "deligro_missed_siren"
        private const val OLD_MISSED_CHANNEL = "deligro_missed"
        /** On the intent of a tapped ring; MainActivity hands it to the app. */
        const val EXTRA_RING = "deligro_ring_id"
        /** The Settings test ring: nothing is waiting, so it leaves nothing behind. */
        private const val TEST_RING = "test:alert"
        private const val STOPPED_PREFS = "deligro_ring_stopped"

        /** On the full-screen intent a locked phone launches by itself (RingHush). */
        const val EXTRA_AUTO = "deligro_ring_auto"

        /** Rings silenced on this phone just now, by id: a push for the same one that is only now arriving stays quiet. */
        private val quieted = ConcurrentHashMap<String, Long>()
        private const val QUIET_MS = 60 * 1000L

        /** Something is ringing. The service and the activity share one process. */
        @Volatile
        private var ringing = false

        /** The app was opened or touched: whatever is ringing stops. Cheap when nothing is. */
        fun quiet(ctx: Context) {
            if (ringing) stop(ctx, "*", 0L)
        }

        private fun justQuieted(ringId: String): Boolean {
            val at = quieted[ringId] ?: return false
            if (System.currentTimeMillis() - at in 0 until QUIET_MS) return true
            quieted.remove(ringId)
            return false
        }
        /** Longer than any ring's timeout (ring.ts clamps to 600 s). */
        private const val STOPPED_TTL_MS = 15 * 60 * 1000L

        /**
         * True when the ring is handled: started, or deliberately not started
         * because this order was already stopped. False when Android refused —
         * the caller should then let the ordinary notification show.
         */
        fun start(ctx: Context, ringId: String?, title: String?, body: String?, timeoutSec: Int, sentAt: Long): Boolean {
            if (ringId.isNullOrEmpty()) return false
            if (stoppedAfter(ctx, ringId, sentAt)) return true
            if (sentAt > 0 && justQuieted(ringId)) return true
            val i = Intent(ctx, RingService::class.java).setAction("start")
                .putExtra("ringId", ringId).putExtra("title", title).putExtra("body", body)
                .putExtra("timeoutSec", timeoutSec).putExtra("sentAt", sentAt)
            return try {
                ContextCompat.startForegroundService(ctx, i) != null
            } catch (refused: Exception) {
                // ForegroundServiceStartNotAllowedException (Android 12+) and kin.
                false
            }
        }

        /** [sentAt]: the stop's server time, or 0 for a stop made on this phone. */
        fun stop(ctx: Context, ringId: String?, sentAt: Long) {
            if (!ringId.isNullOrEmpty() && ringId != "*") {
                if (sentAt > 0) rememberStopped(ctx, ringId, sentAt)
                (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)?.cancel(ringId, MISSED_ID)
            }
            try {
                ctx.startService(Intent(ctx, RingService::class.java).setAction("stop").putExtra("ringId", ringId))
            } catch (notRunning: IllegalStateException) {
                // Not ringing, and the app is in the background: nothing to stop.
            }
        }

        private fun stoppedPrefs(ctx: Context): SharedPreferences =
            ctx.applicationContext.getSharedPreferences(STOPPED_PREFS, Context.MODE_PRIVATE)

        /** Stored as "<stop sentAt>|<expiry on this phone's clock>"; expired entries are pruned. */
        private fun rememberStopped(ctx: Context, ringId: String, sentAt: Long) {
            val prefs = stoppedPrefs(ctx)
            val now = System.currentTimeMillis()
            val ed = prefs.edit()
            for ((k, v) in prefs.all) if (expiryOf(v) < now) ed.remove(k)
            ed.putString(ringId, "$sentAt|${now + STOPPED_TTL_MS}").apply()
        }

        private fun expiryOf(v: Any?): Long = try {
            v.toString().split("|")[1].toLong()
        } catch (e: Exception) {
            0L
        }

        /** True when this start was sent before a stop we already received. */
        private fun stoppedAfter(ctx: Context, ringId: String, startSentAt: Long): Boolean {
            if (startSentAt <= 0) return false
            val v = stoppedPrefs(ctx).getString(ringId, null) ?: return false
            if (expiryOf(v) < System.currentTimeMillis()) return false
            return try {
                v.split("|")[0].toLong() >= startSentAt
            } catch (e: Exception) {
                false
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        val action = intent?.action ?: ""
        val ringId = intent?.getStringExtra("ringId") ?: ""

        when (action) {
            "start" -> {
                val title = intent?.getStringExtra("title")?.takeIf { it.isNotEmpty() } ?: "Deligro Manager"
                val body = intent?.getStringExtra("body") ?: ""
                // Always first: this command came through startForegroundService,
                // and returning without startForeground() crashes the app.
                val n = build(ringId, title, body)
                if (Build.VERSION.SDK_INT >= 29) {
                    startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
                } else {
                    startForeground(NOTIF_ID, n)
                }
                if (ringId.isEmpty() || stoppedAfter(this, ringId, intent?.getLongExtra("sentAt", 0L) ?: 0L)) {
                    if (active.isEmpty()) finish()
                    return START_NOT_STICKY
                }
                val timeoutSec = (intent?.getIntExtra("timeoutSec", 180) ?: 180).coerceIn(1, 600)
                active.remove(ringId)?.let { handler.removeCallbacks(it) }
                val timeout = Runnable {
                    if (ringId != TEST_RING) postMissed(ringId)
                    remove(ringId)
                }
                active[ringId] = timeout
                ringing = true
                texts[ringId] = arrayOf(title, body)
                handler.postDelayed(timeout, timeoutSec * 1000L)
                startSound()
            }
            "stop" -> {
                if (ringId == "*") {
                    val now = System.currentTimeMillis()
                    for (id in active.keys) quieted[id] = now
                    for (r in active.values) handler.removeCallbacks(r)
                    active.clear()
                    texts.clear()
                    finish()
                } else {
                    remove(ringId)
                }
            }
            else -> if (active.isEmpty()) finish()
        }
        return START_NOT_STICKY
    }

    private fun remove(ringId: String) {
        active.remove(ringId)?.let { handler.removeCallbacks(it) }
        texts.remove(ringId)
        if (active.isEmpty()) finish()
    }

    /** Nobody answered: leave a plain notification so the request is not lost. */
    private fun postMissed(ringId: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val siren: Uri = Uri.parse("android.resource://$packageName/${R.raw.deligro_ring}")
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(MISSED_CHANNEL) == null) {
            val ch = NotificationChannel(MISSED_CHANNEL, "Missed urgent alerts", NotificationManager.IMPORTANCE_HIGH)
            ch.setSound(
                siren,
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            )
            nm.createNotificationChannel(ch)
            nm.deleteNotificationChannel(OLD_MISSED_CHANNEL)
        }
        val t = texts[ringId]
        val detail = if (t == null) "" else t[0] + (if (t[1].isEmpty()) "" else " — " + t[1])
        nm.notify(
            ringId, MISSED_ID,
            NotificationCompat.Builder(this, MISSED_CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_ring)
                .setContentTitle("Still waiting for you")
                .setContentText(detail)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setSound(siren)
                .setAutoCancel(true)
                .setContentIntent(openApp(ringId))
                .build()
        )
    }

    private fun startSound() {
        if (player != null) return
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        try {
            val uri: Uri = Uri.parse("android.resource://$packageName/${R.raw.deligro_ring}")
            player = MediaPlayer().apply {
                setAudioAttributes(attrs)
                try {
                    setDataSource(this@RingService, uri)
                } catch (missing: Exception) {
                    setDataSource(this@RingService, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM))
                }
                isLooping = true
                prepare()
                start()
            }
        } catch (e: Exception) {
            player = null // vibration and the notification still go ahead
        }
        @Suppress("DEPRECATION")
        vibrator = getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        if (Build.VERSION.SDK_INT >= 26) {
            vibrator?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 800, 600), 0), attrs)
        }
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        if (pm != null && wake == null) {
            wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "deligro:ring").apply { acquire(10 * 60 * 1000L) }
        }
    }

    /**
     * Nothing left to ring for. The sound always stops; the service itself stops
     * only if no newer start is queued — stopping past one would kill it before
     * that start's startForeground() and crash the app.
     */
    private fun finish() {
        ringing = false
        stopSound()
        if (stopSelfResult(lastStartId)) {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
    }

    private fun stopSound() {
        player?.let {
            try {
                it.stop()
            } catch (ignored: Exception) {
            }
            it.release()
        }
        player = null
        vibrator?.cancel()
        vibrator = null
        wake?.let { if (it.isHeld) it.release() }
        wake = null
    }

    /** [tappedRing]: set for a tap, null for the launch Android makes by itself on a locked phone. */
    private fun openApp(tappedRing: String?, auto: Boolean = false): PendingIntent {
        val launch = packageManager.getLaunchIntentForPackage(packageName) ?: Intent()
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (tappedRing != null) launch.putExtra(EXTRA_RING, tappedRing)
        if (auto) launch.putExtra(EXTRA_AUTO, true)
        // Extras don't tell two PendingIntents apart; the request code does.
        val code = tappedRing?.hashCode() ?: 0
        return PendingIntent.getActivity(this, code, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun stopSoundIntent(): PendingIntent = PendingIntent.getService(
        this, 1, Intent(this, RingService::class.java).setAction("stop").putExtra("ringId", "*"),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    private fun build(ringId: String, title: String, body: String): Notification {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            val ch = NotificationChannel(CHANNEL, "Urgent alerts (ringing)", NotificationManager.IMPORTANCE_HIGH)
            ch.setSound(null, null) // MediaPlayer plays the ring
            ch.enableVibration(false) // and the Vibrator vibrates
            ch.setBypassDnd(true)
            nm.createNotificationChannel(ch)
        }
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ring)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setOngoing(true)
            .setContentIntent(openApp(ringId))
            .setFullScreenIntent(openApp(null, auto = true), true)
            .addAction(R.drawable.ic_stat_ring, "Stop sound", stopSoundIntent())
            .build()
    }

    override fun onDestroy() {
        ringing = false
        handler.removeCallbacksAndMessages(null)
        stopSound()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
