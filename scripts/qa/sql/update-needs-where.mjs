// Supabase loads pg-safeupdate for API calls: an UPDATE or DELETE without a WHERE is
// refused there, though it works in the SQL editor and in PGlite. The admin's "one admin
// approves payments" switch failed on the live system that way (fixed by 0218). This reads
// the latest version of every function in the migrations and refuses such a statement.
//
// Usage: node scripts/qa/sql/update-needs-where.mjs
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("../../../supabase/migrations/", import.meta.url);
const files = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();

function functionsIn(sql) {
  const clean = sql.replace(/--[^\n]*/g, "");
  const re = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([\w."]+)\s*\([\s\S]*?\bas\s+(\$\w*\$)([\s\S]*?)\2/gi;
  return [...clean.matchAll(re)].map((m) => [m[1].toLowerCase(), m[3]]);
}

function withoutWhere(body) {
  const out = [];
  for (const st of body.replace(/'(?:[^']|'')*'/g, "''").split(";")) {
    const re = /\b(?:update\s+(?:only\s+)?[\w.]+(?:\s+(?:as\s+)?\w+)?\s+set\b|delete\s+from\s+[\w.]+)/gi;
    for (const m of st.matchAll(re)) {
      if (!/\bwhere\b/i.test(st.slice(m.index))) out.push(st.slice(m.index).replace(/\s+/g, " ").slice(0, 120));
    }
  }
  return out;
}

function check(list) {
  const latest = new Map();
  for (const f of list) for (const [name, body] of functionsIn(readFileSync(new URL(f, dir), "utf8"))) latest.set(name, { f, body });
  return { count: latest.size, bad: [...latest].flatMap(([name, { f, body }]) => withoutWhere(body).map((s) => `${name} (${f}): ${s}`)) };
}

let failed = 0;
const ok = (n, c, d = "") => { if (!c) failed++; console.log(`  ${c ? "ok  " : "FAIL"} ${n}${c ? "" : `\n       ${d}`}`); };

const now = check(files);
ok("the functions were found", now.count > 300, `${now.count} found`);
ok(`no function updates or deletes a whole table (${now.count} read)`, now.bad.length === 0, now.bad.join("\n       "));
const before = check(files.filter((f) => f < "0218"));
ok("the check notices the switch as it was before 0218", before.bad.length === 1 && before.bad[0].startsWith("ops_set_single_admin_payments"), before.bad.join("; "));
if (failed) process.exit(1);
