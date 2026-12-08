/**
 * QA — sign-up sources: the link tag is read and cleaned the same way
 * everywhere, the proxy keeps it, and only a new, proven account stores it.
 * Usage: npx tsx scripts/qa/signup-source.ts   (the SQL side: migration-0205.mjs)
 */
import { readFileSync } from "node:fs";
import { normaliseSource, sourceFromSearch, SOURCE_COOKIE } from "../../src/lib/marketing/signup-source";

let fails = 0;
const ok = (c: boolean, m: string, extra = "") => {
  if (c) console.log(`ok   ${m}`);
  else {
    fails++;
    console.log(`FAIL ${m}${extra ? " — " + extra : ""}`);
  }
};
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const q = (s: string) => sourceFromSearch(new URLSearchParams(s));

ok(normaliseSource("Poster-Dec") === "poster-dec", "lower-cased");
ok(normaliseSource("  WhatsApp Group #2 ") === "whatsapp-group-2", "spaces and symbols become one dash");
ok(normaliseSource("<script>alert(1)</script>") === "script-alert-1-script", "markup can't survive");
ok(normaliseSource("---") === null && normaliseSource("") === null && normaliseSource(null) === null, "empty is null");
ok((normaliseSource("a".repeat(80)) ?? "").length === 40, "cut to 40");
ok(/^[a-z0-9][a-z0-9_-]{0,39}$/.test(normaliseSource("x-".repeat(30)) ?? ""), "never ends on a dash after cutting, matches the 0205 check");

ok(q("src=poster-dec") === "poster-dec", "?src=");
ok(q("utm_source=Instagram&utm_campaign=Diwali") === "instagram-diwali", "utm_source + utm_campaign");
ok(q("utm_source=instagram") === "instagram", "utm_source alone");
ok(q("src=poster&utm_source=instagram") === "poster", "src wins over utm");
ok(q("utm_campaign=diwali") === null, "a campaign without a source is not a source");
ok(q("") === null, "no tag, no source");

const proxy = read("src/proxy.ts");
ok(proxy.includes("sourceFromSearch(request.nextUrl.searchParams)"), "the proxy reads the tag");
ok(/request\.cookies\.has\(SOURCE_COOKIE\) \? null/.test(proxy), "first touch wins: an existing tag is not replaced");
ok(/httpOnly: true/.test(proxy.slice(proxy.indexOf("SOURCE_COOKIE, landingSource"))), "the cookie is httpOnly");
ok(SOURCE_COOKIE === "deligro-src", "cookie name");

const verify = read("src/app/api/auth/otp/verify/route.ts");
const store = verify.indexOf("recordSignupSource(");
ok(store > verify.indexOf("customerLoginRefusal("), "stored only after the code is proven and the account allowed");
ok(/if \(result\.isNewUser && result\.userId\)/.test(verify), "only for a new account");

const access = read("src/lib/data-access/signup-source.ts");
ok(/\.is\("signup_source", null\)/.test(access), "write-once in the app as well as the trigger");
ok(read("src/app/admin/sources/page.tsx").includes('await requireRole("admin")'), "the report page is admin only");

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
