// Proves migration 0213 on the real migration chain (chain-lib.mjs): a second cash hand-in on
// a day that already has cash written down by hand is confirmed when the rider still holds
// it, and the same cash sent twice is still refused.
//
// Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: node scripts/qa/sql/migration-0213.mjs
import { freshChain, one } from "./chain-lib.mjs";

let fails = 0;
const ok = (c, m, extra = "") => {
  if (c) console.log(`ok   ${m}`);
  else {
    fails++;
    console.log(`FAIL ${m}${extra ? " — " + extra : ""}`);
  }
};

const { db, err } = await freshChain();
if (err) {
  console.log(`FAIL the migration chain does not apply: ${err}`);
  process.exit(1);
}

const uuid = (n) => `00000000-0000-4000-8000-0000000213${String(n).padStart(2, "0")}`;
const [ADMIN, MGR, MGR2, R1, R2, R3, R4, CUST, SHOP] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(uuid);
const ZONE = uuid(10);

/** Run as the service role, which is how every server route reaches these functions. */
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
await db.exec(`
  select set_config('test.jwt','{"role":"service_role"}',false);
  insert into auth.users (id, email) select id, id || '@x.test' from unnest(array['${ADMIN}','${MGR}','${MGR2}','${R1}','${R2}','${R3}','${R4}','${CUST}']::uuid[]) id;
  insert into public.profiles (id, role, full_name) values
    ('${ADMIN}','admin','Owner'), ('${MGR}','manager','Mina'), ('${MGR2}','manager','Mohan'),
    ('${R1}','driver','Ravi'), ('${R2}','driver','Raju'), ('${R3}','driver','Rahul'), ('${R4}','driver','Rohan'), ('${CUST}','customer','C')
    on conflict (id) do update set role = excluded.role, full_name = excluded.full_name;
  select set_config('test.jwt','',false);
`);
const [zr] = await one(db, `select public.default_zone_id() as id`);
const zone = zr.id ?? ZONE;
await db.exec(`
  select set_config('test.jwt','{"role":"service_role"}',false);
  insert into public.staff_zones (user_id, zone_id) values
    ('${MGR}','${zone}'), ('${MGR2}','${zone}'), ('${R1}','${zone}'), ('${R2}','${zone}'), ('${R3}','${zone}'), ('${R4}','${zone}')
    on conflict do nothing;
  select set_config('test.jwt','',false);
`);

const declare = async (rider, amount, managerId = null) => {
  const r = await svc(`insert into public.cash_deposits (driver_id, amount, method, manager_id)
    values ('${rider}', ${amount}, 'cash', ${managerId ? `'${managerId}'` : "null"}) returning id`);
  if (!r.ok) throw new Error(r.msg);
  return r.rows[0].id;
};
const decide = (actor, id, decision = "confirm", note = null) =>
  svc(`select public.ops_decide_cash_deposit('${actor}', '${id}', '${decision}', ${note ? `'${note}'` : "null"}, null, null) as r`);
const rows = async (where) => (await db.query(`select leg::text as leg, from_user, to_user, amount, recorded_by, confirmed_by, confirmed_at, note from public.cod_handovers where ${where} order by created_at`)).rows;
const position = async (rider) =>
  (await svc(`select public.ops_rider_cash_position('${rider}', (now() at time zone 'Asia/Kolkata')::date) as p`)).rows[0].p;
const recon = async (rider = null) => {
  const r = await svc(`select public.ops_cash_reconciliation(null, (current_date - 40)::date, (current_date + 2)::date, ${rider ? `'${rider}'` : "null"}) as r`);
  if (!r.ok) throw new Error(r.msg);
  return r.rows[0].r;
};
const record = (actor, from, kind, amount, note = null, cid = null) =>
  svc(`select public.ops_record_cash_received('${actor}', '${from}', '${kind}', ${amount}, ${note ? `'${note}'` : "null"}, ${cid ? `'${cid}'` : "null"}) as r`);


/** The rider delivered an order and took this much cash. */
let n = 20;
const collected = async (rider, amount) => {
  const order = uuid(n++);
  await db.exec(`
    set session_replication_role = replica;
    insert into public.restaurants (id, name, slug, owner_id, zone_id) values ('${SHOP}', 'Shop', 'shop-0213', '${ADMIN}', '${zone}') on conflict do nothing;
    insert into public.orders (id, restaurant_id, customer_id, status, total, payment_method) values ('${order}', '${SHOP}', '${CUST}', 'delivered', ${amount}, 'cod');
    insert into public.deliveries (order_id, driver_id, cod_collected_amount, cod_collected_at) values ('${order}', '${rider}', ${amount}, now());
    set session_replication_role = origin;
  `);
};
const byHand = (rider, amount) => record(ADMIN, rider, "rider", amount);
const held = async (rider) => (await position(rider)).pending_deposit;

{
  await collected(R1, 2945);
  const hand = await byHand(R1, 2500);
  ok(hand.ok, "the owner writes down ₹2,500 by hand", hand.msg);
  ok((await held(R1)) === 445, "the rider still holds ₹445", String(await held(R1)));
  const dep = await declare(R1, 445, MGR);
  const c = await decide(MGR, dep);
  ok(c.ok, "the remaining ₹445 sent the same day is confirmed", c.msg);
  ok((await held(R1)) === 0, "and the rider holds nothing", String(await held(R1)));
  ok((await rows(`from_user = '${R1}'`)).length === 2, "two hand-ins, two records");
  const again = await decide(ADMIN, dep);
  ok(!again.ok && /already_decided/.test(again.msg), "confirming it twice is still refused", again.msg ?? "accepted");
}
{
  await collected(R2, 500);
  ok((await byHand(R2, 500)).ok, "all of a rider's ₹500 is written down by hand");
  const dup = await decide(MGR, await declare(R2, 500, MGR));
  ok(!dup.ok && /manual_handover_exists/.test(dup.msg), "the same ₹500 sent from the app is refused", dup.msg ?? "accepted");
  ok((await position(R2)).deposited_total === 500, "and counted once");
}
{
  await collected(R3, 1000);
  await byHand(R3, 600);
  const more = await decide(MGR, await declare(R3, 401, MGR));
  ok(!more.ok && /manual_handover_exists/.test(more.msg), "₹1 more than the rider still holds is refused", more.msg ?? "accepted");
}
{
  await collected(R4, 900);
  ok((await decide(MGR, await declare(R4, 300, MGR))).ok && (await decide(MGR, await declare(R4, 600, MGR))).ok, "two app deposits in one day work as before");
  ok((await held(R4)) === 0, "and add up");
  const hand = await byHand(R4, 50);
  ok(!hand.ok && /deposit_exists/.test(hand.msg), "cash written by hand after an app deposit is still refused", hand.msg ?? "accepted");
}
{
  const R5 = uuid(11), R6 = uuid(12);
  await db.exec(`
    select set_config('test.jwt','{"role":"service_role"}',false);
    insert into auth.users (id, email) select id, id || '@x.test' from unnest(array['${R5}','${R6}']::uuid[]) id;
    insert into public.profiles (id, role, full_name) values ('${R5}','driver','Ramu'), ('${R6}','driver','Rinku')
      on conflict (id) do update set role = excluded.role, full_name = excluded.full_name;
    insert into public.staff_zones (user_id, zone_id) values ('${R5}','${zone}'), ('${R6}','${zone}') on conflict do nothing;
    select set_config('test.jwt','',false);
  `);
  await collected(R5, 800);
  ok((await decide(MGR, await declare(R5, 500, MGR))).ok, "a manager confirms ₹500 of a rider's ₹800");
  const extra = await byHand(R5, 300);
  ok(extra.ok, "the owner writes down the other ₹300 the same day", extra.msg);
  ok((await held(R5)) === 0, "and the rider holds nothing", String(await held(R5)));
  await collected(R6, 800);
  await declare(R6, 500, MGR);
  const early = await byHand(R6, 300);
  ok(!early.ok && /deposit_exists/.test(early.msg), "while a deposit is waiting, writing cash down by hand is refused", early.msg ?? "accepted");
}
{
  await db.exec(`set role authenticated;`);
  const r = await db.query(`select public.ops_decide_cash_deposit('${ADMIN}', '${uuid(99)}', 'confirm', null, null, null)`).then(() => true, () => false);
  await db.exec(`reset role;`);
  ok(!r, "a signed-in session can't call it directly");
}

await db.close();
console.log(fails ? `\n${fails} check(s) failed` : "\nAll 0213 checks passed.");
process.exit(fails ? 1 : 0);
