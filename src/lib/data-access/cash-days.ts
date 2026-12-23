import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { CashManagerDay, CashRiderDay } from "@/lib/ops/finance-rollup";
import { matchCashByOwner } from "@/lib/rider/cash-math";
import { istDateKey } from "@/lib/utils/ist-time";

/** Before the first order: the start of "every rupee ever collected". */
const FIRST_CASH_DAY = "2020-01-01";

export type RiderCashDayRow = CashRiderDay & { pending: number };
export type ManagerCashDayRow = CashManagerDay & { pending: number };

/**
 * Cash collected and handed over per person and India day (ops_cash_reconciliation),
 * with what of each day's cash has still not been handed over.
 *
 * The whole ledger up to today is read and matched oldest first, and only then cut
 * to the days asked for: cash collected on Monday is often handed over on Thursday,
 * so a day (or a range) compared with only its own deposits reports paid-in cash as
 * missing. Same matching as the rider's own Cash screen, so the two always agree.
 *
 * Service role: the caller has already checked who is asking and passes its zones.
 */
export async function loadCashDays(q: {
  /** Null: every zone. */
  zoneIds: readonly string[] | null;
  from: string;
  to: string;
  riderId?: string | null;
}): Promise<{ riders: RiderCashDayRow[]; managers: ManagerCashDayRow[] }> {
  const today = istDateKey();
  const { data, error } = await createAdminClient().rpc("ops_cash_reconciliation", {
    p_zone_ids: q.zoneIds === null ? null : [...q.zoneIds],
    p_from: FIRST_CASH_DAY,
    p_to: q.to > today ? q.to : today,
    p_rider: q.riderId ?? null,
  });
  if (error) throw error;
  const res = (data ?? {}) as { riders?: CashRiderDay[]; managers?: CashManagerDay[] };
  const inRange = (r: { day: string }) => r.day >= q.from && r.day <= q.to;
  return {
    riders: matchCashByOwner(res.riders ?? [], (r) => ({ owner: r.riderId, received: Number(r.collected), handedOn: Number(r.deposited) })).filter(inRange),
    managers: matchCashByOwner(res.managers ?? [], (m) => ({ owner: m.managerId, received: Number(m.received), handedOn: Number(m.handedOn) })).filter(inRange),
  };
}
