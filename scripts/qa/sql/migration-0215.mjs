// Proves migration 0215 on the real migration chain (chain-lib.mjs): an item marked unavailable
// comes off an unpaid cash bill (food, discount, tax; not the delivery fee or tip), points above
// the new bill go back, the shop's share follows, a paid or delivered order keeps its bill, the
// last item is refused, a retry hears the same answer; and an order whose cash was collected
// can't be cancelled by anyone.
//
// Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: node scripts/qa/sql/migration-0215.mjs
import { freshChain, one } from "./chain-lib.mjs";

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

const u = (n) => `00000000-0000-4000-8000-00000215${String(n).padStart(4, "0")}`;
const [CUST, VEND, MGR, RIDER, SHOP, A, B] = [1, 2, 3, 4, 5, 6, 7].map(u);

/** As the service role, which is how every server route reaches these functions. */
async function svc(sql) {
  await db.exec(`select set_config('test.jwt','{"role":"service_role"}',false);`);
  try {
    return { ok: true, rows: (await db.query(sql)).rows };
  } catch (e) {
    return { ok: false, msg: String(e.message) };
  } finally {
    await db.exec(`select set_config('test.jwt','',false);`);
  }
}
const must = async (sql) => {
  const r = await svc(sql);
  if (!r.ok) throw new Error(`${r.msg}\n${sql}`);
  return r.rows;
};

const [{ zone }] = await one(db, `select public.default_zone_id() as zone`);
await db.exec(`
  select set_config('test.jwt','{"role":"service_role"}',false);
  insert into auth.users (id, email) select id, id || '@x.test' from unnest(array['${CUST}','${VEND}','${MGR}','${RIDER}']::uuid[]) id;
  insert into public.profiles (id, role) values ('${CUST}','customer'), ('${VEND}','restaurant'), ('${MGR}','manager'), ('${RIDER}','driver')
    on conflict (id) do update set role = excluded.role;
  insert into public.staff_zones (user_id, zone_id) values ('${MGR}','${zone}'), ('${RIDER}','${zone}') on conflict do nothing;
  insert into public.platform_settings (id) values (true) on conflict do nothing;
  update public.platform_settings set delivery_fee = 29, tax_rate = 0.05, free_delivery_threshold = 499;
  insert into public.restaurants (id, slug, name, owner_id, zone_id, approved, is_open, lat, lng) values ('${SHOP}', 'shop-0215', 'Shop', '${VEND}', '${zone}', true, true, 21.71, 81.53);
  insert into public.menu_items (id, restaurant_id, name, price) values ('${A}', '${SHOP}', 'Biryani', 300), ('${B}', '${SHOP}', 'Naan', 50);
  insert into public.coupons (code, kind, value, min_order, funded_by, max_discount, max_per_customer) values
    ('TENPC', 'percent', 10, 400, 'platform', null, null), ('NAANS', 'flat', 60, 0, 'platform', null, null);
  insert into public.coupon_items (code, menu_item_id) values ('NAANS', '${B}');
  select set_config('test.jwt','',false);
`);

let n = 100;
/** An order as it stands on the board: Biryani ×1 (₹300) and Naan ×4 (₹200), unless told otherwise. */
async function order({ items = [[A, "Biryani", 1, 300], [B, "Naan", 4, 50]], status = "kitchen", method = "cod", pay = "pending",
  code = null, discount = 0, tax, fee = 0, tip = 20, points = 0, delivery = null } = {}) {
  const id = u(n++);
  const food = items.reduce((s, i) => s + i[2] * i[3], 0);
  const t = tax ?? Math.round((food - discount) * 0.05);
  await db.exec(`
    set session_replication_role = replica;
    insert into public.orders (id, restaurant_id, customer_id, zone_id, status, payment_method, payment_status, delivery_fee, tax_amount, tip, discount,
      coupon_code, discount_funded_by, wallet_points_used, total, address)
      values ('${id}', '${SHOP}', '${CUST}', '${zone}', '${status}', '${method}', '${pay}', ${fee}, ${t}, ${tip}, ${discount},
        ${code ? `'${code}', 'platform'` : "null, null"}, ${points}, ${food + fee + t + tip - discount}, '{}');
    ${items.map(([dish, name, qty, price]) => `insert into public.order_items (order_id, menu_item_id, name, qty, price) values ('${id}', '${dish}', '${name}', ${qty}, ${price});`).join("\n")}
    ${code ? `insert into public.coupon_redemptions (code, order_id, customer_id, discount) values ('${code}', '${id}', '${CUST}', ${discount});` : ""}
    ${delivery ? `insert into public.deliveries (order_id, driver_id, status, cod_collected_at, cod_collected_amount) values ('${id}', '${RIDER}', '${delivery.status}', ${delivery.cash ? "now()" : "null"}, ${delivery.cash ?? "null"});` : ""}
    set session_replication_role = origin;
  `);
  return id;
}
const read = async (id) => {
  const [o] = await one(db, `select total, tax_amount as tax, discount, delivery_fee as fee, tip, wallet_points_used as points, payment_status::text as pay, status::text as status,
    (select count(*)::int from public.order_items i where i.order_id = o.id) as lines from public.orders o where id = '${id}'`);
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, ["pay", "status"].includes(k) ? v : Number(v)]));
};
const lineOf = async (id, name) => (await one(db, `select id from public.order_items where order_id = '${id}' and name = '${name}'`))[0].id;
let act = 0;
const gone = async (id, name, cid = `c${act++}`) =>
  svc(`select public.ops_correct_order('${MGR}', '${id}', 'item_unavailable', null, '${await lineOf(id, name)}', 'Ran out', '${cid}') as r`);
const audit = async (id) =>
  (await one(db, `select before, after from public.ops_audit_log where entity_id = '${id}' and action = 'order.correct.item_unavailable'`))[0];

console.log("── the bill goes down ──");
{
  // ₹500 of food, 10% off, free delivery from ₹499: 500 + 0 + 23 + 20 − 50 = 493.
  const id = await order({ code: "TENPC", discount: 50 });
  const naan = await lineOf(id, "Naan");
  const r = await gone(id, "Naan", "once");
  const o = await read(id);
  ok(r.ok && o.discount === 30 && o.tax === 14 && o.fee === 0 && o.tip === 20 && o.total === 300 + 14 + 20 - 30 && o.lines === 1,
    "₹200 of naan off: discount 10% of what is left, tax on that, free delivery and tip kept", r.ok ? o : r.msg);
  ok(r.rows?.[0].r.bill_lowered === true && Number(r.rows[0].r.old_total) === 493 && Number(r.rows[0].r.new_total) === 304, "the answer carries both bills", r.rows?.[0]);
  const [red] = await one(db, `select discount from public.coupon_redemptions where order_id = '${id}'`);
  ok(Number(red.discount) === 30, "the code's record follows", red);
  const a = await audit(id);
  ok(a.before.name === "Naan" && a.before.qty === 4 && Number(a.before.total) === 493 && Number(a.after.total) === 304 && a.after.billLowered === true,
    "the audit entry keeps the item and both bills", a);
  const again = await svc(`select public.ops_correct_order('${MGR}', '${id}', 'item_unavailable', null, '${naan}', 'Ran out', 'once') as r`);
  ok(again.ok && again.rows[0].r.replayed === true && Number(again.rows[0].r.new_total) === 304 && (await read(id)).total === 304,
    "a retry changes nothing and hears the same answer", again.rows?.[0] ?? again.msg);
  const [b] = await one(db, `select o.total - o.delivery_fee - o.tax_amount - o.tip + o.discount as food, x.commission from public.orders o
    cross join lateral public.ops_order_breakdown(o.total, o.delivery_fee, o.tax_amount, o.tip, o.discount, o.discount_funded_by::text, 10, 0, 0, 'cod', 'pending', 0) x where o.id = '${id}'`);
  ok(Number(b.food) === 300 && Number(b.commission) === 30, "the shop's sale and commission are on the food that is left", b);
  const last = await gone(id, "Biryani");
  ok(!last.ok && /last_item/.test(last.msg) && (await read(id)).lines === 1, "the last item is refused: cancel the order instead", last.msg ?? "accepted");
}
{
  const id = await order({ code: "NAANS", discount: 60, items: [[A, "Biryani", 1, 300], [B, "Naan", 1, 50], [B, "Roti", 1, 30]] });
  await gone(id, "Naan");
  const o = await read(id);
  ok(o.discount === 30 && o.tax === 15 && o.total === 330 + 15 + 20 - 30, "a code for some dishes: worked out on those still on the order", o);
}
{
  const id = await order({ tax: 7 });
  await gone(id, "Naan");
  ok((await read(id)).tax === 7, "the tax never goes up");
}
{
  // Bill 545, 400 of it in points; after the biryani is gone the bill is 230.
  await db.exec(`select set_config('test.jwt','{"role":"service_role"}',false)`);
  const id = await order({ points: 400 });
  await db.exec(`select set_config('test.jwt','',false)`);
  const bal = async () => Number((await one(db, `select coalesce(sum(amount), 0) as v from public.wallet_transactions where user_id = '${CUST}'`))[0].v);
  const before = await bal();
  const r = await gone(id, "Biryani");
  const o = await read(id);
  ok(r.ok && o.total === 230 && o.points === 230 && o.pay === "paid", "points above the new bill go back, and nothing is owed in cash", r.ok ? o : r.msg);
  const after = await bal();
  ok(after - before === 170, "₹170 in points returned, once", { before, after });
}

console.log("── the bill stays ──");
for (const [what, opts] of [
  ["paid online", { method: "online", pay: "paid" }],
  ["an online order not paid yet", { method: "online", pay: "pending" }],
  ["paid in full with points", { pay: "paid", points: 545 }],
  ["delivered", { status: "delivered", delivery: { status: "delivered" } }],
  ["cash already collected", { status: "on_the_way", delivery: { status: "picked_up", cash: 545 } }],
]) {
  const id = await order(opts);
  const before = await read(id);
  const r = await gone(id, "Naan");
  const after = await read(id);
  ok(r.ok && JSON.stringify(before) === JSON.stringify(after) && r.rows[0].r.bill_lowered === undefined && (await audit(id)).before.name === "Naan",
    `${what}: recorded only`, r.ok ? { before, after } : r.msg);
  const twice = await gone(id, "Naan");
  ok(!twice.ok && /invalid_transition/.test(twice.msg), "...and only once", twice.msg ?? "accepted");
}

console.log("── cancelling ──");
{
  const cancel = (id) => svc(`select public.ops_cancel_order('${MGR}', '${id}', 'Customer asked', 'x${act++}') as r`);
  const paid = await order({ status: "on_the_way", delivery: { status: "picked_up", cash: 545 } });
  const r = await cancel(paid);
  ok(!r.ok && r.msg === "cash_collected" && (await read(paid)).status === "on_the_way", "cash collected: staff can't cancel", r.msg ?? "accepted");
  const direct = await svc(`update public.orders set status = 'cancelled' where id = '${paid}'`);
  ok(!direct.ok && direct.msg === "cash_collected", "...nor can any other path", direct.msg ?? "accepted");
  const [legs] = await one(db, `select status::text as s from public.deliveries where order_id = '${paid}'`);
  ok(legs.s === "picked_up", "...and the delivery is left as it was", legs);
  const open = await order({ status: "on_the_way", delivery: { status: "picked_up" } });
  const c = await cancel(open);
  ok(c.ok && (await read(open)).status === "cancelled", "no cash collected: cancelled as before", c.msg);
}
for (const role of ["anon", "authenticated"]) {
  const [g] = await one(db, `select has_function_privilege('${role}', 'public.ops_correct_order(uuid,uuid,text,text,uuid,text,text,text)', 'execute') as a,
    has_function_privilege('${role}', 'public.guard_cancel_after_cash()', 'execute') as b`);
  ok(!g.a && !g.b, `${role} can call neither function`, g);
}

console.log(fails ? `\n${fails} FAILED` : "\nAll passed");
process.exit(fails ? 1 : 0);
