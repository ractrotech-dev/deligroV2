/**
 * QA: the money screens on a shop with more orders than one API answer holds, and after a
 * commission change. Runs the app's own data modules against every migration on a throwaway
 * PGlite database, with the hosted API's limits (1,000 rows, a few hundred ids per URL).
 *
 *   - 1,040 orders, 1,000 of them paid: "Pay a shop" said there was nothing to pay (F2-02).
 *   - 2,500 unpaid orders: preview, payment, statement and the shop's own figures (F2-02).
 *   - 1,040 one-order payments: none may be paid twice (F2-02).
 *   - rate changed after payment: what was paid stays what was paid (F2-07).
 *   - cash handed over days later, delivered without cash, cash on a cancelled order (F2-03, 05, 06).
 *   - a week is the orders delivered in it, not the ones placed in it (F2-17).
 *
 * Usage: npx tsx -r ./scripts/qa/_local-db-stub.cjs scripts/qa/finance-large-shops.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { freshChain } from "./sql/chain-lib.mjs";
import { pgliteClient } from "./_pglite-client";
import { appliedRatePct, appliedTerms, breakdownOrder } from "../../src/lib/settlements/math";

let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 600)}` : ""}`);
};
const u = (n: number) => `00000000-0000-4000-8000-0000000f${String(n).padStart(4, "0")}`;
const [ADMIN, CUST, RIDER, RIDER2, MGR, OWNER, ZONE, MID, BIG, EARLY, SMALL, PAY_MID, PAY_SMALL] = Array.from({ length: 13 }, (_, i) => u(i + 1));

// Written out here, not imported: food ₹150–₹210, 10% rounded to the rupee.
const FOOD = "150 + (i % 7) * 10";
const foodOf = (i: number) => 150 + (i % 7) * 10;
const shareOf = (i: number) => foodOf(i) - Math.round(foodOf(i) * 0.1);
const sumTo = (from: number, to: number, f: (i: number) => number) => {
  let s = 0;
  for (let i = from; i <= to; i++) s += f(i);
  return s;
};

async function main() {
  console.log("── the rate a statement was priced at ──");
  check("today's rate, when it gives the stored amounts", appliedRatePct([{ base: 209, amount: 31 }, { base: 180, amount: 27 }], 15) === 15);
  check("an earlier round rate is found from the rupees", appliedRatePct([{ base: 300, amount: 30 }, { base: 124, amount: 12 }], 20) === 10);
  check("a rate of 12.5% is found", appliedRatePct([{ base: 1000, amount: 125 }, { base: 333, amount: 42 }], 10) === 12.5);
  check("lines at two rates give the effective one, not a guess", appliedRatePct([{ base: 1000, amount: 100 }, { base: 1000, amount: 200 }], 10) === 15);
  check("an amount too small to tell keeps the effective one", appliedRatePct([{ base: 5, amount: 1 }], 50) === 20);
  check("nothing sold keeps today's", appliedRatePct([], 10) === 10);
  let found = 0;
  let tried = 0;
  for (const pct of [2.5, 5, 7.25, 8, 10, 12.5, 15, 18, 20, 22.75]) {
    for (const gst of [0, 18]) {
      const lines = Array.from({ length: 40 }, (_, i) => breakdownOrder({ total: 400 + i * 37, deliveryFee: 20, taxAmount: 15, tip: 0, commissionPct: pct,
        commissionGstPct: gst, otherCharges: 5, paymentMethod: "cod", paymentStatus: "pending", approvedRefunds: 0 }));
      const totals = { foodGross: 0, commission: 0, commissionGst: 0 };
      const terms = appliedTerms(lines, totals, { commissionPct: 11, commissionGstPct: 9, otherChargesPerOrder: 0 });
      tried++;
      if (terms.commissionPct === pct && (gst === 0 ? terms.commissionGstPct === 0 : Math.abs(terms.commissionGstPct - gst) <= 0.5) && terms.otherChargesPerOrder === 5) found++;
    }
  }
  check(`rates worked back from 40 orders each: ${found} of ${tried}`, found === tried);

  const { db, err } = await freshChain();
  if (err) throw new Error(`the migration chain does not apply: ${err}`);
  const client = pgliteClient(db);
  (globalThis as any).__db = client;
  const own = async (sql: string) => {
    await db.exec(`select set_config('test.jwt','{"role":"service_role"}',false);`);
    try {
      return (await db.query(sql)).rows as any[];
    } finally {
      await db.exec(`select set_config('test.jwt','',false);`);
    }
  };

  await own(`insert into auth.users (id) select unnest(array['${[ADMIN, CUST, RIDER, RIDER2, MGR, OWNER].join("','")}']::uuid[])`);
  await own(`insert into public.profiles (id, role, full_name) values ('${ADMIN}','admin','A'),('${CUST}','customer','C'),('${RIDER}','driver','R'),
    ('${RIDER2}','driver','R2'),('${MGR}','manager','M'),('${OWNER}','restaurant','V') on conflict (id) do update set role = excluded.role, full_name = excluded.full_name`);
  await own(`with c as (insert into public.cities (name, slug) values ('Testville','testville') returning id)
    insert into public.delivery_zones (id, city_id, name, slug, center_lat, center_lng) select '${ZONE}', id, 'Zed', 'zed', 21.71, 81.53 from c`);
  await own(`insert into public.platform_settings (id, vendor_commission_pct, commission_gst_pct) values (true,10,0)
    on conflict (id) do update set vendor_commission_pct=10, commission_gst_pct=0`);
  await db.exec(`begin; select set_config('deligro.ops_settings','on',true); update public.platform_settings set allow_single_admin_payments=true; commit;`);
  await own(`insert into public.restaurants (id, slug, name, owner_id, approved, is_open, lat, lng, zone_id, commission_pct) values
    ${[MID, BIG, EARLY, SMALL].map((id, i) => `('${id}','s${i}','Shop ${i}','${OWNER}',true,true,21.71,81.53,'${ZONE}',null)`).join(",")}`);
  await own(`insert into public.staff_zones (user_id, zone_id) values ('${RIDER}','${ZONE}'),('${RIDER2}','${ZONE}'),('${MGR}','${ZONE}') on conflict do nothing`);
  await db.exec(`create or replace function public.restaurant_status_now(p_restaurant uuid, p_at timestamptz default now()) returns text language sql stable as $$ select 'open' $$;`);

  const delivered = async (shop: string, count: number) => {
    await own(`insert into public.orders (customer_id, restaurant_id, address, payment_method)
      select '${CUST}','${shop}','{"label":"H","line":"x","lat":21.72,"lng":81.54}'::jsonb,'cod' from generate_series(1,${count})`);
    // Dishes first: adding one makes the database work the bill out again.
    await own(`insert into public.order_items (order_id, name, qty, price) select id, 'Dish', 1, 100 from public.orders where restaurant_id='${shop}'`);
    // Several orders share each minute, so a page boundary falls between equal times.
    await own(`with n as (select id, row_number() over (order by id) i from public.orders where restaurant_id='${shop}')
      update public.orders o set total = ${FOOD} + 25, delivery_fee = 20, tax_amount = 5,
        created_at = '2026-10-01T06:00:00Z'::timestamptz + (n.i / 5) * interval '1 minute' from n where n.id = o.id`);
    for (const s of ["kitchen", "ready", "on_the_way", "delivered"]) await own(`update public.orders set status='${s}' where restaurant_id='${shop}'`);
  };
  /** The first `n` orders (oldest) as one paid payment at 10%. */
  const numbered = (shop: string) => `(select id, ${FOOD} as food, i from (select id, row_number() over (order by id) i from public.orders where restaurant_id='${shop}') q)`;

  const S = await import("../../src/lib/data-access/admin-settlements");
  const Q = await import("../../src/lib/data-access/settlement-requests");
  const V = await import("../../src/lib/data-access/vendor-payments");
  const F = await import("../../src/lib/data-access/manager-finance");
  const everything = { from: new Date("2026-01-01T00:00:00Z"), to: new Date("2027-12-31T00:00:00Z") };
  const queueRow = async (shop: string) => (await S.listVendorSettlementQueue()).rows.find((r) => r.restaurantId === shop);

  console.log("\n── 1,040 orders, 1,000 paid ──");
  await delivered(MID, 1040);
  await own(`insert into public.vendor_settlements (id, restaurant_id, period_start, period_end, food_gross, commission, refunds_recovered, net_payable, status, paid_at, payment_ref)
    select '${PAY_MID}','${MID}','2026-10-01','2026-10-02', sum(food), sum(round(food*0.1)), 0, sum(food - round(food*0.1)),'paid',now(),'x' from ${numbered(MID)} n where i <= 1000`);
  await own(`insert into public.vendor_settlement_orders (settlement_id, order_id, food_gross, commission, vendor_net, contribution, refund_recovered, payment_method)
    select '${PAY_MID}', id, food, round(food*0.1), food - round(food*0.1), food - round(food*0.1), 0, 'cod' from ${numbered(MID)} n where i <= 1000`);
  const owedMid = sumTo(1001, 1040, shareOf);
  const mid = (await S.previewAllUnpaid(MID)) as any;
  const midQueue = await queueRow(MID);
  const midEstimate = (await S.settlementEstimateFor({ restaurantId: MID, ...everything }))!;
  const midApp = (await V.getVendorPayments(MID))!;
  check(`the 40 unpaid orders are found: ₹${owedMid}`, mid.lines?.length === 40 && mid.netPayable === owedMid, { n: mid.lines?.length, net: mid.netPayable });
  check("Shops to pay, Pay a shop, the shop's estimate and the Partner app agree",
    midQueue?.netPayable === owedMid && midEstimate.netPayable === owedMid && midEstimate.settledCount === 1000 && midApp.paymentDue === owedMid && midApp.unpaid.length === 40,
    { q: midQueue?.netPayable, e: midEstimate.netPayable, settled: midEstimate.settledCount, app: midApp.paymentDue });
  const midPaid = (await Q.adminMarkShopPaid({ restaurantId: MID, adminId: ADMIN, paymentRef: "UTR1", note: "weekly pay" })) as any;
  check("paying the shop works", midPaid.ok === true && (await V.getVendorPayments(MID))!.paymentDue === 0, midPaid);

  console.log("\n── 2,500 unpaid orders, a refund on every second one ──");
  await delivered(BIG, 2500);
  await own(`insert into public.refunds (order_id, amount, status, reason) select id, 7, 'approved', 'test' from ${numbered(BIG)} n where i % 2 = 0`);
  const owedBig = sumTo(1, 2500, shareOf) - 1250 * 7;
  const big = (await S.previewAllUnpaid(BIG)) as any;
  check(`preview: 2,500 orders, every refund taken off, ₹${owedBig}`, big.lines?.length === 2500 && big.netPayable === owedBig && big.refundsRecovered === 8750,
    { n: big.lines?.length, net: big.netPayable, refunds: big.refundsRecovered, error: big.error });
  check("each order once", new Set(big.lines.map((l: any) => l.orderId)).size === 2500);
  check("every order shows its dishes", big.lines.every((l: any) => l.items.length === 1));
  const bigQueue = await queueRow(BIG);
  const bigEstimate = (await S.settlementEstimateFor({ restaurantId: BIG, ...everything }))!;
  const bigApp = (await V.getVendorPayments(BIG))!;
  check("Shops to pay, the shop's estimate and the Partner app agree",
    bigQueue?.netPayable === owedBig && bigEstimate.netPayable === owedBig && bigEstimate.orderCount === 2500 && bigApp.paymentDue === owedBig,
    { q: bigQueue?.netPayable, e: bigEstimate.netPayable, app: bigApp.paymentDue });
  const draft = (await S.createAllUnpaidDraft({ restaurantId: BIG, adminId: ADMIN })) as any;
  const stale = await S.isDraftStale(draft.id);
  check("a payment is built for all of them and is up to date", Boolean(draft.id) && !stale.stale && stale.freshNet === owedBig, { draft, stale });
  await own(`insert into public.refunds (order_id, amount, status, reason) select id, 3, 'approved', 'late' from ${numbered(BIG)} n where i = 2499`);
  const late = await S.isDraftStale(draft.id);
  check("a refund on the last order after that is noticed, ₹3 less", late.stale && late.freshNet === owedBig - 3, late);
  await own(`delete from public.refunds where reason = 'late'`);
  const paid = (await Q.adminPayOrRequestSettlement({ settlementId: draft.id, adminId: ADMIN, paymentRef: "UTR2", note: "weekly pay" })) as any;
  const statement = (await S.getSettlement(draft.id))!;
  check("the statement has 2,500 rows and adds up", paid.ok === true && statement.lines.length === 2500 && statement.mismatch === 0 && statement.netPayable === owedBig,
    { paid, n: statement.lines.length, mismatch: statement.mismatch });
  const after = (await V.getVendorPayments(BIG))!;
  check("then nothing is due, all of it is settled, and it cannot be paid again",
    after.paymentDue === 0 && after.amountSettled === owedBig && (await queueRow(BIG)) === undefined && "error" in (await S.createAllUnpaidDraft({ restaurantId: BIG, adminId: ADMIN })),
    { due: after.paymentDue, settled: after.amountSettled });
  const tab = (await S.listOrderPayouts(BIG, { state: "paid" })) as any;
  check("the Paid tab counts 2,500", tab.paidCount === 2500 && tab.unpaidCount === 0, { paid: tab.paidCount, unpaid: tab.unpaidCount });

  console.log("\n── 1,040 payments of one order each ──");
  await delivered(EARLY, 1040);
  await own(`create table public._early as select *, gen_random_uuid() as sid from ${numbered(EARLY)} q`);
  await own(`insert into public.vendor_settlements (id, restaurant_id, period_start, period_end, food_gross, commission, refunds_recovered, net_payable, status, kind, paid_at, payment_ref)
    select sid,'${EARLY}','2026-10-01','2026-10-02', food, round(food*0.1), 0, food - round(food*0.1),'paid','instant',now(),'x' from public._early`);
  await own(`insert into public.vendor_settlement_orders (settlement_id, order_id, food_gross, commission, vendor_net, contribution, refund_recovered, payment_method)
    select sid, id, food, round(food*0.1), food - round(food*0.1), food - round(food*0.1), 0, 'cod' from public._early`);
  const early = (await S.previewAllUnpaid(EARLY)) as any;
  const earlyApp = (await V.getVendorPayments(EARLY))!;
  check("no order is offered for a second payment", early.lines.length === 0 && early.netPayable === 0, { n: early.lines.length, net: early.netPayable });
  check("the Partner app says all of it is paid", earlyApp.paymentDue === 0 && earlyApp.unpaid.length === 0 && earlyApp.amountSettled === sumTo(1, 1040, shareOf),
    { due: earlyApp.paymentDue, settled: earlyApp.amountSettled });

  console.log("\n── the commission changes after payment ──");
  await delivered(SMALL, 12);
  await own(`insert into public.vendor_settlements (id, restaurant_id, period_start, period_end, food_gross, commission, refunds_recovered, net_payable, status, paid_at, payment_ref)
    select '${PAY_SMALL}','${SMALL}','2026-10-01','2026-10-02', sum(food), sum(round(food*0.1)), 0, sum(food - round(food*0.1)),'paid',now(),'x' from ${numbered(SMALL)} n where i <= 10`);
  await own(`insert into public.vendor_settlement_orders (settlement_id, order_id, food_gross, commission, vendor_net, contribution, refund_recovered, payment_method)
    select '${PAY_SMALL}', id, food, round(food*0.1), food - round(food*0.1), food - round(food*0.1), 0, 'cod' from ${numbered(SMALL)} n where i <= 10`);
  await own(`update public.restaurants set commission_pct = 20 where id='${SMALL}'`);
  const at20 = sumTo(11, 12, (i) => foodOf(i) - Math.round(foodOf(i) * 0.2));
  const rate = (await V.getVendorPayments(SMALL))!;
  check("paid orders keep the amounts they were paid at; the two unpaid use the new rate",
    rate.amountSettled === sumTo(1, 10, shareOf) && rate.paymentDue === at20 && rate.breakdown.netEarnings === sumTo(1, 10, shareOf) + at20,
    { settled: rate.amountSettled, due: rate.paymentDue, earnings: rate.breakdown.netEarnings });
  const oldStatement = (await V.getVendorStatement(SMALL, PAY_SMALL))!;
  check("the old statement prints 10%, the rate it was worked out at", oldStatement.commissionPct === 10, oldStatement.commissionPct);
  const all = (await S.listOrderPayouts(SMALL)) as any;
  const newOnly = (await S.listOrderPayouts(SMALL, { state: "unpaid" })) as any;
  check("the shop's order list shows paid rows as paid, and no single rate over mixed ones",
    all.rows.filter((r: any) => r.paid).every((r: any) => r.commission === Math.round(r.foodGross * 0.1)) && all.shownCommissionPct === null && newOnly.shownCommissionPct === 20,
    { shown: all.shownCommissionPct, unpaid: newOnly.shownCommissionPct });
  const recon = (await F.getReconciliation({ all: true }, {
    section: "orders", range: { from: "2026-10-01", to: "2026-10-03" }, zone: null, state: null, cursor: null,
  }, new Date("2026-10-04T00:00:00Z"))) as any;
  check("reconciliation calls none of the paid orders wrong", !recon.summary.paid_mismatch && recon.summary.paid_matched === 1000 + 40 + 2500 + 1040 + 10, recon.summary);

  console.log("\n── cash ──");
  const cashDays = await import("../../src/lib/data-access/cash-days");
  const R = await import("../../src/lib/data-access/rider-cash");
  const C = await import("../../src/lib/data-access/cod-handovers");
  const cashOrder = async (i: number, rider: string, day: string, amount: number | null) => {
    const [{ id }] = await own(`select id from ${numbered(SMALL)} n where i = ${i}`);
    await own(`insert into public.deliveries (order_id, driver_id, status, assigned_at, cod_collected_amount, cod_collected_at)
      values ('${id}','${rider}','assigned','${day}T06:00:00Z',${amount ?? "null"},${amount === null ? "null" : `'${day}T07:00:00Z'`})`);
    return id as string;
  };
  await cashOrder(1, RIDER, "2026-12-07", 1000);
  await cashOrder(2, RIDER, "2026-12-08", 500);
  await cashOrder(3, RIDER, "2026-12-10", 200);
  await cashOrder(4, RIDER2, "2026-12-08", 300);
  await own(`insert into public.cod_handovers (leg, from_user, to_user, amount, handover_date, recorded_by, zone_id) values
    ('rider_to_manager','${RIDER}','${MGR}',1200,'2026-12-10','${MGR}','${ZONE}'), ('manager_to_owner','${MGR}',null,1200,'2026-12-12','${MGR}','${ZONE}')`);
  const read = (from: string, to: string) => cashDays.loadCashDays({ zoneIds: null, from, to });
  const pendingOf = (rows: { pending: number }[]) => rows.reduce((s, r) => s + r.pending, 0);
  const whole = await read("2026-12-01", "2026-12-20");
  const riderScreen = await R.getRiderCashSummary(RIDER, new Date("2026-12-20T06:00:00Z"));
  check("cash handed over days later is not pending: ₹500 with the first rider, ₹300 with the second", pendingOf(whole.riders) === 800, whole.riders);
  check("the rider's own Cash screen says the same, day by day", riderScreen.pending === 500 &&
    riderScreen.days.every((d) => (d.status === "pending") === ((whole.riders.find((r) => r.riderId === RIDER && r.day === d.day)?.pending ?? 0) > 0)), riderScreen.days);
  const monday = await read("2026-12-07", "2026-12-07");
  check("asked for Monday alone, Monday is settled", monday.riders.length === 1 && monday.riders[0].pending === 0, monday.riders);
  check("the manager who passed it on later holds nothing", pendingOf(whole.managers) === 0 && whole.managers.length === 2, whole.managers);
  const ledger = await C.codOutstandingSummary({ all: true });
  check("and it equals the admin's cash ledger", ledger.outstandingWithRiders === 800, ledger.outstandingWithRiders);

  const noCashId = await cashOrder(5, RIDER, "2026-12-09", null);
  const noCash = await C.deliveredWithoutCash();
  const deliveredTotal = sumTo(1, 1040, (i) => foodOf(i) + 25) * 2 + sumTo(1, 2500, (i) => foodOf(i) + 25) + sumTo(5, 12, (i) => foodOf(i) + 25);
  check("delivered with no cash recorded: every such order and its total, 50 listed", noCash.count === 1040 * 2 + 2500 + 8 && noCash.total === deliveredTotal && noCash.orders.length === 50,
    { count: noCash.count, total: noCash.total, want: deliveredTotal });
  check("a rider is named only when one is on the delivery", (await own(`select count(*)::int n from public.deliveries where order_id='${noCashId}' and cod_collected_amount is null`))[0].n === 1
    && noCash.orders.every((o) => o.riderName === null || o.orderId === noCashId));
  await own(`insert into public.orders (id, customer_id, restaurant_id, address, payment_method) values ('${u(99)}','${CUST}','${SMALL}','{"label":"H","line":"x","lat":21.72,"lng":81.54}'::jsonb,'cod')`);
  for (const s of ["kitchen", "ready", "on_the_way"]) await own(`update public.orders set status='${s}' where id='${u(99)}'`);
  await own(`insert into public.deliveries (order_id, driver_id, status, assigned_at, cod_collected_amount, cod_collected_at) values ('${u(99)}','${RIDER2}','assigned',now(),300,now())`);
  check("cash on a live order is not listed as cancelled", (await C.cashOnCancelledOrders()).count === 0);
  const cancelled = await client.rpc("ops_cancel_order", { p_actor: MGR, p_order: u(99), p_reason: "Test cancel", p_client_action_id: "c-99" });
  check("an order whose cash was collected can't be cancelled", (cancelled.data as any)?.error === "cash_collected" || /cash_collected/.test(cancelled.error?.message ?? ""), cancelled);
  check("...and it stays as it was", (await own(`select status from public.orders where id='${u(99)}'`))[0].status === "on_the_way");
  // One from before that rule: cancelled first, the cash recorded on it afterwards.
  await own(`update public.deliveries set cod_collected_amount=null, cod_collected_at=null where order_id='${u(99)}'`);
  await client.rpc("ops_cancel_order", { p_actor: MGR, p_order: u(99), p_reason: "Test cancel", p_client_action_id: "c-100" });
  await own(`update public.deliveries set cod_collected_amount=300, cod_collected_at=now() where order_id='${u(99)}'`);
  const stranded = await C.cashOnCancelledOrders();
  check("cash on a cancelled order is listed, with its rider", stranded.count === 1 && stranded.total === 300 && stranded.orders[0].riderName === "R2", { cancelled, stranded });
  check("and is still counted with the rider", (await C.codOutstandingSummary({ all: true })).outstandingWithRiders === 1100);

  console.log("\n── a week is the orders delivered in it ──");
  const WEEK = u(50);
  await own(`insert into public.restaurants (id, slug, name, owner_id, approved, is_open, lat, lng, zone_id) values ('${WEEK}','week','Week','${OWNER}',true,true,21.71,81.53,'${ZONE}')`);
  await delivered(WEEK, 4);
  const ids = (await own(`select id from ${numbered(WEEK)} n order by i`)).map((r) => r.id as string);
  // Times in UTC; midnight in India is 18:30. Week one is Mon 2 to Sun 8 November.
  const times: [string, string | null][] = [
    ["2026-11-08T18:20:00Z", "2026-11-08T18:50:00Z"], // placed 23:50 Sunday, delivered 00:20 Monday
    ["2026-11-05T07:00:00Z", "2026-11-05T07:40:00Z"],
    ["2026-11-06T07:00:00Z", null], // no delivery time kept: counts on the day it was placed
    ["2026-11-01T18:00:00Z", "2026-11-01T18:35:00Z"], // placed 23:30 the Sunday before, delivered 00:05 Monday
  ];
  for (const [i, [placedAt, at]] of times.entries()) {
    await own(`update public.orders set created_at='${placedAt}' where id='${ids[i]}'`);
    await own(`insert into public.deliveries (order_id, driver_id, status, assigned_at, delivered_at) values ('${ids[i]}','${RIDER}','assigned','${placedAt}',null)`);
    await own(`update public.deliveries set delivered_at=${at ? `'${at}'` : "null"} where order_id='${ids[i]}'`);
  }
  const week = async (fromDate: string, toDate: string) => (await S.previewSettlement({ restaurantId: WEEK, fromDate, toDate })) as any;
  const of = (p: any) => (p.lines ?? []).map((l: any) => ids.indexOf(l.orderId)).sort().join();
  const [one, two, before] = await Promise.all([week("2026-11-02", "2026-11-08"), week("2026-11-09", "2026-11-15"), week("2026-10-26", "2026-11-01")]);
  check("an order delivered after midnight on Sunday is in the next week, and the others in theirs", of(one) === "1,2,3" && of(two) === "0" && !before.lines?.length, [of(one), of(two), of(before)]);
  check("one with no delivery time counts on the day it was placed", of(one).includes("2"));
  check("no order is in two weeks or in none", of(one).split(",").length + of(two).split(",").length === 4);
  const listed = (await S.listOrderPayouts(WEEK, { fromDate: "2026-11-02", toDate: "2026-11-08" })) as any;
  const estimate = (await S.settlementEstimateFor({ restaurantId: WEEK, from: new Date("2026-11-01T18:30:00Z"), to: new Date("2026-11-08T18:30:00Z") }))!;
  check("the order list and the estimate for that week agree with the payment", listed.rows.length === 3 && estimate.orderCount === 3 && estimate.netPayable === one.netPayable, { listed: listed.rows.length, estimate, net: one.netPayable });
  const weekRecon = (await F.getReconciliation({ all: true }, {
    section: "orders", range: { from: "2026-11-02", to: "2026-11-08" }, zone: null, state: null, cursor: null,
  }, new Date("2026-11-20T00:00:00Z"))) as any;
  check("reconciliation for that week counts the same three", Object.entries(weekRecon.summary).filter(([, v]) => typeof v === "number").reduce((s, [, v]) => s + (v as number), 0) === 3, weekRecon.summary);
  check("all unpaid orders still means every one", (((await S.previewAllUnpaid(WEEK)) as any).lines ?? []).length === 4);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
