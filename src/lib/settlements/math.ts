/**
 * Pure settlement arithmetic — shared by preview, create, the order-payout
 * screen and the reports, so no two screens can compute a different number for
 * the same order.
 *
 * Everything here is whole rupees and integer arithmetic. That is the entire
 * strategy for "never off by ₹1": there are no floats to accumulate error, each
 * deduction is rounded exactly once at the point it is derived, and a
 * settlement total is the plain integer sum of the line integers that were
 * stored — never a re-derivation from a rate. `checkTotals` below asserts that
 * property rather than trusting it.
 *
 * The subtraction, in the order the statement prints it:
 *
 *   order total            what the customer paid
 *   − delivery fee         platform's
 *   − GST / taxes          the government's
 *   − tip                  the rider's, in full
 *   ─────────────────────
 *   = food value           the vendor's share of the bill
 *   − platform commission  commissionPct of food value
 *   − GST on commission    commissionGstPct of that commission
 *   − other charges        fixed per-order deduction (packaging, gateway)
 *   ─────────────────────
 *   = vendor payout        before refunds
 *
 * Deligro receives the customer's money and pays the shop on its settlement:
 *   online paid → the money reached Deligro through the gateway.
 *   cash (COD)  → the rider collected it and it comes up rider → manager → owner.
 *                 The rider pays the shop nothing at pickup (owner, 2026-11-04).
 * Both remit `vendorNet` (less refunds). Only an order whose money Deligro never
 * received (an online payment that failed) has nothing to remit.
 *
 * A coupon complicates the first line only. `orders.total` is what the customer
 * paid, and since 0031 that is net of any discount — so reading it as the food
 * value made the shop fund every platform promotion. Since 0041 the order also
 * records WHO funded it, and a platform-funded discount is added back before
 * the food value is struck: see `platformFunded` below.
 */

/**
 * One dish on an order, as it was named when it was sold.
 *
 * Lives here rather than beside the query that loads it because the payout
 * tables are rendered from Client Components, and `data-access/admin-settlements`
 * is `server-only` — importing a formatting helper out of it would drag the
 * service-role module graph into the browser bundle.
 */
export interface OrderLineItem {
  name: string;
  qty: number;
}

/** "Chicken Biryani ×2 · Coke" — the items on one line, for a table cell. */
export function itemsLabel(items: OrderLineItem[]): string {
  return items
    .map((i) => (i.qty > 1 ? `${i.name} ×${i.qty}` : i.name))
    .join(" · ");
}

export type SettlementPaymentMethod = "cod" | "online" | null;
export type SettlementPaymentStatus =
  | "pending"
  | "authorized"
  | "paid"
  | "failed"
  | "refunded"
  | null;

export type SettlementDiscountFunding = "platform" | "vendor" | null;

export interface SettlementOrderInput {
  total: number;
  deliveryFee: number;
  taxAmount: number;
  tip: number;
  /** `orders.discount` (0031). Rupees the customer did not pay. */
  discount?: number;
  /**
   * `orders.discount_funded_by` (0041).
   *
   * **Null is treated as vendor-absorbed**, which is what every order placed
   * before 0041 silently was. That is deliberately not the *fair* reading —
   * every coupon before 0041 was platform-wide, so no shop ever opted in — but
   * re-pricing a settled backlog off a column that did not exist when those
   * orders were taken is an operator's decision, not a migration's side effect.
   * Backfilling `discount_funded_by = 'platform'` on the old rows is what makes
   * those vendors whole, and it is one statement when someone chooses to.
   */
  discountFundedBy?: SettlementDiscountFunding;
  commissionPct: number;
  /** GST charged on the platform commission, whole percent. */
  commissionGstPct?: number;
  /** Fixed deduction for this order, whole rupees. */
  otherCharges?: number;
  paymentMethod: SettlementPaymentMethod;
  paymentStatus: SettlementPaymentStatus;
  /** Sum of approved refund amounts on this order, whole rupees. */
  approvedRefunds: number;
}

export interface SettlementOrderBreakdown {
  /** What the customer paid, for the top of the statement. */
  orderTotal: number;
  deliveryFee: number;
  taxAmount: number;
  tip: number;
  foodGross: number;
  /** The part of the order's discount the platform paid for. Added back into `foodGross`. */
  platformDiscount: number;
  commission: number;
  commissionGst: number;
  otherCharges: number;
  /** foodGross − commission − commissionGst − otherCharges. */
  vendorNet: number;
  refundRecovered: number;
  contribution: number;
  /** True when platform held the customer's money and owes the vendor. */
  remitsVendor: boolean;
}

/**
 * Did the platform collect this order's money, and so owe the shop its share?
 *
 * Cash always does: only delivered orders are settled, and on a delivered cash
 * order the rider took the money, which is then Deligro's to pass on. Its
 * `payment_status` says nothing here, so it is not read.
 *
 * A refunded online order still counts: the gateway refund flips
 * `payment_status` to 'refunded' (see refunds.ts), but the refund itself is
 * already carried by `approvedRefunds`. Treating 'refunded' as "the platform
 * never held the money" charged the shop the whole food value a second time.
 */
export function platformHeldPayment(
  method: SettlementPaymentMethod,
  status: SettlementPaymentStatus
): boolean {
  if (method === "cod") return true;
  return method === "online" && (status === "paid" || status === "refunded");
}

/** Everything the platform keeps from this order, before refunds. */
export function platformDeductions(
  b: Pick<
    SettlementOrderBreakdown,
    "commission" | "commissionGst" | "otherCharges"
  >
): number {
  return b.commission + b.commissionGst + b.otherCharges;
}

/**
 * What the platform gave away on this order out of its own margin.
 *
 * Anything not explicitly marked `'platform'` is the shop's — including a null,
 * for the reason on `discountFundedBy`. Erring towards "the shop funded it"
 * keeps this from quietly increasing a payout on incomplete data; the shop is
 * made whole by recording the funder, which every order has done since 0041.
 */
function platformFundedDiscount(input: {
  discount?: number;
  discountFundedBy?: SettlementDiscountFunding;
}): number {
  if (input.discountFundedBy !== "platform") return 0;
  return Math.max(0, Math.round(input.discount ?? 0));
}

function foodGrossFromOrder(input: {
  total: number;
  deliveryFee: number;
  taxAmount: number;
  tip: number;
  discount?: number;
  discountFundedBy?: SettlementDiscountFunding;
}): number {
  return Math.max(
    0,
    Math.round(input.total) -
      Math.round(input.deliveryFee) -
      Math.round(input.taxAmount) -
      Math.round(input.tip) +
      // The shop sold this much food. That the platform chose to charge the
      // customer less for it is between the platform and the customer.
      platformFundedDiscount(input)
  );
}

/**
 * An order's food value — the shop's sale — without pricing the deductions:
 * what the dashboard and analytics call "sales". The same figure a settlement
 * line calls `foodGross`, by construction.
 */
export function orderFoodValue(input: {
  total: number;
  deliveryFee: number;
  taxAmount: number;
  tip: number;
  discount?: number;
  discountFundedBy?: SettlementDiscountFunding;
}): number {
  return foodGrossFromOrder(input);
}

/**
 * A percentage of whole rupees, to the nearest rupee, half up, in whole numbers only:
 * the rate as hundredths of a percent (29% = 2900). `50 * (29 / 100)` is
 * 14.499999999999998 to a computer, which charged ₹14 on ₹14.50. The database's copy is
 * `ops_pct_of()` (migration 0216).
 */
export function percentOf(amount: number, pct: number): number {
  const base = Math.max(0, Math.round(amount));
  const hundredths = Math.round(clampPct(pct) * 100);
  return Math.floor((base * hundredths * 2 + 10_000) / 20_000);
}

function commissionOn(foodGross: number, commissionPct: number): number {
  return percentOf(foodGross, commissionPct);
}

/**
 * GST is charged on the COMMISSION, not on the food. Deriving it from the food
 * value instead is the mistake this signature exists to make impossible — it
 * would be roughly five times too large at an 18% rate.
 */
function gstOnCommission(
  commission: number,
  commissionGstPct: number
): number {
  return percentOf(commission, commissionGstPct);
}

function clampPct(pct: number): number {
  if (!Number.isFinite(pct)) return 0;
  return Math.min(100, Math.max(0, pct));
}

export function breakdownOrder(
  input: SettlementOrderInput
): SettlementOrderBreakdown {
  const orderTotal = Math.round(input.total);
  const deliveryFee = Math.round(input.deliveryFee);
  const taxAmount = Math.round(input.taxAmount);
  const tip = Math.round(input.tip);

  const foodGross = foodGrossFromOrder(input);
  const platformDiscount = platformFundedDiscount(input);
  const commission = commissionOn(foodGross, input.commissionPct);
  const commissionGst = gstOnCommission(commission, input.commissionGstPct ?? 0);
  const otherCharges = Math.max(0, Math.round(input.otherCharges ?? 0));

  // Never bill a vendor more than the food was worth. Without the floor, a
  // ₹40 order against a fixed ₹50 packaging charge produces a negative payout
  // on an ONLINE order — i.e. the platform quietly clawing back money it never
  // held. The clamp is applied to the deduction stack rather than to the net so
  // that what is deducted and what is paid still add up to the food value.
  const deductions = Math.min(foodGross, commission + commissionGst + otherCharges);
  const vendorNet = foodGross - deductions;

  const remitsVendor = platformHeldPayment(
    input.paymentMethod,
    input.paymentStatus
  );
  const refundRecovered = Math.max(0, Math.round(input.approvedRefunds));

  // When Deligro holds the payment, restoring the discount into `foodGross`
  // above is already the whole fix — `vendorNet` carries it. The other branch is
  // an order Deligro was never paid for: the shop's food money is not there to
  // send, so the line carries only the deductions and any Deligro-funded discount.
  const contribution = remitsVendor
    ? vendorNet - refundRecovered
    : platformDiscount - deductions - refundRecovered;

  return {
    orderTotal,
    deliveryFee,
    taxAmount,
    tip,
    foodGross,
    platformDiscount,
    // Report the clamped figures, not the notional ones: the statement must
    // show what was actually taken, or it will not reconcile with the payout.
    commission: Math.min(commission, deductions),
    commissionGst: Math.min(commissionGst, Math.max(0, deductions - commission)),
    otherCharges: Math.max(0, deductions - commission - commissionGst),
    vendorNet,
    refundRecovered,
    contribution,
    remitsVendor,
  };
}

/** The shop's money on one order, as its settlement line stored it. */
export type StoredLineAmounts = Pick<
  SettlementOrderBreakdown,
  "foodGross" | "commission" | "commissionGst" | "otherCharges" | "vendorNet"
>;

/**
 * An order that has been paid, at the amounts it was paid at. `breakdownOrder`
 * prices at today's rate, so a rate change after payment used to rewrite what
 * the shop had already been paid. Refunds stay live: one approved after payment
 * still comes off, exactly as before.
 */
export function withStoredAmounts<T extends SettlementOrderBreakdown>(
  line: T,
  stored: StoredLineAmounts
): T {
  const vendorNet = stored.vendorNet;
  return {
    ...line,
    ...stored,
    contribution: line.remitsVendor
      ? vendorNet - line.refundRecovered
      : line.platformDiscount - (stored.foodGross - vendorNet) - line.refundRecovered,
  };
}

/** Rates are set in steps; a rate worked back from rupees is looked for at the coarsest first. */
const RATE_STEPS = [5, 1, 0.5, 0.25, 0.1, 0.05, 0.01];

/**
 * The percentage a settlement's stored rupees were worked out with. The rate is
 * not stored, only the rounded amounts, so it is worked back from them:
 * today's rate when it gives every stored amount, else the one round rate that
 * does, else the effective percentage to one decimal.
 */
export function appliedRatePct(
  lines: { base: number; amount: number }[],
  currentPct: number
): number {
  const used = lines.filter((l) => l.base > 0);
  if (used.length === 0) return currentPct;
  // Amounts stored before 0216 may be ₹1 lower on an exact half rupee; the rate is the same.
  const gives = (pct: number) =>
    used.every(
      (l) => percentOf(l.base, pct) === l.amount || Math.round(l.base * (clampPct(pct) / 100)) === l.amount
    );
  if (gives(currentPct)) return currentPct;

  // Each line allows [amount − 0.5, amount + 0.5) / base; the rate is in all of them.
  const low = Math.max(0, ...used.map((l) => ((l.amount - 0.5) / l.base) * 100));
  const high = Math.min(100, ...used.map((l) => ((l.amount + 0.5) / l.base) * 100));
  for (const step of RATE_STEPS) {
    const first = Math.ceil(low / step - 1e-9);
    const last = Math.floor(high / step + 1e-9);
    if (last < first) continue;
    // More than one round rate fits: do not pick one of them at random.
    if (last - first > 3) break;
    const fits: number[] = [];
    for (let i = first; i <= last; i++) {
      const pct = Math.round(i * step * 100) / 100;
      if (gives(pct)) fits.push(pct);
    }
    if (fits.length === 1) return fits[0];
    if (fits.length > 1) break;
  }
  const base = used.reduce((sum, l) => sum + l.base, 0);
  const amount = used.reduce((sum, l) => sum + l.amount, 0);
  return Math.round((amount / base) * 1000) / 10;
}

/**
 * The terms a settlement was priced with, from its stored lines (or its stored
 * totals, once a cancelled payment has no lines left). Lines whose charges were
 * capped at the food value say nothing about the rate and are left out.
 */
export function appliedTerms(
  lines: StoredLineAmounts[],
  totals: Pick<StoredLineAmounts, "foodGross" | "commission" | "commissionGst">,
  current: { commissionPct: number; commissionGstPct: number; otherChargesPerOrder: number }
): { commissionPct: number; commissionGstPct: number; otherChargesPerOrder: number } {
  const uncapped = lines.filter((l) => l.vendorNet > 0);
  const rows = lines.length > 0 ? uncapped : [totals];
  return {
    commissionPct: appliedRatePct(
      rows.map((l) => ({ base: l.foodGross, amount: l.commission })),
      current.commissionPct
    ),
    commissionGstPct: appliedRatePct(
      rows.map((l) => ({ base: l.commission, amount: l.commissionGst })),
      current.commissionGstPct
    ),
    otherChargesPerOrder: uncapped.length
      ? Math.max(...uncapped.map((l) => l.otherCharges))
      : current.otherChargesPerOrder,
  };
}

/**
 * What to recover from a vendor for a refund approved AFTER their payout was
 * paid. Rate-free by construction: a refund enters a settlement line's
 * contribution one-for-one (`vendorNet − refund` online, `… − refund` on COD),
 * so what a new refund changed is the refund the stored line has not counted
 * yet, less anything an earlier correction on this order already recovered.
 *
 * Re-pricing the order with the vendor's CURRENT commission and subtracting the
 * stored contribution looked equivalent, but folded any rate change since
 * settlement into the correction (settled at 10%, rate now 15%, ₹100 refund →
 * ₹150 recovered).
 */
export function correctionDelta(input: {
  approvedRefundsNow: number;
  refundAlreadyInLine: number;
  priorCorrections: number;
}): number {
  const now = Math.max(0, Math.round(input.approvedRefundsNow));
  const inLine = Math.max(0, Math.round(input.refundAlreadyInLine));
  const prior = Math.max(0, Math.round(input.priorCorrections));
  return Math.max(0, now - inLine - prior);
}

/**
 * How much too low stored cash lines are, from before migration 0185 when a cash
 * order was priced as "the shop owes Deligro". Stored statements are never
 * rewritten, so this is how a paid one says what the shop should have got and an
 * unpaid draft gets rebuilt. 0 for lines priced under the current rule.
 */
export function oldCashRuleShortfall(
  lines: {
    paymentMethod: SettlementPaymentMethod;
    vendorNet: number;
    refundRecovered: number;
    contribution: number;
  }[]
): number {
  return lines.reduce((sum, line) => {
    if (line.paymentMethod !== "cod") return sum;
    return sum + Math.max(0, line.vendorNet - line.refundRecovered - line.contribution);
  }, 0);
}

export interface SettlementTotals {
  foodGross: number;
  commission: number;
  commissionGst: number;
  otherCharges: number;
  refundsRecovered: number;
  netPayable: number;
}

export type SummableLine = Pick<
  SettlementOrderBreakdown,
  | "foodGross"
  | "commission"
  | "commissionGst"
  | "otherCharges"
  | "refundRecovered"
  | "contribution"
>;

/**
 * The header figures, as the integer sum of the line figures. Nothing is
 * recomputed from a rate here — that is what guarantees the statement's rows
 * add up to its footer for every rounding case, including the ones where
 * `round(sum)` and `sum(round)` differ.
 */
export function sumSettlementTotals(lines: SummableLine[]): SettlementTotals {
  const totals: SettlementTotals = {
    foodGross: 0,
    commission: 0,
    commissionGst: 0,
    otherCharges: 0,
    refundsRecovered: 0,
    netPayable: 0,
  };
  for (const line of lines) {
    totals.foodGross += line.foodGross;
    totals.commission += line.commission;
    totals.commissionGst += line.commissionGst;
    totals.otherCharges += line.otherCharges;
    totals.refundsRecovered += line.refundRecovered;
    totals.netPayable += line.contribution;
  }
  return totals;
}

/**
 * A vendor's forecast payout for a period, as the Earnings screen renders it.
 *
 * Declared here rather than beside `settlementEstimateFor` because that module
 * is `server-only` and this is the shape a client component receives — putting
 * it in the arithmetic module keeps the vendor's panel from importing (even
 * type-only) out of the service-role data layer.
 *
 * `grossRevenue` rides along on purpose: it is the sum of `orders.total` that
 * the Earnings screen used to present as "your settlement estimate", and showing
 * it next to the real net is how a vendor who forecast off it sees the gap.
 */
export interface VendorSettlementEstimate extends SettlementTotals {
  commissionPct: number;
  commissionGstPct: number;
  otherChargesPerOrder: number;
  orderCount: number;
  /** Not a payout. What the customers paid, in full. */
  grossRevenue: number;
  /** Delivered in the window but already paid out, so excluded above. */
  settledCount: number;
}

/**
 * Does this settlement add up? Returns the mismatch in rupees, or 0.
 *
 * Called before a draft is written and again when a statement is rendered. It
 * cannot fail while both sides come from `sumSettlementTotals` — which is the
 * point: it is a tripwire for the day someone adds a deduction to the line and
 * forgets the header, and it costs one pass over an array to keep.
 */
export function checkTotals(
  header: SettlementTotals,
  lines: SummableLine[]
): number {
  const recomputed = sumSettlementTotals(lines);
  return (
    Math.abs(header.foodGross - recomputed.foodGross) +
    Math.abs(header.commission - recomputed.commission) +
    Math.abs(header.commissionGst - recomputed.commissionGst) +
    Math.abs(header.otherCharges - recomputed.otherCharges) +
    Math.abs(header.refundsRecovered - recomputed.refundsRecovered) +
    Math.abs(header.netPayable - recomputed.netPayable)
  );
}
