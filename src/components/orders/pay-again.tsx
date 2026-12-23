"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CreditCard, Loader2 } from "lucide-react";
import { payForOrder } from "@/lib/payments/pay-for-order";
import { formatINR } from "@/lib/utils/format";

/**
 * "Pay again" on an online order that is saved but unpaid — after the
 * customer closed the payment window, a card was declined, or the network
 * dropped. Checkout used to say "retry from your orders" with nothing here to
 * retry with.
 *
 * Shown only while online payment is actually on (the page passes
 * `onlinePaymentsEnabled()`), for an online order whose payment is pending or
 * failed and which is not cancelled. The server makes the same checks again
 * and reads the amount from the order itself (/api/payments/razorpay/order).
 * An unpaid online order never reaches the kitchen, so the copy says so.
 */
export function PayAgain({
  orderId,
  total,
  payeeName,
  failed,
}: Readonly<{ orderId: string; total: number; payeeName: string; failed: boolean }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function pay() {
    setBusy(true);
    setMessage(null);
    try {
      const outcome = await payForOrder(orderId, { payeeName });
      if (!outcome.ok) setMessage(outcome.message);
      // Paid, or anything else: read the order again so the screen shows what
      // the server now knows (the webhook may already have settled it).
      router.refresh();
    } catch {
      setMessage("Network error. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="status" className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-[15px] font-bold">
        {failed
          ? "The payment didn't go through"
          : "This order isn't paid yet"}
      </p>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        The kitchen starts once it is paid. Your order is saved.
      </p>
      <button
        type="button"
        onClick={pay}
        disabled={busy}
        className="press mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3.5 text-sm font-bold text-[var(--on-accent)] disabled:opacity-60"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
        {`Pay again · ${formatINR(total)}`}
      </button>
      {message ? <p className="mt-2 text-center text-sm font-medium text-deal">{message}</p> : null}
    </div>
  );
}
