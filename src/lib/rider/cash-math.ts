import { addDays, istDay } from "@/lib/rider/earnings-math";

/**
 * The rider's cash position — pure, so the Cash screen's figures, the manager
 * queue's duplicate warning and the reminder rule are all one tested piece of
 * arithmetic (`data-access/rider-cash.ts` only reads rows and maps them).
 *
 * Definitions (consistent with the Manager branch's `ops_rider_cash_position`,
 * migration 0154 and 0195: collected − confirmed handovers from the rider, to a
 * manager or to the owner):
 *
 *   collected   `deliveries.cod_collected_amount` for the rider, by the IST day
 *               of `cod_collected_at`. An online-paid order is never in it.
 *   deposited   `cod_handovers` rider_to_manager or rider_to_owner from the rider,
 *               by `handover_date`. A confirmed deposit IS such a row, so it is
 *               counted once, through the handover. A submitted, disputed or
 *               withdrawn deposit is not deposited.
 *   pending     collected − deposited, never below zero (0154 reads the same).
 *   awaiting    the rider's submitted-but-undecided deposits: shown, never
 *               subtracted from `pending` until a manager confirms.
 *
 * Cash collected for Deligro is not the rider's earnings and nothing here
 * touches the salary ledger (`earnings-math.ts`); only its day helpers are
 * shared.
 */

/** Days the Cash screen's day-by-day list reaches back. */
export const CASH_DAYS_SHOWN = 30;
/** Reminders go out at most this often per rider. */
export const REMINDER_EVERY_MS = 6 * 3_600_000;
/** The most one deposit may declare, in rupees: a typo guard well above any real shift. */
export const MAX_DEPOSIT = 1_000_000;

export type DayStatus = "settled" | "pending" | "disputed";

export interface RiderCashDay {
  /** IST `YYYY-MM-DD`. */
  day: string;
  collected: number;
  deposited: number;
  status: DayStatus;
  /** The manager's note on a disputed deposit made that day; null on a day that is not disputed. */
  note: string | null;
}

export interface RiderCashSummary {
  /** COD totals of the deliveries the rider holds (assigned or picked up), still to collect. */
  toCollect: number;
  collectedToday: number;
  /** How many cash orders `collectedToday` came from. */
  cashOrdersToday: number;
  depositedToday: number;
  collectedTotal: number;
  depositedTotal: number;
  /** collected − deposited, never below zero. */
  pending: number;
  /** Submitted deposits not yet decided; not subtracted from `pending`. */
  submittedAwaiting: number;
  /** When the oldest collection still undeposited was collected; null when nothing is pending. */
  oldestUndepositedAt: string | null;
  overLimit: boolean;
  overHours: boolean;
  /** The admin thresholds the two flags were judged against (0 = that rule is off). */
  limit: number;
  maxHours: number;
  days: RiderCashDay[];
}

export interface CashCollection {
  amount: number;
  /** ISO instant (`cod_collected_at`). */
  at: string;
}

export interface CashHandoverRow {
  amount: number;
  /** IST `YYYY-MM-DD` (`handover_date`). */
  day: string;
}

export interface CashDepositRow {
  status: "submitted" | "confirmed" | "disputed" | "withdrawn";
  amount: number;
  /** ISO instant. */
  createdAt: string;
  decisionNote: string | null;
}

export interface CashDisputeRow {
  day: string;
  status: "open" | "resolved";
}

export interface CashPositionInput {
  toCollect: number;
  collections: CashCollection[];
  /** The rider's handovers to a manager or the owner, all time. */
  handovers: CashHandoverRow[];
  deposits: CashDepositRow[];
  disputes: CashDisputeRow[];
  /** `rider_cash_limit` (₹); 0 = no limit. */
  limit: number;
  /** `rider_cash_max_hours`; 0 = no limit. */
  maxHours: number;
}

const sum = <T>(rows: T[], pick: (row: T) => number): number => rows.reduce((total, row) => total + pick(row), 0);

/**
 * How much of each day's cash is still not handed over. Handovers settle the
 * oldest cash first, whatever day they were made, so Monday's cash handed over on
 * Thursday is not pending on Monday and not extra on Thursday. The days add up to
 * exactly what the person still holds.
 *
 * The one place this matching is done: the rider's Cash screen, the Finance cash
 * page, the cash report and the cash alert all use it. `days` must be the person's
 * whole history, not only the days being shown.
 */
export function pendingByDay(days: { day: string; received: number; handedOn: number }[]): Map<string, number> {
  const handedOnTotal = sum(days, (d) => d.handedOn);
  const pending = new Map<string, number>();
  let receivedThrough = 0;
  for (const d of [...days].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))) {
    receivedThrough += d.received;
    pending.set(d.day, Math.min(d.received, Math.max(0, receivedThrough - handedOnTotal)));
  }
  return pending;
}

/** `pendingByDay` over a list that holds several people's days (one row per person per day). */
export function matchCashByOwner<T extends { day: string }>(
  rows: T[],
  read: (row: T) => { owner: string; received: number; handedOn: number }
): (T & { pending: number })[] {
  const byOwner = new Map<string, { day: string; received: number; handedOn: number }[]>();
  for (const row of rows) {
    const { owner, received, handedOn } = read(row);
    const days = byOwner.get(owner) ?? [];
    days.push({ day: row.day, received, handedOn });
    byOwner.set(owner, days);
  }
  const pending = new Map([...byOwner].map(([owner, days]) => [owner, pendingByDay(days)]));
  return rows.map((row) => ({ ...row, pending: pending.get(read(row).owner)?.get(row.day) ?? 0 }));
}

/**
 * Collections oldest first; the first whose running total passes what has been
 * deposited is the oldest cash still in the rider's hand (deposits settle the
 * oldest cash first). Null when everything is covered.
 */
export function oldestUndeposited(collections: CashCollection[], depositedTotal: number): string | null {
  const ordered = [...collections].filter((c) => c.amount > 0).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let running = 0;
  for (const c of ordered) {
    running += c.amount;
    if (running > depositedTotal) return c.at;
  }
  return null;
}

export function buildCashSummary(input: CashPositionInput, now: Date = new Date()): RiderCashSummary {
  const today = istDay(now);
  const collectedTotal = sum(input.collections, (c) => c.amount);
  const depositedTotal = sum(input.handovers, (h) => h.amount);
  const pending = Math.max(0, collectedTotal - depositedTotal);
  const submittedAwaiting = sum(
    input.deposits.filter((d) => d.status === "submitted"),
    (d) => d.amount
  );

  const collectedByDay = new Map<string, number>();
  for (const c of input.collections) {
    const day = istDay(c.at);
    collectedByDay.set(day, (collectedByDay.get(day) ?? 0) + c.amount);
  }
  const depositedByDay = new Map<string, number>();
  for (const h of input.handovers) depositedByDay.set(h.day, (depositedByDay.get(h.day) ?? 0) + h.amount);

  // A disputed deposit is attributed to the day it was made; its note is the
  // manager's, newest first when a day has several.
  const disputedNote = new Map<string, string | null>();
  for (const d of [...input.deposits].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))) {
    if (d.status !== "disputed") continue;
    const day = istDay(d.createdAt);
    if (!disputedNote.has(day)) disputedNote.set(day, d.decisionNote);
  }
  const openDisputeDays = new Set(input.disputes.filter((d) => d.status === "open").map((d) => d.day));

  const pendingOn = pendingByDay(
    [...new Set([...collectedByDay.keys(), ...depositedByDay.keys()])].map((day) => ({
      day,
      received: collectedByDay.get(day) ?? 0,
      handedOn: depositedByDay.get(day) ?? 0,
    }))
  );

  const earliest = addDays(today, -(CASH_DAYS_SHOWN - 1));
  const dayKeys = new Set<string>([
    ...collectedByDay.keys(),
    ...depositedByDay.keys(),
    ...disputedNote.keys(),
    ...openDisputeDays,
  ]);
  const days: RiderCashDay[] = [...dayKeys]
    .filter((day) => day >= earliest && day <= today)
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
    .map((day) => {
      // Settled: none of that day's cash is still with the rider.
      const settled = (pendingOn.get(day) ?? 0) === 0;
      // An open dispute always shows. A disputed deposit shows until the day
      // is covered by deposits the managers confirmed.
      const disputed = openDisputeDays.has(day) || (disputedNote.has(day) && !settled);
      return {
        day,
        collected: collectedByDay.get(day) ?? 0,
        deposited: depositedByDay.get(day) ?? 0,
        status: disputed ? "disputed" : settled ? "settled" : "pending",
        // The manager's note belongs to a disputed day only; a settled day shows none.
        note: disputed ? (disputedNote.get(day) ?? null) : null,
      };
    });

  const oldestUndepositedAt = pending > 0 ? oldestUndeposited(input.collections, depositedTotal) : null;
  const overLimit = input.limit > 0 && pending > input.limit;
  const overHours =
    input.maxHours > 0 &&
    oldestUndepositedAt !== null &&
    now.getTime() - Date.parse(oldestUndepositedAt) >= input.maxHours * 3_600_000;

  return {
    toCollect: input.toCollect,
    collectedToday: collectedByDay.get(today) ?? 0,
    cashOrdersToday: input.collections.filter((c) => c.amount > 0 && istDay(c.at) === today).length,
    depositedToday: depositedByDay.get(today) ?? 0,
    collectedTotal,
    depositedTotal,
    pending,
    submittedAwaiting,
    oldestUndepositedAt,
    overLimit,
    overHours,
    limit: input.limit,
    maxHours: input.maxHours,
    days,
  };
}

/** What the rider may still declare: held cash less deposits already waiting for a decision. */
export function availableToDeclare(s: Pick<RiderCashSummary, "pending" | "submittedAwaiting">): number {
  return Math.max(0, s.pending - s.submittedAwaiting);
}

// ---------------------------------------------------------------------------
// declaring a deposit
// ---------------------------------------------------------------------------

export type DepositInputError = "invalid_amount" | "invalid_method" | "reference_required" | "exceeds_pending";

const REFERENCE_MAX = 64;

/**
 * The rider's declaration, checked against the cash they hold. Pure; the data
 * layer adds the photo and manager checks. A UPI deposit needs its reference;
 * a cash deposit drops any reference it was sent with.
 */
export function checkDeposit(
  input: { amount: unknown; method: unknown; reference?: unknown },
  position: Pick<RiderCashSummary, "pending" | "submittedAwaiting">
):
  | { ok: true; amount: number; method: "cash" | "upi"; reference: string | null }
  | { ok: false; error: DepositInputError; pending?: number; available?: number } {
  const { amount } = input;
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0 || amount > MAX_DEPOSIT) {
    return { ok: false, error: "invalid_amount" };
  }
  if (input.method !== "cash" && input.method !== "upi") return { ok: false, error: "invalid_method" };
  const reference = typeof input.reference === "string" ? input.reference.trim() : "";
  if (input.method === "upi" && (reference === "" || reference.length > REFERENCE_MAX)) {
    return { ok: false, error: "reference_required" };
  }
  const available = availableToDeclare(position);
  if (amount > available) {
    return { ok: false, error: "exceeds_pending", pending: position.pending, available };
  }
  return { ok: true, amount, method: input.method, reference: input.method === "upi" ? reference : null };
}

// ---------------------------------------------------------------------------
// the manager's duplicate warning
// ---------------------------------------------------------------------------

export interface HandoverForDup {
  leg: string;
  fromUser: string | null;
  amount: number;
  /** IST `YYYY-MM-DD`. */
  handoverDate: string;
}

/**
 * What is already recorded as handed over by this rider on `day`: the manager
 * may have written the same handover directly on /manager/cash. The deposit
 * queue shows it, and confirming a deposit while it is above zero asks "Already
 * recorded ₹X today — confirm anyway?", so the same cash is never silently
 * counted twice.
 */
export function sameDayHandoverTotal(handovers: HandoverForDup[], riderId: string, day: string): number {
  return sum(
    handovers.filter((h) => h.leg !== "manager_to_owner" && h.fromUser === riderId && h.handoverDate === day),
    (h) => h.amount
  );
}

// ---------------------------------------------------------------------------
// reminders
// ---------------------------------------------------------------------------

/** Why a rider is reminded, or null. The throttle is `reminderDue`. */
export function reminderReason(s: Pick<RiderCashSummary, "overLimit" | "overHours">): "limit" | "hours" | "both" | null {
  if (s.overLimit && s.overHours) return "both";
  if (s.overLimit) return "limit";
  if (s.overHours) return "hours";
  return null;
}

/** At most one reminder per rider every 6 hours. */
export function reminderDue(lastSentAt: string | null | undefined, now: Date): boolean {
  if (!lastSentAt) return true;
  const last = Date.parse(lastSentAt);
  return !Number.isFinite(last) || now.getTime() - last >= REMINDER_EVERY_MS;
}
// ---------------------------------------------------------------------------
// the thresholds (Admin → Settings → Riders)
// ---------------------------------------------------------------------------

/** The most the 0085 CHECKs allow. */
export const CASH_LIMIT_MAX = 100_000;
export const CASH_HOURS_MAX = 720;

/**
 * Read the two thresholds off the settings form. Not posted keeps what is
 * stored; posted must be a whole number of rupees / hours from 0 (off) to the
 * 0085 maximum — a negative, fractional, junk or too-large value is REFUSED,
 * not clamped, so a typo cannot silently become a limit nobody chose.
 */
export function parseCashLimits(
  raw: { limit?: unknown; maxHours?: unknown },
  current: { limit: number; maxHours: number }
): { ok: true; limit: number; maxHours: number } | { ok: false; error: string } {
  const read = (value: unknown, max: number, keep: number, label: string) => {
    if (value === undefined || value === null) return { ok: true as const, value: keep };
    const text = typeof value === "string" ? value.trim() : String(value);
    if (text === "") return { ok: true as const, value: keep };
    const n = /^\d{1,9}$/.test(text) ? Number(text) : Number.NaN;
    if (!Number.isInteger(n) || n > max) {
      return { ok: false as const, error: `${label} must be a whole number from 0 to ${max.toLocaleString("en-IN")}.` };
    }
    return { ok: true as const, value: n };
  };
  const limit = read(raw.limit, CASH_LIMIT_MAX, current.limit, "The cash limit");
  if (!limit.ok) return limit;
  const hours = read(raw.maxHours, CASH_HOURS_MAX, current.maxHours, "The hours limit");
  if (!hours.ok) return hours;
  return { ok: true, limit: limit.value, maxHours: hours.value };
}
