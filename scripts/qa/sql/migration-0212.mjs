// Proves migration 0212 on the real migration chain: a paid order is checked against the
// amounts it was paid at, so changing a shop's rate afterwards flags nothing, while a real
// difference is still flagged. The answer's shape, the grants and unpaid orders stay the same.
//
// Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: node scripts/qa/sql/migration-0212.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { applyFile, files, freshChain, migDir } from "./chain-lib.mjs";

let fails = 0;
const ok = (c, m, extra) => {
  if (!c) fails++;
  console.log(`${c ? "ok  " : "FAIL"} ${m}${!c && extra !== undefined ? " — " + JSON.stringify(extra) : ""}`);
};

const { db, err } = await freshChain(211);
if (err) {
  console.log(`FAIL the migration chain does not apply: ${err}`);
  process.exit(1);
}
const u = (n) => `00000000-0000-4000-8000-0000000212${String(n).padStart(2, "0")}`;
const [CUST, OWNER, ADMIN, ZONE, SHOP, PAY] = [1, 2, 3, 4, 5, 6].map(u);
const order = (n) => u(20 + n);
const own = async (sql) => {
  await db.exec(`select set_config('test.jwt','{"role":"service_role"}',false);`);
  try {
    return (await db.query(sql)).rows;
  } finally {
    await db.exec(`select set_config('test.jwt','',false);`);
  }
};

await own(`insert into auth.users (id) select unnest(array['${CUST}','${OWNER}','${ADMIN}']::uuid[])`);
await own(`insert into public.profiles (id, role, full_name) values ('${CUST}','customer','C'),('${OWNER}','restaurant','V'),('${ADMIN}','admin','A')
  on conflict (id) do update set role = excluded.role`);
await own(`with c as (insert into public.cities (name, slug) values ('Testville','testville') returning id)
  insert into public.delivery_zones (id, city_id, name, slug, center_lat, center_lng) select '${ZONE}', id, 'Zed', 'zed', 21.71, 81.53 from c`);
await own(`insert into public.restaurants (id, slug, name, owner_id, approved, is_open, lat, lng, zone_id, commission_pct, settlement_cycle, other_charges_per_order)
  values ('${SHOP}','s','Shop','${OWNER}',true,true,21.71,81.53,'${ZONE}',10,'weekly',0)`);
await db.exec(`create or replace function public.restaurant_status_now(p_restaurant uuid, p_at timestamptz default now()) returns text language sql stable as $$ select 'open' $$;`);
// 0–5 paid at 10% on ₹300 food (₹30 commission, ₹270 to the shop); 6 is not paid yet.
for (let i = 0; i <= 6; i++) {
  await own(`insert into public.orders (id, customer_id, restaurant_id, address, payment_method) values
    ('${order(i)}','${CUST}','${SHOP}','{"label":"H","line":"x","lat":21.72,"lng":81.54}'::jsonb,'cod')`);
  await own(`update public.orders set total=335, delivery_fee=20, tax_amount=15, tip=0, discount=0, created_at=now() - interval '3 days' where id='${order(i)}'`);
  for (const s of ["kitchen", "ready", "on_the_way", "delivered"]) await own(`update public.orders set status='${s}' where id='${order(i)}'`);
}
await own(`insert into public.vendor_settlements (id, restaurant_id, period_start, period_end, food_gross, commission, refunds_recovered, net_payable, status, paid_at, payment_ref)
  values ('${PAY}','${SHOP}',now() - interval '7 days',now(),1800,180,0,1620,'paid',now(),'x')`);
await own(`insert into public.vendor_settlement_orders (settlement_id, order_id, food_gross, commission, vendor_net, contribution, refund_recovered, payment_method)
  select '${PAY}', id, 300, 30, 270, 270, 0, 'cod' from public.orders where id <> '${order(6)}'`);

const recon = async () => {
  const [{ r }] = await own(`select public.ops_reconciliation_orders(p_zone_ids => null, p_start => now() - interval '30 days', p_end => now() + interval '1 day',
    p_commission_default => 10, p_gst_pct => 0, p_now => now(), p_state => null, p_after_at => null, p_after_id => null, p_limit => 100) as r`);
  return { summary: r.summary, of: (i) => r.items.find((x) => x.orderId === order(i)), keys: Object.keys(r.items[0]).sort().join() };
};
const sig = "public.ops_reconciliation_orders(uuid[], timestamptz, timestamptz, double precision, double precision, timestamptz, text, timestamptz, uuid, integer)";
const facts = async () =>
  (await db.query(`select pg_get_functiondef('${sig}'::regprocedure) def, p.proacl::text acl, p.proowner::text owner, p.prosecdef definer, p.provolatile::text vol, p.proconfig::text config
    from pg_proc p where p.oid = '${sig}'::regprocedure`)).rows[0];

const f0 = await facts();
const same0 = await recon();
ok(same0.summary.paid_matched === 6, "before: six paid orders match at the rate they were paid at", same0.summary);
await own(`update public.restaurants set commission_pct = 20 where id='${SHOP}'`);
const wrong = await recon();
ok(wrong.summary.paid_mismatch === 6, "the fault: after 10% → 20%, all six are called wrong", wrong.summary);

const file = files.find((f) => f.startsWith("0212_"));
await applyFile(db, file);
const f1 = await facts();
const fixed = await recon();
ok(fixed.summary.paid_matched === 6 && !fixed.summary.paid_mismatch, "0212: none is", fixed.summary);
ok(Number(fixed.of(0).expected) === 270 && Number(fixed.of(0).difference) === 0, "a paid order is expected at what it was paid", fixed.of(0));
ok(JSON.stringify(fixed.of(6)) === JSON.stringify(wrong.of(6)) && Number(fixed.of(6).expected) === 240, "an unpaid order still uses today's rate", fixed.of(6));
ok(fixed.keys === wrong.keys, "the answer has the same fields", fixed.keys);
ok(["acl", "owner", "definer", "vol", "config"].every((k) => f0[k] === f1[k]), "owner, grants, volatility and search_path unchanged", { f0: f0.acl, f1: f1.acl });

// Real differences are still found.
await own(`update public.orders set total = 435 where id='${order(1)}'`);
await own(`update public.vendor_settlement_orders set contribution = 220 where order_id='${order(2)}'`);
await own(`update public.vendor_settlement_orders set commission = 10 where order_id='${order(3)}'`);
await own(`update public.vendor_settlement_orders set contribution = -30 where order_id='${order(4)}'`);
await own(`insert into public.refunds (order_id, amount, status, reason) values ('${order(5)}', 40, 'approved', 'test')`);
const bad = await recon();
ok(bad.of(1).state === "paid_mismatch" && Number(bad.of(1).difference) === 50, "a bill raised by ₹100 after payment is flagged at today's rate (₹400 − 20% − ₹270 = ₹50)", bad.of(1));
ok(bad.of(2).state === "paid_mismatch" && Number(bad.of(2).difference) === 50, "a payment ₹50 short is flagged", bad.of(2));
ok(bad.of(3).state === "paid_mismatch", "a line whose stored amounts do not add up is flagged", bad.of(3));
ok(bad.of(4).state === "paid_mismatch" && Number(bad.of(4).difference) === 300, "a cash order stored under the old cash rule is flagged", bad.of(4));
ok(bad.of(5).state === "paid_mismatch" && Number(bad.of(5).difference) === -40, "a refund after payment, not taken back, is flagged", bad.of(5));
await own(`insert into public.settlement_corrections (restaurant_id, order_id, refund_id, original_settlement_id, amount, status, created_by, reason)
  select '${SHOP}', '${order(5)}', r.id, '${PAY}', 40, 'outstanding', '${ADMIN}', 'test' from public.refunds r where r.order_id='${order(5)}'`);
ok((await recon()).of(5).state === "correction_outstanding", "and covered once a correction is recorded");
ok((await recon()).of(0).state === "paid_matched", "the untouched one still matches");

await applyFile(db, file);
ok((await facts()).def === f1.def, "a second run changes nothing");
const old = readFileSync(path.join(migDir, files.find((f) => f.startsWith("0157_"))), "utf8");
const start = old.indexOf("create or replace function public.ops_reconciliation_orders(");
await db.exec(old.slice(start, old.indexOf("$$;", old.indexOf("as $$", start)) + 3));
ok((await facts()).def === f0.def, "the rollback note restores the 0157 function");

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
