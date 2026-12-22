// Proves migration 0208 on the real migration chain: consent receipts can't be changed,
// people see only their own, an account closes the way the rules say, a rider's position
// ends with the delivery, and a shop stops seeing customers of old orders.
//
// Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: node scripts/qa/sql/migration-0208.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { freshChain, root } from "./chain-lib.mjs";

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

const uuid = (n) => `00000000-0000-4000-8000-0000000208${String(n).padStart(2, "0")}`;
const [ADMIN, CUST, CUST2, VEND, RIDER, SHOP, RICH] = [1, 2, 3, 4, 5, 6, 7].map(uuid);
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
const sr = (sql) => as("service_role", null, sql);
const user = (uid, sql) => as("authenticated", uid, sql);
const must = async (p) => {
  const r = await p;
  if (!r.ok) throw new Error(r.msg);
  return r.rows;
};
// Set-up that no app role may do (moving clocks back, a wallet balance).
async function owner(sql) {
  await db.exec(`reset role; set session_replication_role = replica;`);
  try {
    return (await db.query(sql)).rows;
  } finally {
    await db.exec(`set session_replication_role = origin;`);
  }
}

await db.exec(`select set_config('test.jwt','{"role":"service_role"}',false);`);
await db.exec(`
  insert into auth.users (id, email) select id, id || '@x.test' from unnest(array['${ADMIN}','${CUST}','${CUST2}','${VEND}','${RIDER}','${RICH}']::uuid[]) id;
  insert into public.profiles (id, role, full_name, phone) values
    ('${ADMIN}','admin','Owner',null), ('${CUST}','customer','Asha','+919000000001'), ('${CUST2}','customer','Ravi','+919000000002'),
    ('${VEND}','restaurant','Shop',null), ('${RIDER}','driver','Rider',null), ('${RICH}','customer','Meera','+919000000003')
    on conflict (id) do update set role = excluded.role, full_name = excluded.full_name, phone = excluded.phone;
  insert into public.restaurants (id, slug, name, owner_id, approved, is_open, lat, lng)
    values ('${SHOP}', 'privacy-shop', 'Privacy Shop', '${VEND}', true, true, 21.71, 81.53);
`);
await db.exec(`select set_config('test.jwt','',false);`);

// ── consent ──
const consent = (role, uid, granted) =>
  as(role, uid, `select public.set_privacy_consent('${CUST}','advertising_measurement',${granted},1,'web','settings')`);
let r = await consent("authenticated", CUST, true);
ok(!r.ok, "a signed-in person can't call the consent function directly");
r = await consent("service_role", null, true);
ok(r.ok, "the server records a yes", r.msg);
await must(consent("service_role", null, false));
await must(consent("service_role", null, true));
r = await user(CUST, `select granted, role from public.privacy_consent_receipts order by id`);
ok(r.ok && r.rows.length === 3 && r.rows[1].granted === false && r.rows[0].role === "customer", "every answer is kept, with the role read by the database", JSON.stringify(r));
r = await user(CUST2, `select 1 from public.privacy_consent_receipts union all select 1 from public.privacy_consents`);
ok(r.ok && r.rows.length === 0, "another customer sees none of it", JSON.stringify(r));
r = await as("anon", null, `select 1 from public.privacy_consents`);
ok(!r.ok, "a signed-out visitor can't read it");
for (const role of ["authenticated", "service_role"]) {
  r = await as(role, CUST, `insert into public.privacy_consents (user_id,purpose,granted,disclosure_version) values ('${CUST}','marketing_messages',true,1)`);
  ok(!r.ok, `${role} can't write a choice around the function`);
  r = await as(role, CUST, `update public.privacy_consent_receipts set granted = false`);
  ok(!r.ok, `${role} can't change a receipt`);
}
for (const sql of [`update public.privacy_consent_receipts set granted = false`, `delete from public.privacy_consent_receipts`, `truncate public.privacy_consent_receipts`]) {
  let msg = "";
  try { await db.exec(sql); } catch (e) { msg = String(e.message); }
  ok(/append-only/.test(msg), `even the database owner is refused: ${sql.split(" ")[0]}`, msg);
}

// ── permission answers ──
r = await sr(`select public.log_permission_event('${CUST}','customer_location','granted','android',1)`);
ok(r.ok, "a permission answer is recorded", r.msg);
r = await sr(`select public.log_permission_event('${CUST}','lat 21.7','granted','android',1)`);
ok(!r.ok, "free text is refused as a permission name");

// ── rider position ──
async function newOrder(customer, status = "placed") {
  const [{ id }] = await must(sr(`insert into public.orders (customer_id, restaurant_id, address, payment_method, status) values ('${customer}','${SHOP}',${ADDR},'cod','placed') returning id`));
  if (status !== "placed") await owner(`update public.orders set status = '${status}' where id = '${id}'`);
  return id;
}
const order = await newOrder(CUST, "on_the_way");
await owner(`delete from public.deliveries where order_id = '${order}'`);
await owner(`insert into public.deliveries (order_id, driver_id, status, driver_lat, driver_lng, driver_location_at) values ('${order}','${RIDER}','picked_up',21.7,81.5,now())`);
await must(sr(`update public.deliveries set driver_lat = 21.701 where order_id = '${order}'`));
let [d] = await must(sr(`select driver_lat from public.deliveries where order_id = '${order}'`));
ok(d.driver_lat === 21.701, "the position stays while the delivery is running");
r = await user(VEND, `select driver_lat from public.deliveries`);
ok(r.ok && r.rows.length === 0, "a shop can't read deliveries, so never a rider's position", JSON.stringify(r));
r = await user(RIDER, `select 1 from public.deliveries`);
ok(r.ok && r.rows.length === 1, "the rider still reads their own", JSON.stringify(r));
r = await sr(`update public.deliveries set status = 'failed', failure_reason = 'test', failed_at = now(), correction_reason = 'staff_test' where order_id = '${order}'`);
ok(r.ok, "the delivery ends", r.msg);
[d] = await must(sr(`select driver_lat, driver_lng, driver_location_at from public.deliveries where order_id = '${order}'`));
ok(d.driver_lat === null && d.driver_lng === null && d.driver_location_at === null, "the position is erased when it ends", JSON.stringify(d));
const ev = await must(sr(`select lat from public.delivery_events where order_id = '${order}' and kind = 'failed'`));
ok(ev.length === 1 && ev[0].lat === 21.701, "where the last step happened is still in the delivery log", JSON.stringify(ev));

// ── what a shop sees of a customer ──
const sees = async () => (await must(user(VEND, `select full_name from public.profiles where id = '${CUST}'`))).length === 1;
ok(await sees(), "a shop sees the customer of an open order");
await owner(`update public.orders set status = 'delivered' where id = '${order}'`);
ok(await sees(), "...and of a recent one");
await owner(`update public.orders set created_at = now() - interval '32 days' where id = '${order}'`);
ok(!(await sees()), "...and not of one older than 31 days");

// ── closing an account ──
const ask = (role, uid, who) => as(role, uid, `select * from public.request_account_deletion('${who}','moving','web')`);
r = await ask("authenticated", CUST, CUST);
ok(!r.ok, "nobody can ask around the server");
r = await ask("service_role", null, ADMIN);
ok(!r.ok && /admin_account/.test(r.msg), "an admin account can't be closed this way", r.msg);
const open = await newOrder(CUST);
r = await ask("service_role", null, CUST);
ok(!r.ok && /order_in_progress/.test(r.msg), "not while an order is running", r.msg);
await owner(`update public.orders set status = 'cancelled' where id = '${open}'`);
const [req] = await must(ask("service_role", null, CUST));
const [again] = await must(ask("service_role", null, CUST));
ok(req.status === "scheduled" && req.id === again.id, "asking twice makes one request");
const wait = (new Date(req.due_at) - new Date(req.requested_at)) / 86400000;
ok(Math.round(wait) === 7, "it waits 7 days", String(wait));
const erase = (id) => sr(`select public.erase_customer_account('${id}') as r`);
ok((await must(erase(req.id)))[0].r === "not_due", "nothing is erased before the day");
ok((await must(sr(`select public.cancel_account_deletion('${CUST}') as r`)))[0].r === true, "it can be called off");
const [req2] = await must(ask("service_role", null, CUST));
await owner(`update public.account_deletion_requests set due_at = now() - interval '1 minute' where id = '${req2.id}'`);
await must(sr(`insert into public.addresses (user_id, line, lat, lng) values ('${CUST}','1 Main Rd',21.72,81.54)`));
const late = await newOrder(CUST);
ok((await must(erase(req2.id)))[0].r === "waiting", "an order placed meanwhile puts it off");
await owner(`update public.orders set status = 'cancelled' where id = '${late}'`);
await owner(`insert into auth.sessions (user_id) values ('${CUST}')`);
await owner(`insert into auth.identities (user_id, provider, identity_data) values ('${CUST}','phone','{"phone":"919000000001"}')`);
await owner(`update auth.users set email = 'p919000000001@phone.deligro.app', phone = '919000000001', raw_user_meta_data = '{"phone":"+919000000001"}' where id = '${CUST}'`);
await owner(`insert into public.support_tickets (id, requester_id, requester_role, category, subject, lat, lng) values ('${uuid(20)}','${CUST}','customer','order','Late',21.7,81.5)`);
await owner(`insert into public.support_messages (ticket_id, author_id, author_role, body) values ('${uuid(20)}','${CUST}','customer','I live at 1 Main Rd')`);
r = await user(CUST, `select public.erase_customer_account('${req2.id}')`);
ok(!r.ok, "a customer can't run the erasure");
r = await erase(req2.id);
ok(r.ok && r.rows[0].r === "erased", "on the day, the account is erased", r.msg ?? JSON.stringify(r.rows));
const [p] = await must(sr(`select full_name, phone, avatar_url, onesignal_id, account_status from public.profiles where id = '${CUST}'`));
ok(p.full_name === "Closed account" && !p.phone && !p.avatar_url && !p.onesignal_id && p.account_status === "suspended", "name, phone, picture and push id are gone", JSON.stringify(p));
const orders = await must(sr(`select address::text a, total from public.orders where customer_id = '${CUST}'`));
ok(orders.length === 3 && orders.every((o) => !/Main Rd|21\.7/.test(o.a)), "orders stay as records, without the address or pin", JSON.stringify(orders));
const left = await must(sr(`select (select count(*) from public.addresses where user_id = '${CUST}')::int a, (select count(*) from public.delivery_events where order_id = '${order}' and lat is not null)::int e, (select count(*) from public.support_tickets where requester_id = '${CUST}' and lat is not null)::int t, (select count(*) from public.support_messages where body like '%Main Rd%')::int m, (select count(*) from public.privacy_consents where user_id = '${CUST}')::int c`));
ok(Object.values(left[0]).every((n) => n === 0), "saved addresses, doorstep positions, ticket words and choices are gone", JSON.stringify(left[0]));
ok((await owner(`select 1 from auth.sessions where user_id = '${CUST}'`)).length === 0, "every device is signed out");
const [login] = await owner(`select u.*, (select count(*) from auth.identities i where i.user_id = u.id)::int ids, u.banned_until > now() as banned from auth.users u where id = '${CUST}'`);
ok(!JSON.stringify(login).includes("9000000001") && login.ids === 0 && login.banned === true, "the number is gone from the sign-in record, so the person can sign up afresh", JSON.stringify(login));
ok((await must(erase(req2.id)))[0].r === "not_due", "running it again does nothing");
await must(sr(`select public.account_deletion_files_removed('${req2.id}')`));
ok((await must(sr(`select files_removed_at from public.account_deletion_requests where id = '${req2.id}'`)))[0].files_removed_at !== null, "the website can record that the stored files are gone");

// Wallet money goes to a person first.
await owner(`update public.profiles set wallet_balance = 50 where id = '${RICH}'`);
const [rich] = await must(ask("service_role", null, RICH));
ok(rich.status === "in_review" && rich.due_at === null, "a customer with wallet money goes to an admin, not to the timer");
const decide = (actor, id, what, note) => sr(`select public.decide_account_deletion('${actor}','${id}','${what}',${note ? `'${note}'` : "null"}) as r`);
r = await decide(ADMIN, rich.id, "completed", "done");
ok(!r.ok && /wallet_not_empty/.test(r.msg), "an admin can't approve while the money is there", r.msg);
await owner(`update public.profiles set wallet_balance = 0 where id = '${RICH}'`);
r = await decide(ADMIN, rich.id, "completed", "paid out");
ok(r.ok && (await must(erase(rich.id)))[0].r === "erased", "once settled and approved it is erased", r.msg);

await owner(`update public.restaurants set owner_id = '${CUST2}' where id = '${SHOP}'`);
const [own] = await must(ask("service_role", null, CUST2));
ok(own.status === "in_review", "a customer who also owns a shop goes to an admin");
r = await decide(ADMIN, own.id, "completed", "done");
ok(!r.ok && /owns_shop/.test(r.msg), "...who can't erase them while they own it", r.msg);
await must(sr(`select public.cancel_account_deletion('${CUST2}')`));
await owner(`update public.restaurants set owner_id = '${VEND}' where id = '${SHOP}'`);

const [vr] = await must(ask("service_role", null, VEND));
ok(vr.status === "in_review", "a shop's request waits for an admin");
ok(!(await decide(CUST2, vr.id, "completed", "x")).ok, "only an admin decides");
ok(!(await decide(ADMIN, vr.id, "refused", "")).ok, "a decision needs a note");
r = await decide(ADMIN, vr.id, "refused", "Settlement is still open");
ok(r.ok, "an admin can refuse with a reason", r.msg);
r = await sr(`select count(*)::int n from public.ops_audit_log where action = 'privacy.deletion_decided'`);
ok(r.ok && r.rows[0].n === 2, "both decisions are in the audit log", JSON.stringify(r));

// ── how long things are kept ──
const keep = (actor, key, days) => sr(`select public.set_retention_policy('${actor}','${key}',${days},'test') as r`);
ok(!(await keep(CUST2, "offer_taps", 5)).ok, "only an admin changes how long things are kept");
ok(!(await keep(ADMIN, "orders_and_payments", 5)).ok, "financial records can't be given a number here");
r = await user(CUST2, `select 1 from public.data_retention_policies`);
ok(!r.ok, "a customer can't read the settings table");
const o3 = await newOrder(CUST2);
await owner(`insert into public.delivery_events (delivery_id, order_id, kind, lat, lng, created_at) values (gen_random_uuid(),'${o3}','arrived_drop',21.7,81.5,now() - interval '91 days'), (gen_random_uuid(),'${o3}','arrived_drop',21.7,81.5,now() - interval '89 days')`);
r = await user(CUST2, `select public.privacy_retention_sweep()`);
ok(!r.ok, "a customer can't run the tidy-up");
r = await sr(`select public.privacy_retention_sweep() as r`);
ok(r.ok && r.rows[0].r.delivery_step_positions === 1, "positions past 90 days are erased, newer ones stay", r.msg ?? JSON.stringify(r.rows));
ok(r.ok && !("notifications" in r.rows[0].r), "an undecided time erases nothing");

// ── pictures ──
r = await as("anon", null, `select 1 from storage.objects where bucket_id = 'avatars'`);
const pol = await owner(`select policyname from pg_policies where tablename = 'objects' and policyname like 'avatars%read'`);
ok(pol.length === 1 && pol[0].policyname === "avatars_owner_read", "the avatars bucket can't be listed", JSON.stringify(pol));

// Deleting a person who has receipts still works.
await must(sr(`select public.set_privacy_consent('${CUST2}','marketing_messages',true,1,'web','settings')`));
await owner(`delete from public.orders where customer_id = '${CUST2}'`);
let del = "";
try { await db.exec(`reset role; delete from public.profiles where id = '${CUST2}'`); } catch (e) { del = String(e.message); }
ok(del === "", "receipts never stop a profile from being deleted", del);

// ── "Download my information" names real columns ──
{
  const src = readFileSync(path.join(root, "src/lib/data-access/privacy.ts"), "utf8");
  const orderColumns = /const ORDER_COLUMNS =\s*"([^"]+)"/.exec(src)[1];
  const parts = [...src.matchAll(/table: "(\w+)", owner: "(\w+)", order: "(\w+)", columns: (?:"([^"]+)"|ORDER_COLUMNS)/g)];
  const have = new Set((await owner(`select table_name || '.' || column_name as c from information_schema.columns where table_schema = 'public'`)).map((x) => x.c));
  const wrong = parts.flatMap(([, table, own, order, cols]) =>
    [own, order, ...(cols ?? orderColumns).replace(/,?\s*\w+\([^)]*\)/g, "").split(",").map((c) => c.trim())].filter((c) => c && !have.has(`${table}.${c}`)).map((c) => `${table}.${c}`));
  ok(parts.length >= 16 && wrong.length === 0, `all ${parts.length} parts of the export read columns that exist`, wrong.join(", "));
}

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
