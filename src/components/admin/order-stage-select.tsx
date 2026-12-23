"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { cancelCashRefusal } from "@/lib/ops/cancel-cash";
import {
  cancelOrderAsAdmin,
  overrideOrderStatus,
} from "@/app/admin/orders/actions";

/**
 * The stages an admin can force, in flow order. Cancel is not one of them: it
 * needs a written reason and tells the shop, so it goes through its own action.
 * Shared with `OrderIntervention` so both offer the same moves.
 */
export const ADMIN_STAGE_MOVES: { value: string; label: string }[] = [
  { value: "placed", label: "Order placed" },
  { value: "kitchen", label: "Preparing" },
  { value: "on_the_way", label: "Picked up" },
  { value: "delivered", label: "Delivered" },
];

/**
 * The later stages an order can be moved to from where it is. Only forward: the
 * server refuses a move back. `ready` reads as Preparing, so an order that is
 * ready is not offered Preparing.
 */
export function movesFrom(dbStatus: string): { value: string; label: string }[] {
  const at = ADMIN_STAGE_MOVES.findIndex((s) => s.value === (dbStatus === "ready" ? "kitchen" : dbStatus));
  return at < 0 ? [] : ADMIN_STAGE_MOVES.slice(at + 1);
}

/** Labels for the stage an order is in now, including `ready`, which reads as Preparing. */
const CURRENT_LABEL: Record<string, string> = {
  placed: "Order placed",
  kitchen: "Preparing",
  ready: "Preparing",
  on_the_way: "Picked up",
};

const CANCEL = "__cancel";

/**
 * The Stage cell of a live order on Admin → Orders: the stage it is in, as a
 * dropdown that moves it.
 *
 * Same two server actions as the order's intervention panel, and the same rule
 * that nothing fires on a single mis-tap: a move and a cancel each ask for a
 * reason, which the server requires and records.
 *
 * Only rendered for in-flight orders. The server refuses to move a delivered or
 * cancelled order anyway; this just does not offer it.
 */
export function OrderStageSelect({
  orderId,
  dbStatus,
  cashRecorded = 0,
}: Readonly<{
  orderId: string;
  /** The database status: placed, kitchen, ready or on_the_way. */
  dbStatus: string;
  /** Cash already on record for this order, in rupees. */
  cashRecorded?: number;
}>) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const moves = movesFrom(dbStatus);

  const choose = (target: string) => {
    if (!target || target === dbStatus) return;
    setError(null);

    if (target === CANCEL) {
      const cashRefusal = cancelCashRefusal(cashRecorded);
      if (cashRefusal) {
        setError(cashRefusal);
        return;
      }
      const reason = prompt("Why is this order being cancelled? The customer and the shop are told.");
      if (reason === null) return;
      startTransition(async () => {
        const result = await cancelOrderAsAdmin(orderId, reason);
        if (!result.ok) setError(result.error ?? "Could not cancel");
        else router.refresh();
      });
      return;
    }

    const label = ADMIN_STAGE_MOVES.find((s) => s.value === target)?.label ?? target;
    const why = prompt(`Why are you moving this order to "${label}"? The customer is told, and your reason is recorded.`);
    if (why === null) return;
    startTransition(async () => {
      const result = await overrideOrderStatus(orderId, target, why);
      if (!result.ok) setError(result.error ?? "Could not move");
      else router.refresh();
    });
  };

  return (
    <span className="inline-flex flex-col gap-0.5">
      <span className="inline-flex items-center gap-1.5">
        <select
          // Controlled by the server's answer: a dismissed prompt or a refused
          // move leaves the order's real stage showing, and a successful one
          // arrives with the refresh.
          value={dbStatus}
          onChange={(e) => choose(e.target.value)}
          disabled={pending}
          aria-label="Change this order's stage"
          className="h-8 max-w-[132px] rounded-md border border-line bg-surface px-2 text-[12.5px] font-medium text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
        >
          <option value={dbStatus} disabled>
            {CURRENT_LABEL[dbStatus] ?? dbStatus}
          </option>
          {moves.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
          <option value={CANCEL}>Cancel order…</option>
        </select>
        {pending ? <LoaderCircle className="size-3.5 animate-spin text-muted" aria-hidden /> : null}
      </span>
      {error ? (
        <span role="alert" className="max-w-[160px] text-[11.5px] font-medium text-deal">
          {error}
        </span>
      ) : null}
    </span>
  );
}
