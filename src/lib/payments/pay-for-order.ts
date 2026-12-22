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
  opts: { payeeName: string },
): Promise<PayOutcome> {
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
        message: "Online payment isn't available right now. Your order is saved and unpaid.",
      };
    }
    if (handoff.error === "already_settled" || handoff.error === "order_cancelled" || handoff.error === "not_an_online_order") {
      return {
        ok: false,
        reason: "not_payable",
        message: "This order doesn't need paying now. Refresh to see its latest state.",
      };
    }
    return {
      ok: false,
      reason: "start_failed",
      message: "Couldn't start the payment. Your order is saved; try Pay again in a moment.",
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
      description: `Order ${orderId.slice(0, 8)}`,
    });
  } catch (err) {
    return err instanceof RazorpayDismissedError
      ? {
          ok: false,
          reason: "dismissed",
          message: "Payment cancelled. Your order is saved and unpaid; tap Pay again on the order to finish.",
        }
      : {
          ok: false,
          reason: "failed",
          message: "The payment didn't go through. Your order is saved; tap Pay again on the order to retry.",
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
      message: "We couldn't confirm the payment yet. If you were charged, your order will update shortly.",
    };
  }
  return { ok: true };
}
