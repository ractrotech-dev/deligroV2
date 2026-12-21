// Proves migration 0207 on the real migration chain: a shop can't accept an order
// ('placed' → 'kitchen') inside the customer's cancel window; it can once the
// window is over, when that customer can't cancel, and an admin always can.
//
// Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: node scripts/qa/sql/migration-0207.mjs
import { freshChain } from "./chain-lib.mjs";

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

const uuid = (n) => `00000000-0000-4000-8000-0000000207${String(n).padStart(2, "0")}`;
const [ADMIN, CUST, CUST2, VEND, SHOP] = [1, 2, 3, 4, 5].map(uuid);
const ADDR = `'{"label":"Home","line":"1 Main Rd","lat":21.72,"lng":81.54}'::jsonb`;

async function as(role, uid, sql) {
  const claims = role === "authenticated" ? { role: "authenticated", sub: uid } : role === "service_role" ? { role: "service_role" } : {};
  await db.exec(`reset role; select set_config('test.uid','${uid ?? ""}',false); select set_config('test.jwt','${JSON.stringify(claims)}',false); set role ${role};`);
  try {
    return { ok: true, rows: (await db.query(sql)).rows };
  } catch (e) {
    return { ok: false, msg: String(e.message) };
  } finally {
    await db.exec(`reset role; select set_config('test.uid','',false); select set_config('test.jwt','',false);`);
  }
}

await db.exec(`select set_config('test.jwt','{"role":"service_role"}',false);`);
await db.exec(`
  insert into auth.users (id, email) select id, id || '@x.test' from unnest(array['${ADMIN}','${CUST}','${CUST2}','${VEND}']::uuid[]) id;
  insert into public.profiles (id, role, full_name) values
    ('${ADMIN}','admin','Owner'), ('${CUST}','customer','C'), ('${CUST2}','customer','C2'), ('${VEND}','restaurant','Shop')
    on conflict (id) do update set role = excluded.role, full_name = excluded.full_name;
  insert into public.restaurants (id, slug, name, owner_id, approved, is_open, lat, lng)
    values ('${SHOP}', 'wait-shop', 'Wait Shop', '${VEND}', true, true, 21.71, 81.53);
`);
await db.exec(`select set_config('test.jwt','',false);`);

async function newOrder(customer, ageSeconds = 0) {
  const r = await as("service_role", null, `
    insert into public.orders (customer_id, restaurant_id, address, payment_method, status)
    values ('${customer}','${SHOP}',${ADDR},'cod','placed') returning id`);
  if (!r.ok) throw new Error(r.msg);
  const id = r.rows[0].id;
  if (ageSeconds) await as("service_role", null, `update public.orders set created_at = now() - interval '${ageSeconds} seconds' where id = '${id}'`);
  return id;
}
const accept = (uid, id) => as("authenticated", uid, `update public.orders set status = 'kitchen' where id = '${id}' returning id`);
const statusOf = async (id) => (await as("service_role", null, `select status from public.orders where id = '${id}'`)).rows[0].status;

let id = await newOrder(CUST);
let r = await accept(VEND, id);
ok(!r.ok && /accept_too_early/.test(r.msg), "the shop can't accept a 0-second-old order", r.msg ?? JSON.stringify(r.rows));
ok((await statusOf(id)) === "placed", "...and it stays placed for the customer to cancel");

id = await newOrder(CUST, 10);
r = await accept(VEND, id);
ok(!r.ok && /accept_too_early/.test(r.msg ?? ""), "...nor a 10-second-old one");

id = await newOrder(CUST, 25);
r = await accept(VEND, id);
ok(r.ok && (await statusOf(id)) === "kitchen", "the shop can accept once 20 seconds have passed", r.msg);

await as("service_role", null, `update public.platform_settings set customer_cancel_seconds = 60`);
id = await newOrder(CUST, 25);
r = await accept(VEND, id);
ok(!r.ok && /accept_too_early/.test(r.msg ?? ""), "the window follows the setting (60 s)", r.msg);
await as("service_role", null, `update public.platform_settings set customer_cancel_seconds = 20`);

id = await newOrder(CUST);
r = await accept(ADMIN, id);
ok(r.ok && (await statusOf(id)) === "kitchen", "an admin can accept at once", r.msg);

r = await as("service_role", null, `insert into public.role_feature_flags (role, feature, subject_kind, subject_id, enabled) values ('customer','customer.cancel','profile','${CUST2}', false) returning id`);
ok(r.ok, "seed: customer 2 can't cancel", r.msg);
id = await newOrder(CUST2);
r = await accept(VEND, id);
ok(r.ok && (await statusOf(id)) === "kitchen", "no wait when this customer can't cancel", r.msg);

id = await newOrder(CUST);
r = await as("authenticated", CUST, `select public.customer_cancel_order('${id}') as res`);
ok(r.ok && (await statusOf(id)) === "cancelled", "the customer can still cancel inside the window", r.msg);

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
