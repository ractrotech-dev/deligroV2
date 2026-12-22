/**
 * QA — Deligro is English only (owner, 2026-12-22): the website, the PWA, the
 * server's messages and pushes, and all four apps.
 *
 * Fails on any Devanagari character in a product or script file, and on the
 * old translation helpers coming back. What people type themselves (names,
 * addresses, notes, reviews) may be in any script and is stored as typed; the
 * tests for that use another script.
 *
 * Runs offline. Usage: npm run test:english-only
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..");
const DEVANAGARI = /[\u0900-\u097F]/;
/** Escapes and entities would render just the same. */
const ESCAPED = /\\u\{?0?09[0-7][0-9a-f]\}?|&#x0?9[0-7][0-9a-f];/i;
const HELPERS = /lib\/i18n\/|lang-provider|language-switch|\buseLang\(|\bHINDI_ENABLED\b|["']hi-IN["']|\bhi:\s*["'`]/;
const TEXT = /\.(tsx?|jsx?|mjs|cjs|css|json|html|svg|txt|xml|dart|java|kt|swift|plist|ya?ml|arb|strings|sql|sh|ps1|webmanifest)$/i;
/** The scripts that name the character range on purpose, to look for it. */
const LOOKS_FOR_IT = /^scripts\/qa\/|^scripts\/lib\/legacy-db\.ts$|^apps\/[^/]+\/test\//;

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src", "public", "mobile", "supabase", "scripts", "apps"], {
  cwd: ROOT,
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
})
  .split("\n")
  .filter((f) => TEXT.test(f) && existsSync(join(ROOT, f)));

let failed = 0;
function check(name: string, bad: string[]) {
  if (bad.length === 0) return console.log(`  ok   ${name}`);
  failed++;
  console.log(`  FAIL ${name} — ${bad.slice(0, 15).join(", ")}${bad.length > 15 ? ` and ${bad.length - 15} more` : ""}`);
}

const script: string[] = [];
const escaped: string[] = [];
const helpers: string[] = [];
for (const f of files) {
  readFileSync(join(ROOT, f), "utf8")
    .split("\n")
    .forEach((line, i) => {
      if (DEVANAGARI.test(line)) script.push(`${f}:${i + 1}`);
      if (LOOKS_FOR_IT.test(f)) return;
      if (ESCAPED.test(line)) escaped.push(`${f}:${i + 1}`);
      if (f.startsWith("src/") && HELPERS.test(line)) helpers.push(`${f}:${i + 1}`);
    });
}

check("the file list is real (this check can't pass on nothing)", files.length > 1000 ? [] : [`${files.length} files`]);
check("no Hindi text anywhere in the code", script);
check("no Hindi text hidden in escapes", escaped);
check("no translation helper, Hindi field or Hindi locale in the website", helpers);

console.log(`\n${files.length} files, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
