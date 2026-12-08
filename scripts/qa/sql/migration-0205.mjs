// Proves migration 0205 on the real migration chain: profiles.signup_source is
// server-only and write-once, hidden from anon/authenticated, and
// signup_source_report() counts sign-ups and delivered orders per tag.
//
// Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: node scripts/qa/sql/migration-0205.mjs
import { freshChain, one as rows } from "./chain-lib.mjs";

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

const uuid = (n) => `00000000-0000-4000-8000-0000000205${String(n).padStart(2, "0")}`;
const [ADMIN, A, B, C, VEND, SHOP] = [1, 2, 3, 4, 5, 6].map(uuid);
const IN_TOWN = `'{"label":"Home","line":"1 Main Rd","lat":21.72,"lng":81.54}'::jsonb`;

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
  insert into auth.users (id, email) select id, id || '@x.test' from unnest(array['${ADMIN}','${A}','${B}','${C}','${VEND}']::uuid[]) id;
  insert into public.profiles (id, role, full_name) values
    ('${ADMIN}','admin','Owner'), ('${A}','customer','A'), ('${B}','customer','B'), ('${C}','customer','C'), ('${VEND}','restaurant','Shop')
    on conflict (id) do update set role = excluded.role, full_name = excluded.full_name;
  insert into public.restaurants (id, slug, name, owner_id, approved, is_open, lat, lng)
    values ('${SHOP}', 'src-shop', 'Src Shop', '${VEND}', true, true, 21.71, 81.53);
`);
await db.exec(`select set_config('test.jwt','',false);`);

const source = async (id) => (await rows(db, `select signup_source from public.profiles where id = '${id}'`))[0].signup_source;

// The server sets it once.
let r = await as("service_role", null, `update public.profiles set signup_source = 'poster-dec' where id = '${A}' and signup_source is null`);
ok(r.ok && (await source(A)) === "poster-dec", "the server records a tag", r.msg);
r = await as("service_role", null, `update public.profiles set signup_source = 'other' where id = '${A}'`);
ok((await source(A)) === "poster-dec", "...and it is write-once, even for the server");
await as("service_role", null, `update public.profiles set signup_source = 'wa-group' where id = '${B}'`);

// The shape is enforced.
r = await as("service_role", null, `update public.profiles set signup_source = '<b>x</b>' where id = '${C}'`);
ok(!r.ok, "a tag outside [a-z0-9_-] is refused");

// A customer can't set or change their own.
r = await as("authenticated", C, `update public.profiles set signup_source = 'self-tagged', full_name = 'C2' where id = '${C}'`);
ok((await source(C)) === null, "a customer can't tag themselves", r.msg);
r = await as("authenticated", A, `update public.profiles set signup_source = 'changed' where id = '${A}'`);
ok((await source(A)) === "poster-dec", "a customer can't change their tag");

// Not readable by anon or authenticated.
r = await as("authenticated", A, `select signup_source from public.profiles where id = '${A}'`);
ok(!r.ok && /permission denied/i.test(r.msg), "authenticated can't read the column", r.msg);
r = await as("anon", null, `select signup_source from public.profiles limit 1`);
ok(!r.ok, "anon can't read the column");

// Orders: A has two delivered, B one cancelled, C one delivered.
await db.exec(`
  insert into public.orders (customer_id, restaurant_id, address, payment_method, status) values
    ('${A}','${SHOP}',${IN_TOWN},'cod','delivered'),
    ('${A}','${SHOP}',${IN_TOWN},'cod','delivered'),
    ('${B}','${SHOP}',${IN_TOWN},'cod','cancelled'),
    ('${C}','${SHOP}',${IN_TOWN},'cod','delivered');
`).catch((e) => ok(false, "seed orders", String(e.message)));

r = await as("service_role", null, `select * from public.signup_source_report(now() - interval '1 day')`);
ok(r.ok, "the server can run the report", r.msg);
const by = Object.fromEntries((r.rows ?? []).map((x) => [x.source ?? "(none)", x]));
ok(Number(by["poster-dec"]?.signups) === 1 && Number(by["poster-dec"]?.ordered) === 1 && Number(by["poster-dec"]?.delivered_orders) === 2, "poster-dec: 1 sign-up, ordered, 2 delivered", JSON.stringify(by["poster-dec"]));
ok(Number(by["wa-group"]?.signups) === 1 && Number(by["wa-group"]?.ordered) === 0, "wa-group: a cancelled order is not an order", JSON.stringify(by["wa-group"]));
ok(Number(by["(none)"]?.signups) === 1 && Number(by["(none)"]?.ordered) === 1, "untagged customers are one row", JSON.stringify(by["(none)"]));
ok(!by["admin"] && Object.values(by).reduce((n, x) => n + Number(x.signups), 0) === 3, "only customers are counted");

r = await as("authenticated", ADMIN, `select * from public.signup_source_report(now() - interval '1 day')`);
ok(!r.ok, "the report is not callable from the browser, even by an admin");

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
