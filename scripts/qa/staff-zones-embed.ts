/**
 * staff_zones has two foreign keys to profiles (user_id, assigned_by), so an
 * embed of `profiles` from it must name the key. A bare `profiles!inner(...)`
 * is refused by PostgREST with PGRST201, which made every manager's rider list
 * answer 500 (QA final test 2026-12-21; admins skip that query, so it hid).
 * Static scan, no database. Run: npx tsx scripts/qa/staff-zones-embed.ts
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

let fail = 0;
let checked = 0;
for (const file of walk("src")) {
  const src = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const re = /from\("staff_zones"\)([\s\S]{0,200}?)\.select\(\s*"([^"]*)"/g;
  for (const m of src.matchAll(re)) {
    checked++;
    const sel = m[2];
    if (/\bprofiles(?:!inner)?\(/.test(sel)) {
      fail++;
      console.log(`FAIL ${file}: staff_zones embeds profiles without naming the key: "${sel}"`);
    }
  }
}
if (checked === 0) {
  console.log("FAIL no staff_zones selects found; the scan is broken");
  process.exit(1);
}
if (fail) process.exit(1);
console.log(`staff-zones-embed: ${checked} staff_zones selects checked, all name their profiles key`);
