// Proves migration 0210 (festival themes) on the real migration chain: only the server,
// acting for a developer, can save, stop or delete a theme; each change writes one audit
// row and a refused one writes none; nobody can read or write the table around the
// functions; bad colours, dates and apps are refused; a second run keeps the data.
//
// Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: node scripts/qa/sql/migration-0210.mjs
import { applyFile, files, freshChain } from "./chain-lib.mjs";

let passed = 0, failed = 0;
const ok = (n, c, extra) => {
  if (c) passed++; else failed++;
  console.log(`  ${c ? "ok  " : "FAIL"} ${n}${!c && extra ? ` — ${extra}` : ""}`);
};

const { db, err } = await freshChain(210);
if (err) {
  console.log(`FAIL the migration chain does not apply: ${err}`);
  process.exit(1);
}

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [DEV, ADMIN, CUST] = [uid(1), uid(2), uid(3)];
await db.exec(`select set_config('test.jwt', '{"role":"service_role"}', false)`);
for (const [id, role] of [[DEV, "developer"], [ADMIN, "admin"], [CUST, "customer"]]) {
  await db.exec(`insert into auth.users (id, email) values ('${id}', '${role}@qa.test')`);
  await db.exec(`insert into public.profiles (id, role, full_name) values ('${id}', '${role}', 'QA ${role}')
    on conflict (id) do update set role = excluded.role, full_name = excluded.full_name`);
}
await db.exec("select set_config('test.jwt', '', false)");

async function as(role, user, sql, params) {
  const claims = JSON.stringify(user ? { role, sub: user } : { role });
  await db.exec(`set role ${role}; select set_config('test.uid','${user ?? ""}',false); select set_config('test.jwt','${claims}',false);`);
  try { return { ok: true, rows: (await db.query(sql, params)).rows }; }
  catch (e) { return { ok: false, msg: String(e.message) }; }
  finally { await db.exec("reset role; select set_config('test.uid','',false); select set_config('test.jwt','',false);"); }
}
const srv = (sql, params) => as("service_role", null, sql, params);
const fails = (r, re) => !r.ok && re.test(r.msg);
const palette = { accent: "#4a3fb5", accentSoft: "#eae8fb", accentInk: "#3f35a0", onAccent: "#ffffff", bannerFrom: "#241e66", bannerTo: "#5b3fa8", onBanner: "#ffffff" };
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString();
const entry = (over = {}) => ({
  key: "new-year", name: "New Year", title: "Happy New Year", subtitle: "Good food", motion: "sparkle", motif: "star",
  intensity: "full", light: palette, dark: palette, apps: ["customer"], starts_at: day(-1), ends_at: day(2), ...over,
});
const save = (actor, id, e) => srv("select public.save_festival_theme($1, $2, $3::jsonb) as id", [actor, id, JSON.stringify(e)]);
const audits = async () => (await db.query("select actor_id, actor_role, action, entity_id, before, after from public.ops_audit_log where entity_type = 'festival_theme' order by id")).rows;
const rows = async () => (await db.query("select * from public.festival_themes order by created_at")).rows;

console.log("\n── who may write ──");
ok("an admin is refused", fails(await save(ADMIN, null, entry()), /forbidden/));
ok("a customer is refused", fails(await save(CUST, null, entry()), /forbidden/));
ok("an unknown person is refused", fails(await save(uid(99), null, entry()), /forbidden/));
ok("no actor is refused", fails(await save(null, null, entry()), /forbidden/));
for (const fn of ["save_festival_theme($1, null, '{}'::jsonb)", "stop_festival_theme($1, $1)", "delete_festival_theme($1, $1)"]) {
  for (const role of ["authenticated", "anon"]) {
    ok(`${role} cannot call ${fn.split("(")[0]}, even as the developer`, fails(await as(role, DEV, `select public.${fn}`, [DEV]), /permission denied/));
  }
}
ok("the actor check cannot be called on its own", fails(await srv("select public._festival_actor($1)", [DEV]), /permission denied/));
ok("nothing was saved or logged by any of that", (await rows()).length === 0 && (await audits()).length === 0);

console.log("\n── who may read or write around the functions ──");
for (const role of ["anon", "authenticated"]) {
  ok(`${role} cannot read the table`, fails(await as(role, role === "anon" ? null : DEV, "select * from public.festival_themes"), /permission denied/));
}
ok("the server can read it", (await srv("select * from public.festival_themes")).ok);
for (const sql of ["delete from public.festival_themes", "update public.festival_themes set name = 'x'", "insert into public.festival_themes (key) values ('custom')", "truncate public.festival_themes"]) {
  ok(`even the server cannot "${sql.split(" ").slice(0, 2).join(" ")}" directly`, fails(await srv(sql), /permission denied/));
}
const rls = (await db.query("select relrowsecurity as on, (select count(*)::int from pg_policies where tablename = 'festival_themes') as policies from pg_class where oid = 'public.festival_themes'::regclass")).rows[0];
ok("row level security is on, with no policies", rls.on === true && rls.policies === 0, JSON.stringify(rls));

console.log("\n── save, edit, stop, delete ──");
let r = await save(DEV, null, entry({ apps: ["rider", "customer", "customer"] }));
const id = r.rows?.[0]?.id;
let row = (await rows())[0];
ok("a developer saves one", r.ok && row?.id === id, r.msg);
ok("each app is kept once", JSON.stringify(row?.apps) === '["customer","rider"]', JSON.stringify(row?.apps));
ok("who saved it is recorded", row?.created_by === DEV && row?.updated_by === DEV);
let log = await audits();
ok("one audit row: create, by the developer, with what was saved", log.length === 1 && log[0].action === "festival.create" && log[0].actor_id === DEV && log[0].actor_role === "developer" && log[0].entity_id === id && log[0].before === null && log[0].after.title === "Happy New Year");

r = await srv("select public.stop_festival_theme($1, $2) as done", [DEV, id]);
row = (await rows())[0];
ok("it stops at once", r.rows?.[0]?.done === true && row.stopped_at !== null, r.msg);
r = await srv("select public.stop_festival_theme($1, $2) as done", [DEV, id]);
ok("stopping it again does nothing and logs nothing", r.rows?.[0]?.done === false && (await audits()).length === 2);

r = await save(DEV, id, entry({ title: "Welcome 2027", subtitle: null }));
row = (await rows())[0];
ok("editing changes the same row and puts it back on", r.ok && (await rows()).length === 1 && row.title === "Welcome 2027" && row.subtitle === "" && row.stopped_at === null, r.msg);
log = await audits();
ok("the edit is logged with before and after", log.length === 3 && log[2].action === "festival.update" && log[2].before.title === "Happy New Year" && log[2].after.title === "Welcome 2027");
ok("an id the caller sends inside the entry is ignored", (await save(DEV, null, entry({ id, created_by: ADMIN }))).rows?.[0]?.id !== id && (await rows()).every((x) => x.created_by === DEV));

ok("editing one that does not exist is refused", fails(await save(DEV, uid(77), entry()), /not_found/));
ok("stopping one that does not exist is refused", fails(await srv("select public.stop_festival_theme($1, $2)", [DEV, uid(77)]), /not_found/));
ok("an admin cannot stop or delete one", fails(await srv("select public.stop_festival_theme($1, $2)", [ADMIN, id]), /forbidden/) && fails(await srv("select public.delete_festival_theme($1, $2)", [ADMIN, id]), /forbidden/));
r = await srv("select public.delete_festival_theme($1, $2) as done", [DEV, id]);
log = await audits();
ok("a developer deletes it, and the audit row keeps what it was", r.rows?.[0]?.done === true && !(await rows()).some((x) => x.id === id) && log.at(-1).action === "festival.delete" && log.at(-1).before.title === "Welcome 2027" && log.at(-1).after === null, r.msg);
r = await srv("select public.delete_festival_theme($1, $2) as done", [DEV, id]);
ok("deleting it again does nothing", r.rows?.[0]?.done === false && (await audits()).length === log.length);

console.log("\n── bad entries are refused ──");
const before = (await rows()).length;
const bad = {
  "a colour that is not #rrggbb": { light: { ...palette, accent: "red;}" } },
  "a missing colour": { dark: { ...palette, onBanner: undefined } },
  "an extra colour": { dark: { ...palette, green: "#00ff00" } },
  "colours that are not an object": { light: ["#ffffff"] },
  "no colours": { light: null },
  "an unknown animation": { motion: "fireworks" },
  "an unknown pattern": { motif: "deity" },
  "an unknown app": { apps: ["customer", "admin"] },
  "no apps": { apps: [] },
  "apps that are not a list": { apps: "customer" },
  "an end before the start": { starts_at: day(2), ends_at: day(1) },
  "more than 60 days": { starts_at: day(0), ends_at: day(61) },
  "no dates": { starts_at: null },
  "a title over 40 characters": { title: "x".repeat(41) },
  "a subtitle over 80 characters": { subtitle: "x".repeat(81) },
  "an empty title": { title: "" },
};
for (const [name, over] of Object.entries(bad)) ok(name, !(await save(DEV, null, entry(over))).ok);
ok("none of them left a row or an audit row", (await rows()).length === before && (await audits()).length === log.length);

console.log("\n── running it again ──");
const kept = JSON.stringify(await rows());
const again = await applyFile(db, files.find((f) => f.startsWith("0210_")));
ok("a second run applies cleanly", again === null, again);
ok("and keeps the saved themes", JSON.stringify(await rows()) === kept);
ok("and still refuses signed-in users", fails(await as("authenticated", DEV, "select * from public.festival_themes"), /permission denied/));
await db.exec(`delete from auth.users where id = '${DEV}'`);
row = (await rows())[0];
ok("removing the developer's account keeps the theme and clears the name on it", (await rows()).length === before && row.created_by === null && row.updated_by === null);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
