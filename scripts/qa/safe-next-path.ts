/**
 * Open-redirect guard: `?next=` must stay on this origin. WHATWG URL parsing
 * drops tabs/newlines and reads a backslash as a slash, so those slip past a
 * plain startsWith("/") check.
 */
import { customerLanding, safeNextPath } from "../../src/lib/auth/portals";
import { readFileSync } from "node:fs";
const BS = String.fromCodePoint(92);
const bad: (string | null)[] = [
  "//evil.com",
  "/\t/evil.com",
  "/\n/evil.com",
  "/\r/evil.com",
  "/" + BS + "evil.com",
  "/" + BS + BS + "evil.com",
  "https://evil.com",
  "evil.com",
  "",
  null,
];
const good = ["/", "/orders", "/orders/abc?x=1#y", "/restaurant/some-slug", "/admin/vendors/3"];
let fail = 0;
for (const b of bad) {
  const r = safeNextPath(b, "/FALLBACK");
  if (r !== "/FALLBACK") { fail++; console.log("FAIL bad passed:", JSON.stringify(b), "->", r); }
}
for (const g of good) {
  const r = safeNextPath(g, "/FALLBACK");
  if (r !== g) { fail++; console.log("FAIL good rejected:", g, "->", r); }
}
// The login wall's `browse` destination (proxy → /login → guest or sign-in):
// a customer page survives, an operator portal or another origin does not.
const browseCases: [string | null, string][] = [
  ["/restaurant/sharma-dhaba?src=poster", "/restaurant/sharma-dhaba?src=poster"],
  ["/search?q=thali", "/search?q=thali"],
  ["/admin/settings", "/"],
  ["//evil.com", "/"],
  [null, "/"],
];
for (const [inp, want] of browseCases) {
  const r = customerLanding(inp);
  if (r !== want) { fail++; console.log("FAIL browse:", JSON.stringify(inp), "->", r, "want", want); }
}
const src = (p: string) => readFileSync(p, "utf8");
if (!/searchParams\.set\("browse", dest\)/.test(src("src/proxy.ts"))) { fail++; console.log("FAIL proxy no longer carries `browse`"); }
if (!/customerLanding\(typeof raw === "string"/.test(src("src/lib/auth/guest-actions.ts"))) { fail++; console.log("FAIL guest action does not sanitise its destination"); }
console.log(fail ? "FAILED " + fail : "PASS all " + (bad.length + good.length + browseCases.length + 2));
process.exit(fail ? 1 : 0);
