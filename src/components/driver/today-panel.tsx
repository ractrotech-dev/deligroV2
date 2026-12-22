"use client";

import { useEffect, useState } from "react";
import { availableToDeclare, type RiderCashSummary } from "@/lib/rider/cash-math";
import { formatINR } from "@/lib/utils/format";

const REFRESH_MS = 60_000;

/**
 * What the rider did today and the cash they must hand in: the web twin of the
 * app's Home figures. No pay here: riders are on a salary (Admin → Riders).
 *
 * The cash comes from `/api/rider/cash/summary`, the app's own figures, and not
 * with the page: the board re-renders every 4 s and this only changes when a
 * delivery moves or a manager confirms a deposit. Left out when it can't be read
 * or `driver.cash` is off, never shown as ₹0.
 */
export function TodayPanel({
  delivered,
  cash,
  activeId,
}: Readonly<{ delivered: number; cash: boolean; activeId: string | null }>) {
  const [summary, setSummary] = useState<RiderCashSummary | null>(null);

  useEffect(() => {
    if (!cash) return;
    let gone = false;
    const read = async () => {
      try {
        const res = await fetch("/api/rider/cash/summary", { cache: "no-store" });
        if (res.ok && !gone) setSummary((await res.json()) as RiderCashSummary);
      } catch {
        // No signal: the last figures stay until the next read.
      }
    };
    void read();
    const id = window.setInterval(read, REFRESH_MS);
    return () => {
      gone = true;
      window.clearInterval(id);
    };
    // A delivery accepted or completed changes the cash: read again at once.
  }, [cash, delivered, activeId]);

  const s = cash ? summary : null;
  const orders = s?.cashOrdersToday ?? 0;
  return (
    <section aria-label="Today" className="card p-3.5">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-3.5">
        <Figure label="Delivered today" value={String(delivered)} note={delivered === 1 ? "order" : "orders"} />
        {s ? (
          <>
            <Figure
              label="Cash to submit"
              value={formatINR(availableToDeclare(s))}
              note={
                s.submittedAwaiting > 0
                  ? `${formatINR(s.submittedAwaiting)} sent, waiting to be confirmed`
                  : "To your manager or the owner"
              }
              alert={s.overLimit || s.overHours}
            />
            <Figure
              label="Collected today"
              value={formatINR(s.collectedToday)}
              note={`${orders} cash ${orders === 1 ? "order" : "orders"}`}
            />
            <Figure label="To collect now" value={formatINR(s.toCollect)} note="On your current orders" />
          </>
        ) : null}
      </dl>
    </section>
  );
}

function Figure({
  label,
  value,
  note,
  alert = false,
}: Readonly<{ label: string; value: string; note: string; alert?: boolean }>) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-bold text-muted">{label}</dt>
      <dd>
        <span className={`text-data block text-xl font-extrabold leading-tight ${alert ? "text-deal" : ""}`}>
          {value}
        </span>
        <span className="block text-xs text-muted">{note}</span>
      </dd>
    </div>
  );
}
