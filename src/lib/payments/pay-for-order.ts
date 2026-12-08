import type { T } from "@/lib/i18n/lang";
import { openRazorpayCheckout, RazorpayDismissedError } from "@/lib/payments/razorpay-checkout";

/**
 * Collect the money for an order that already exists and is priced — the
 * browser half, shared by checkout (right after the order is placed) and the
 * order screen's "Pay again" (an online order left unpaid).
 *
 * It decides nothing about money: the server reads the amount from
 * `orders.total`, reuses an open Razorpay order for the same amount if there is
 * one (`findReusablePayment`), refuses anything not payable, and the webhook
 * settles. Every outcome comes back as a sentence for the customer, so both
 * screens explain a failure the same way.
 */

export type PayOutcome =
  | { ok: true }
  | { ok: false; reason: "dismissed" | "unavailable" | "not_payable" | "start_failed" | "unconfirmed" | "failed"; message: string };

export async function payForOrder(
  orderId: string,
  opts: { t: T; payeeName: string },
): Promise<PayOutcome> {
  const { t } = opts;
  const openRes = await fetch("/api/payments/razorpay/order", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId }),
  });
  const handoff = (await openRes.json().catch(() => ({}))) as {
    keyId?: string;
    providerOrderId?: string;
    amountPaise?: number;
    currency?: string;
    error?: string;
  };

  if (!openRes.ok || !handoff.keyId || !handoff.providerOrderId) {
    if (handoff.error === "payments_unavailable") {
      return {
        ok: false,
        reason: "unavailable",
        message: t(
          "Online payment isn't available right now. Your order is saved and unpaid.",
          "अभी ऑनलाइन भुगतान उपलब्ध नहीं है। आपका ऑर्डर सेव है, पर भुगतान बाकी है।",
        ),
      };
    }
    if (handoff.error === "already_settled" || handoff.error === "order_cancelled" || handoff.error === "not_an_online_order") {
      return {
        ok: false,
        reason: "not_payable",
        message: t(
          "This order doesn't need paying now. Refresh to see its latest state.",
          "इस ऑर्डर का अभी भुगतान नहीं करना है। ताज़ा स्थिति के लिए पेज रीफ़्रेश करें।",
        ),
      };
    }
    return {
      ok: false,
      reason: "start_failed",
      message: t(
        "Couldn't start the payment. Your order is saved; try Pay again in a moment.",
        "भुगतान शुरू नहीं हो पाया। आपका ऑर्डर सेव है; थोड़ी देर में ‘फिर से भुगतान करें’ दबाएं।",
      ),
    };
  }

  let result;
  try {
    result = await openRazorpayCheckout({
      keyId: handoff.keyId,
      providerOrderId: handoff.providerOrderId,
      amountPaise: handoff.amountPaise ?? 0,
      currency: handoff.currency ?? "INR",
      name: opts.payeeName,
      description: t(`Order ${orderId.slice(0, 8)}`, `ऑर्डर ${orderId.slice(0, 8)}`),
    });
  } catch (err) {
    return err instanceof RazorpayDismissedError
      ? {
          ok: false,
          reason: "dismissed",
          message: t(
            "Payment cancelled. Your order is saved and unpaid; tap Pay again on the order to finish.",
            "भुगतान रद्द हो गया। आपका ऑर्डर सेव है, पर भुगतान बाकी है; पूरा करने के लिए ऑर्डर पर ‘फिर से भुगतान करें’ दबाएं।",
          ),
        }
      : {
          ok: false,
          reason: "failed",
          message: t(
            "The payment didn't go through. Your order is saved; tap Pay again on the order to retry.",
            "भुगतान नहीं हो पाया। आपका ऑर्डर सेव है; फिर कोशिश करने के लिए ऑर्डर पर ‘फिर से भुगतान करें’ दबाएं।",
          ),
        };
  }

  const verifyRes = await fetch("/api/payments/razorpay/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      orderId,
      razorpayOrderId: result.razorpayOrderId,
      razorpayPaymentId: result.razorpayPaymentId,
      signature: result.signature,
    }),
  });
  if (!verifyRes.ok) {
    // The money may still have left their account — Razorpay's webhook is the
    // authority and will settle it. Say so rather than claiming failure.
    return {
      ok: false,
      reason: "unconfirmed",
      message: t(
        "We couldn't confirm the payment yet. If you were charged, your order will update shortly.",
        "भुगतान अभी पक्का नहीं हो पाया। अगर पैसे कट गए हैं, तो आपका ऑर्डर जल्द अपडेट हो जाएगा।",
      ),
    };
  }
  return { ok: true };
}
