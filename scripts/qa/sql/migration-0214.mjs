// Proves migration 0214 on the real migration chain (chain-lib.mjs): tax is on the food after
// the discount, for a customer's own order and for one the server placed; the database and
// computeChargesWith() (src/lib/pricing.ts) agree over a grid; switching the rule off brings
// the old one back; and a second run leaves a switched-off rule off.
//
// Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: npx tsx scripts/qa/sql/migration-0214.mjs
import { applyFile, files, freshChain, one } from "./chain-lib.mjs";
import * as pricing from "../../../src/lib/pricing.ts";

const { computeChargesWith } = pricing.default ?? pricing;

let fails = 0;
const ok = (c, m, extra = "") => {
  if (c) console.log(`ok   ${m}`);
  else {
    fails++;
    console.log(`FAIL ${m}${extra ? " — " + (typeof extra === "string" ? extra : JSON.stringify(extra)) : ""}`);
  }
};

const { db, err } = await freshChain();
if (err) {
  console.log(`FAIL the migration chain does not apply: ${err}`);
  process.exit(1);
}

const u = (n) => `00000000-0000-4000-8000-0000000214${String(n).padStart(2, "0")}`;
const [CUST, VEND, SHOP] = [1, 2, 3].map(u);
/** One dish of ₹1, so a quantity is a food value. Dish 2 is the one the dish code covers. */
const [DISH, DISH2] = [10, 11].map(u);

async function as(role, uid, sql) {
  const claims = role === "service_role" ? { role: "service_role" } : { role: "authenticated", sub: uid };
  await db.exec(`reset role; select set_config('test.uid','${uid ?? ""}',false); select set_config('test.jwt','${JSON.stringify(claims)}',false); set role ${role};`);
  try {
    return { ok: true, rows: (await db.query(sql)).rows };
  } catch (e) {
    return { ok: false, msg: String(e.message) };
  } finally {
    await db.exec(`reset role; select set_config('test.uid','',false); select set_config('test.jwt','',false);`);
  }
}
const must = async (p) => {
  const r = await p;
  if (!r.ok) throw new Error(r.msg);
  return r.rows;
};

await db.exec(`
  select set_config('test.jwt','{"role":"service_role"}',false);
  insert into auth.users (id, email) values ('${CUST}','c@x.test'), ('${VEND}','v@x.test');
  insert into public.profiles (id, role) values ('${CUST}','customer'), ('${VEND}','restaurant') on conflict (id) do update set role = excluded.role;
  insert into public.platform_settings (id) values (true) on conflict do nothing;
  update public.platform_settings set delivery_fee = 29, tax_rate = 0.05, free_delivery_threshold = 499, min_order = 0, accepting_orders = true;
  insert into public.restaurants (id, slug, name, owner_id, approved, is_open, lat, lng) values ('${SHOP}', 'shop-0214', 'Shop', '${VEND}', true, true, 21.71, 81.53);
  insert into public.menu_items (id, restaurant_id, name, price, available, approval_status) values
    ('${DISH}', '${SHOP}', 'Grain', 1, true, 'approved'), ('${DISH2}', '${SHOP}', 'Sweet', 1, true, 'approved');
  insert into public.coupons (code, kind, value, min_order, funded_by, restaurant_id, max_per_customer) values
    ('FLAT300', 'flat', 300, 0, 'platform', null, null), ('TENPC', 'percent', 10, 0, 'vendor', '${SHOP}', null),
    ('DISHY', 'percent', 50, 0, 'vendor', '${SHOP}', null);
  insert into public.coupon_items (code, menu_item_id) values ('DISHY', '${DISH2}');
  create or replace function public.restaurant_status_now(p_restaurant uuid, p_at timestamptz default now()) returns text language sql stable as $$ select 'open' $$;
  select set_config('test.jwt','',false);
`);

/** Place an order as `role` places it, optionally with a code, and read the bill back. */
async function bill(role, food, { code = null, sweet = 0, tax = null } = {}) {
  const server = role === "service_role";
  const uid = server ? null : CUST;
  const [{ id }] = await must(as(role, uid, `insert into public.orders (customer_id, restaurant_id, address, payment_method${server ? ", delivery_fee, tax_amount" : ""})
    values ('${CUST}', '${SHOP}', '{"label":"Home","line":"1 Main Rd","lat":21.7,"lng":81.53}'::jsonb, 'cod'${server ? `, 29, ${tax}` : ""}) returning id`));
  await must(as(role, uid, `insert into public.order_items (order_id, menu_item_id, name, qty, price) values
    ${[food - sweet > 0 && `('${id}', '${DISH}', 'Grain', ${food - sweet}, 1)`, sweet > 0 && `('${id}', '${DISH2}', 'Sweet', ${sweet}, 1)`].filter(Boolean).join(", ")}`));
  if (code) {
    const [{ r }] = await must(as(role, uid, `select public.apply_coupon_to_order('${id}', '${code}') as r`));
    if (!r.ok) throw new Error(`${code}: ${r.error}`);
  }
  if (server) await must(as(role, uid, `select public.recompute_order_total('${id}')`));
  const [o] = await one(db, `select delivery_fee, tax_amount, discount, total from public.orders where id = '${id}'`);
  return { fee: Number(o.delivery_fee), tax: Number(o.tax_amount), discount: Number(o.discount), total: Number(o.total) };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const config = (over = {}) => ({ deliveryFee: 29, taxRate: 0.05, freeDeliveryThreshold: 499, taxAfterDiscount: true, ...over });
const expected = (food, discount, cfg = config()) => {
  const c = computeChargesWith(cfg, food, 0, discount);
  return { fee: c.deliveryFee, tax: c.taxes, discount, total: Math.max(0, c.total - discount) };
};

const flat = await bill("authenticated", 1000, { code: "FLAT300" });
ok(same(flat, { fee: 0, tax: 35, discount: 300, total: 735 }), "₹1,000 of food less ₹300 at 5%: ₹35 tax, ₹735 to pay", flat);
const free = await bill("authenticated", 100, { code: "FLAT300" });
ok(same(free, { fee: 29, tax: 0, discount: 100, total: 29 }), "a discount bigger than the food: no tax, never below 0", free);
const dish = await bill("authenticated", 300, { code: "DISHY", sweet: 100 });
ok(same(dish, expected(300, 50)), "a code on one dish: the tax follows what it took off", dish);

const wrong = [];
let n = 0;
for (const rate of [0.05, 0.18, 0.12]) {
  await db.exec(`update public.platform_settings set tax_rate = ${rate}`);
  for (const food of [1, 9, 10, 30, 137, 250, 329, 498, 499, 770, 1009]) {
    for (const code of [null, "TENPC", "FLAT300"]) {
      const discount = code === "TENPC" ? Math.round(food / 10) : code ? Math.min(300, food) : 0;
      const got = await bill("authenticated", food, { code });
      n++;
      if (!same(got, expected(food, discount, config({ taxRate: rate })))) wrong.push({ rate, food, code, got });
    }
  }
}
ok(wrong.length === 0, `${n} bills: the database charges what computeChargesWith() shows`, wrong.slice(0, 3));
await db.exec(`update public.platform_settings set tax_rate = 0.05`);

const server = await bill("service_role", 1000, { code: "FLAT300", tax: 50 });
ok(server.tax === 35 && server.total === 1000 + 29 + 35 - 300, "an order the server placed: its tax follows the code too", server);
const plain = await bill("service_role", 1000, { tax: 44 });
ok(plain.tax === 44, "with no code the server's stored tax is kept, so old orders are too", plain);

await db.exec(`update public.platform_settings set tax_after_discount = false`);
const old = await bill("authenticated", 1000, { code: "FLAT300" });
ok(same(old, expected(1000, 300, config({ taxAfterDiscount: false }))) && old.tax === 50, "switched off: the rule before 0214, in both", old);
const again = await applyFile(db, files.find((f) => f.startsWith("0214_")));
const [s] = await one(db, `select tax_after_discount as v from public.platform_settings`);
ok(again === null && s.v === false, "a second run changes nothing, not even a switched-off rule", again ?? s);

for (const role of ["anon", "authenticated"]) {
  const [g] = await one(db, `select has_column_privilege('${role}', 'public.platform_settings', 'tax_after_discount', 'select') as v`);
  ok(g.v, `${role} may read the switch`);
}
const [g] = await one(db, `select has_function_privilege('anon', 'public.apply_coupon_to_order(uuid, text)', 'execute') as v`);
ok(!g.v, "a visitor still can't apply a code to an order");

console.log(fails ? `\n${fails} FAILED` : "\nAll passed");
process.exit(fails ? 1 : 0);
