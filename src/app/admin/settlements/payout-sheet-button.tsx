"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { downloadBrandedWorkbook } from "@/lib/reports/xlsx";
import { payoutSheetAction } from "./actions";

/**
 * Settlements → "Payout sheet": one Excel row per shop owed money, with the
 * account holder, account number, IFSC, bank and UPI on file and the amount,
 * so the owner can enter the payments at the bank (they are made outside the
 * app). Same figures as "Shops to pay". After paying, mark the shops paid here
 * with the bank's reference, as today.
 */
export function PayoutSheetButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const res = await payoutSheetAction();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (res.rows.length === 0) {
        setError("No shop is owed money right now.");
        return;
      }
      const total = res.rows.reduce((n, r) => n + r.amount, 0);
      // Payments already built and not yet finished: still owed, listed apart so
      // nothing is counted twice and no shop silently drops off the sheet.
      const unfinished = res.rows.reduce((n, r) => n + r.unfinishedAmount, 0);
      const missing = res.rows.filter((r) => !r.accountNumber && !r.upiId).length;
      await downloadBrandedWorkbook({
        filename: "payout-sheet",
        sheetName: "Payouts",
        title: "Payout sheet: shops to pay",
        subtitle: "Delivered orders not yet in any payment. Pay at the bank, then mark each shop paid in Settlements with the bank reference.",
        meta: [
          ["Shops", res.rows.length],
          ["Total to pay (₹)", total],
          ...(unfinished ? ([["Also owed in unfinished payments (₹)", unfinished]] as [string, number][]) : []),
          ...(missing ? ([["No bank or UPI on file", `${missing} shop${missing === 1 ? "" : "s"}`]] as [string, string][]) : []),
          ...(res.truncated ? ([["Note", "Very large ledger: the figures are a floor."]] as [string, string][]) : []),
        ],
        columns: [
          { key: "shop", label: "Shop" },
          { key: "accountName", label: "Account holder" },
          { key: "accountNumber", label: "Account number" },
          { key: "ifsc", label: "IFSC" },
          { key: "bank", label: "Bank" },
          { key: "upi", label: "UPI" },
          { key: "amount", label: "Amount (₹)" },
          { key: "unfinished", label: "In unfinished payment (₹)" },
          { key: "orders", label: "Orders" },
          { key: "period", label: "Orders from – to" },
          { key: "waiting", label: "Days waiting" },
        ],
        rows: res.rows.map((r) => ({
          shop: r.restaurantName,
          accountName: r.accountName ?? "",
          // Written as a text cell, so Excel can't turn a long account number into 1.2E+13.
          accountNumber: r.accountNumber ?? (r.upiId ? "" : "NOT ON FILE"),
          ifsc: r.ifsc ?? "",
          bank: r.bankName ?? "",
          upi: r.upiId ?? "",
          amount: r.amount,
          unfinished: r.unfinishedAmount,
          orders: r.orderCount,
          period: r.from && r.to ? `${r.from} – ${r.to}` : "",
          waiting: r.waitingDays,
        })),
        totals: { shop: "Total", amount: total, unfinished },
      });
    } catch {
      setError("Couldn't make the sheet. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-3">
      {error ? <span className="text-[12px] text-muted">{error}</span> : null}
      <button type="button" onClick={download} disabled={busy} className="c-btn c-btn-outline disabled:opacity-50">
        <Download className="size-4" />
        {busy ? "Preparing…" : "Payout sheet"}
      </button>
    </span>
  );
}
