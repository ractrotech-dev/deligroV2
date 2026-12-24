package com.ractrotech.deligro.manager

import com.onesignal.notifications.INotificationReceivedEvent
import com.onesignal.notifications.INotificationServiceExtension
import com.ractrotech.deligro.pushstyle.PushStyle

/**
 * Registered in the manifest as com.onesignal.NotificationServiceExtension.
 * Runs for every push, also with the app closed. An `ops:` ring
 * (src/lib/alerts/ring.ts) starts or stops RingService; every other push shows
 * as normal, drawn by deligro_push_style when it carries a `card`.
 */
class CardNotificationExtension : INotificationServiceExtension {
    override fun onNotificationReceived(event: INotificationReceivedEvent) {
        val n = event.notification
        val data = n.additionalData
        val ringId = data?.optString("ringId", "").orEmpty()
        if (data == null || ringId.isEmpty()) {
            PushStyle.extend(event)
            return
        }
        // All Deligro apps share one OneSignal app: a kitchen's or rider's ring
        // that reaches this phone is not for a manager.
        if (!ringId.startsWith("ops:")) {
            event.preventDefault()
            return
        }
        val sentAt = data.optLong("sentAt", 0L)
        when (data.optString("ring", "")) {
            // RingService shows its own notification. If Android refused to start
            // it, the ordinary one still shows.
            "start" -> if (RingService.start(event.context, ringId, n.title, n.body, data.optInt("timeoutSec", 300), sentAt)) {
                event.preventDefault()
            } else {
                PushStyle.extend(event)
            }
            "stop" -> {
                event.preventDefault()
                RingService.stop(event.context, ringId, sentAt)
            }
            else -> PushStyle.extend(event)
        }
    }
}
