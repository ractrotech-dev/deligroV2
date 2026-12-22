// Proves migration 0209 on the real migration chain: every function of ours that raised
// 40001 now raises P0001, and nothing else about it changed (body, owner, grants, security
// definer, search_path). A second run changes nothing.
//
// Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: node scripts/qa/sql/migration-0209.mjs
import { applyFile, files, freshChain } from "./chain-lib.mjs";

let fails = 0;
const ok = (c, m, extra = "") => {
  if (!c) fails++;
  console.log(`${c ? "ok  " : "FAIL"} ${m}${!c && extra ? " — " + extra : ""}`);
};

const { db, err } = await freshChain(208);
if (err) {
  console.log(`FAIL the migration chain does not apply: ${err}`);
  process.exit(1);
}
const snapshot = async () =>
  new Map(
    (
      await db.query(`select p.oid::regprocedure::text as sig, pg_get_functiondef(p.oid) as def, p.proowner::text as owner,
          p.proacl::text as acl, p.prosecdef as definer, p.proconfig::text as config, p.provolatile::text as volatility
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f','p')
          and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')`)
    ).rows.map((r) => [r.sig, r])
  );
const raises = (r) => /errcode\s*=\s*'40001'/i.test(r.def);

const before = await snapshot();
const hit = [...before.values()].filter(raises);
ok(hit.length > 0, `the chain has functions that raise 40001 (${hit.length})`);

const file = files.find((f) => f.startsWith("0209_"));
await applyFile(db, file);
const after = await snapshot();
ok(after.size === before.size, "no function was added or lost", `${before.size} -> ${after.size}`);
ok(![...after.values()].some(raises), "none raises 40001 any more");
for (const [sig, b] of before) {
  const a = after.get(sig);
  const want = raises(b) ? b.def.replace(/errcode\s*=\s*'40001'/gi, "errcode = 'P0001'") : b.def;
  const same = a && a.def === want && ["owner", "acl", "definer", "config", "volatility"].every((k) => a[k] === b[k]);
  if (!same || raises(b)) ok(same, `${sig}: ${raises(b) ? "only the code changed" : "untouched"}`);
}
await applyFile(db, file);
const twice = await snapshot();
ok([...twice].every(([s, r]) => r.def === after.get(s).def), "a second run changes nothing");

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
