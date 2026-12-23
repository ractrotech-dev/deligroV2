// Proves migration 0211 on the real migration chain: a percent code of 50% or more needs
// a cap whoever writes it, existing codes are left alone, and a shop's badge ignores
// codes limited to some dishes and uses given back by cancelled orders.
//
// Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: node scripts/qa/sql/migration-0211.mjs
import { applyFile, files, freshChain } from "./chain-lib.mjs";

let fails = 0, passed = 0;
const ok = (c, m, extra = "") => {
  if (c) { passed++; console.log(`ok   ${m}`); }
  else { fails++; console.log(`FAIL ${m}${extra ? " — " + extra : ""}`); }
};
const file = files.find((f) => f.startsWith("0211_"));
const { db, err } = await freshChain(210);
if (err) { console.log(`FAIL the chain before 0211 does not apply: ${err}`); process.exit(1); }

const uuid = (n) => `00000000-0000-4000-8000-0000000211${String(n).padStart(2, "0")}`;
const [ADMIN, MGR, VEND, CUST, SHOP, DISH, OTHER] = [1, 2, 3, 4, 5, 6, 7].map(uuid);
const ORDER = (n) => uuid(20 + n);
const svc = () => db.exec(`reset role; select set_config('test.uid','',false); select set_config('test.jwt','{"role":"service_role"}',false);`);
const one = async (sql) => (await db.query(sql)).rows[0];
await svc();
const ZONE = (await one(`select id from public.delivery_zones order by created_at limit 1`)).id;
await db.exec(`
  insert into auth.users (id, email) values ('${ADMIN}','a@x.t'), ('${MGR}','m@x.t'), ('${VEND}','v@x.t'), ('${CUST}','c@x.t');
  insert into public.profiles (id, role, full_name) values ('${ADMIN}','admin','A'), ('${MGR}','manager','M'), ('${VEND}','restaurant','V'), ('${CUST}','customer','C')
    on conflict (id) do update set role = excluded.role;
  insert into public.staff_zones (user_id, zone_id) values ('${MGR}', '${ZONE}') on conflict do nothing;
  insert into public.restaurants (id, slug, name, owner_id, approved, is_open, lat, lng, zone_id)
    values ('${SHOP}', 'badge-shop', 'Badge Shop', '${VEND}', true, true, 21.71, 81.53, '${ZONE}');
  insert into public.menu_items (id, restaurant_id, name, price, available) values ('${DISH}','${SHOP}','Roll',200,true), ('${OTHER}','${SHOP}','Tea',20,true);
  delete from public.coupons;
`);
let n = 0;
const write = async (actor, code, terms, expected = null) => {
  await svc();
  const t = { vendorIds: [SHOP], expiresAt: new Date(Date.now() + 9 * 864e5).toISOString(), ...terms };
  try {
    await db.query(`select public.ops_upsert_offer($1::uuid,$2,$3::jsonb,$4::timestamptz,$5,$6)`,
      [actor, code, JSON.stringify(t), expected, expected ? "a test change" : null, `client-0211-${++n}`]);
    return "ok";
  } catch (e) { return `${e.message}${e.detail ? `:${e.detail}` : ""}`; }
};
const badge = async () => (await one(`select offer from public.restaurants where id = '${SHOP}'`)).offer;
const token = async (code) => (await one(`select updated_at::text u from public.coupons where code = '${code}'`)).u;

// Before: what the audit found.
ok(await write(MGR, "OLD90", { kind: "percent", value: 90 }) === "ok", "before 0211 a manager can write a 90% code with no cap");
await write(ADMIN, "ROLLONLY", { kind: "percent", value: 40, itemIds: [DISH] });
await db.exec(`update public.coupons set active = false where code = 'OLD90'`);
ok((await badge()) === "40% OFF", "before 0211 a one-dish code is the whole shop's badge", await badge());

const grants = `select p.proname, coalesce(array_to_string(array(select a::text from unnest(p.proacl) a order by 1), ','), '') acl, p.prosecdef, p.proconfig::text cfg
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('_ops_offer_write','refresh_restaurant_offer') order by 1`;
const before = JSON.stringify((await db.query(grants)).rows);
const e1 = await applyFile(db, file);
ok(!e1, "0211 applies", e1 ?? "");
const coupons = JSON.stringify((await db.query(`select * from public.coupons order by code`)).rows);
const e2 = await applyFile(db, file);
ok(!e2, "0211 applies a second time", e2 ?? "");
ok(JSON.stringify((await db.query(`select * from public.coupons order by code`)).rows) === coupons, "running it changes no code");
ok(JSON.stringify((await db.query(grants)).rows) === before, "both functions keep their grants, owner rights and search_path");
ok((await one(`select count(*)::int c from pg_trigger where tgname like 'coupon_items_refresh_offer%'`)).c === 2, "one insert and one delete trigger after two runs");
ok((await badge()) === null, "the wrong badge is cleared as it is applied", String(await badge()));

// The cap.
for (const [who, actor] of [["a manager", MGR], ["an admin", ADMIN]]) {
  const c = who === "an admin" ? "A" : "M";
  ok(await write(actor, `${c}HALF`, { kind: "percent", value: 50 }) === "bad_request:maxDiscount", `${who}: 50% without a cap is refused, naming maxDiscount`);
  ok(await write(actor, `${c}HALFCAP`, { kind: "percent", value: 50, maxDiscount: 100 }) === "ok", `${who}: 50% with a cap is written`);
  ok(await write(actor, `${c}FORTY9`, { kind: "percent", value: 49 }) === "ok", `${who}: 49% needs no cap`);
  ok(await write(actor, `${c}FLAT`, { kind: "flat", value: 60 }) === "ok", `${who}: ₹60 off needs no cap`);
}
ok((await one(`select count(*)::int c from public.coupons where code in ('MHALF','AHALF')`)).c === 0, "a refused code leaves no row");
ok(await write(MGR, "MFORTY9", { value: 60 }, await token("MFORTY9")) === "bad_request:maxDiscount", "raising a code to 60% without a cap is refused");
ok(await write(MGR, "MHALFCAP", { maxDiscount: null }, await token("MHALFCAP")) === "bad_request:maxDiscount", "taking the cap off a 50% code is refused");
ok(await write(MGR, "OLD90", { label: "x" }, await token("OLD90")) === "bad_request:maxDiscount", "editing an old uncapped 90% code asks for the cap");
ok(await write(MGR, "OLD90", { maxDiscount: 80 }, await token("OLD90")) === "ok", "...and is written once it has one");
await svc();
await db.exec(`update public.coupons set max_discount = null where code = 'OLD90'`);
const act = async (a) => { try { await db.query(`select public.ops_offer_action($1::uuid,'OLD90',$2,'a test change',$3)`, [MGR, a, `client-0211-${++n}`]); return "ok"; } catch (e) { return e.message; } };
ok((await act("activate")) === "ok" && (await act("deactivate")) === "ok", "an old uncapped code can still be switched on and off");

// The badge.
await db.exec(`delete from public.coupons;`);
ok(await write(ADMIN, "DISHES", { kind: "percent", value: 30, itemIds: [DISH] }) === "ok" && (await badge()) === null, "a code written with a dish list never becomes the badge", String(await badge()));
ok(await write(ADMIN, "WHOLE", { kind: "percent", value: 10 }) === "ok" && (await badge()) === "10% OFF", "a whole-shop code does", String(await badge()));
ok(await write(ADMIN, "DISHES", { itemIds: [] }, await token("DISHES")) === "ok" && (await badge()) === "30% OFF", "taking the dish list off makes it the badge", String(await badge()));
ok(await write(ADMIN, "DISHES", { itemIds: [DISH, OTHER] }, await token("DISHES")) === "ok" && (await badge()) === "10% OFF", "putting it back hands the badge to the other code", String(await badge()));

await db.exec(`delete from public.coupons;`);
await write(ADMIN, "ONCE", { kind: "flat", value: 30, maxRedemptions: 1, maxPerCustomer: null });
await svc();
const redeem = async (k) => {
  await db.exec(`insert into public.orders (id, customer_id, restaurant_id, status, total, address) values ('${ORDER(k)}','${CUST}','${SHOP}','placed',0,'{"label":"Home","line":"x","lat":21.71,"lng":81.53}');
    insert into public.order_items (order_id, menu_item_id, name, qty, price) values ('${ORDER(k)}','${DISH}','Roll',1,200);`);
  return (await one(`select public.apply_coupon_to_order('${ORDER(k)}','ONCE') r`)).r;
};
ok((await redeem(1)).ok === true && (await badge()) === null, "a used-up code loses its badge", String(await badge()));
await db.exec(`update public.orders set status = 'cancelled' where id = '${ORDER(1)}'; select public.refresh_restaurant_offer('${SHOP}');`);
ok((await badge()) === "₹30 OFF", "a cancelled order's use is not counted against the badge", String(await badge()));
ok((await redeem(2)).ok === true, "...and the code really does work again");
await db.exec(`delete from public.coupons where code = 'ONCE'`);
ok((await badge()) === null, "deleting the code clears the badge");

for (const role of ["anon", "authenticated"]) {
  const r = await one(`select has_function_privilege('${role}','public.coupon_items_refresh_offer()','execute') a, has_function_privilege('${role}','public.refresh_restaurant_offer(uuid)','execute') b,
    has_function_privilege('${role}','public._ops_offer_write(uuid,text,jsonb,boolean)','execute') c`);
  ok(!r.a && !r.b && !r.c, `${role} can call none of the three functions`);
}
console.log(`\n${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
