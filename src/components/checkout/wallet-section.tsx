"use client";

import { Coins } from "lucide-react";
import { formatINR } from "@/lib/utils/format";

/**
 * "Use my wallet" at checkout. 1 point = ₹1. The customer picks any whole amount up to
 * their balance and the bill. A preview: the server takes the points under a lock when
 * the order is placed.
 */
export function WalletSection({
  balance,
  max,
  use,
  amount,
  cashDue,
  online,
  onUse,
  onAmount,
}: Readonly<{
  balance: number;
  /** The most they can use on this bill. */
  max: number;
  use: boolean;
  /** Text in the amount box. */
  amount: string;
  /** What is left for the rider to collect. */
  cashDue: number;
  /** Paying online: points don't combine with the gateway yet. */
  online: boolean;
  onUse: (use: boolean) => void;
  onAmount: (amount: string) => void;
}>) {
  return (
    <section className="card p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-ink">
          <Coins className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold">Use my wallet</p>
          <p className="text-xs text-muted">
            {`You have ${Math.floor(balance)} points (1 point = ₹1)`}
          </p>
        </div>
        <input
          type="checkbox"
          role="switch"
          aria-label="Use my wallet"
          checked={use && !online}
          disabled={online}
          onChange={(e) => onUse(e.target.checked)}
          className="size-5 shrink-0 accent-[var(--accent)] disabled:opacity-50"
        />
      </div>
      {online ? (
        <p className="mt-2 text-xs text-muted">
          Points can only be used on cash orders for now.
        </p>
      ) : null}
      {use && !online ? (
        <div className="mt-3 space-y-2 border-t border-line pt-3">
          <label className="flex items-center justify-between gap-3 text-sm font-semibold">
            Points to use
            <input
              inputMode="numeric"
              value={amount}
              // The point is kept while typing: dropping it turned 12.7 into 127.
              onChange={(e) =>
                onAmount(e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1"))
              }
              onBlur={() => onAmount(String(Math.min(Math.floor(Number(amount) || 0), max)))}
              className="w-24 rounded-xl border border-line bg-surface px-3 py-2 text-right text-base font-bold"
              aria-describedby="wallet-points-max"
            />
          </label>
          <p id="wallet-points-max" className="text-xs text-muted">
            {`You can use up to ${max} on this order.`}
          </p>
          <p className="text-[13px] font-semibold">
            {cashDue > 0
              ? `Pay the rider ${formatINR(cashDue)} in cash.`
              : "Your points cover this order. Nothing to pay the rider."}
          </p>
        </div>
      ) : null}
    </section>
  );
}
