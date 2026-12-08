"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CreditCard, Loader2 } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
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
  const { t } = useLang();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function pay() {
    setBusy(true);
    setMessage(null);
    try {
      const outcome = await payForOrder(orderId, { t, payeeName });
      if (!outcome.ok) setMessage(outcome.message);
      // Paid, or anything else: read the order again so the screen shows what
      // the server now knows (the webhook may already have settled it).
      router.refresh();
    } catch {
      setMessage(t("Network error. Check your connection and try again.", "नेटवर्क की दिक्कत। इंटरनेट देखकर फिर कोशिश करें।"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="status" className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-[15px] font-bold">
        {failed
          ? t("The payment didn't go through", "भुगतान नहीं हो पाया")
          : t("This order isn't paid yet", "इस ऑर्डर का भुगतान बाकी है")}
      </p>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        {t(
          "The kitchen starts once it is paid. Your order is saved.",
          "भुगतान होते ही रसोई में ऑर्डर बनना शुरू होगा। आपका ऑर्डर सेव है।",
        )}
      </p>
      <button
        type="button"
        onClick={pay}
        disabled={busy}
        className="press mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3.5 text-sm font-bold text-white disabled:opacity-60"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
        {t(`Pay again · ${formatINR(total)}`, `फिर से भुगतान करें · ${formatINR(total)}`)}
      </button>
      {message ? <p className="mt-2 text-center text-sm font-medium text-deal">{message}</p> : null}
    </div>
  );
}
