// Every QA script that needs no database, no server and no secrets: the set the
// GitHub Actions workflow (.github/workflows/ci.yml) runs on each push.
//
// The scripts NOT here read .env.local, call a running server (BASE_URL) or a real
// Supabase project — test:idor even creates accounts — so they must never run in CI
// against whatever database a secret points at. The SQL ones here use PGlite, an
// in-memory Postgres (scripts/qa/sql/chain-lib.mjs), never a real database.
//
// Usage: node scripts/qa/ci.mjs            (all)
//        node scripts/qa/ci.mjs test:faq   (some)
// A new pure test belongs in this list.
import { spawnSync } from "node:child_process";

const ALL = [
  "test:ranking",
  "test:wallet",
  "test:server-timing",
  "test:router-reuse",
  "test:home-orders",
  "test:customer-layout",
  "test:customer-features-sql",
  "test:location-privacy",
  "test:saved-address",
  "test:vendor-reviews",
  "test:developer-panel",
  "test:search-payload",
  "test:payments",
  "test:payment-rules",
  "test:pay-again",
  "test:push-ask",
  "test:payout-sheet",
  "test:phone-order-dish-rules",
  "test:backup-scripts",
  "test:faq",
  "test:signup-source",
  "test:app-version",
  "test:sw",
  "test:obs",
  "test:platform",
  "test:delivery-radius",
  "test:migration-0202",
  "test:migration-0203",
  "test:migration-0205",
  "test:migration-0207",
  "test:migration-0208",
  "test:migration-0210",
  "test:migration-0211",
  "test:migration-0212",
  "test:migration-0213",
  "test:migration-0214",
  "test:migration-0215",
  "test:update-needs-where",
  "test:finance-large-shops",
  "test:checkout-total",
  "test:privacy-registry",
  "test:privacy-api",
  "test:permission-gate",
  "test:accept-wait",
  "test:phone-links",
  "test:staff-zones-embed",
  "test:admin-fixes",
  "test:theme-color",
  "test:switch",
  "test:layering",
  "test:service-area",
  "test:tracking-origin",
  "test:vendor-readiness",
  "test:vendor-creation",
  "test:vendor-sms",
  "test:drive",
  "test:driver-app",
  "test:rider-availability",
  "test:rider-eligibility",
  "test:rider-migrations",
  "test:migrations",
  "test:manager-permissions",
  "test:manager-gate",
  "test:manager-zone-matrix",
  "test:rider-release-audit",
  "test:eta",
  "test:role-features",
  "test:release-hardening",
  "test:role-manifest",
  "test:native-bridge",
  "test:english-only",
  "test:otp-limits",
  "test:ring",
  "test:redirect",
  "test:settle",
  "test:finance",
  "test:metrics",
  "test:manager-marketing-rules",
  "test:manager-marketing",
  "test:manager-offers",
  "test:manager-edit-tokens",
  "test:manager-customers",
  "test:manager-retention-sql",
  "test:customer-campaigns",
  "test:ops-sql-parity",
  "test:manager-rollups",
  "test:migration-order",
  "test:migration-0176",
  "test:migration-0177",
  "test:migration-0178",
  "test:migration-0179",
  "test:migration-0186",
  "test:migration-0191",
  "test:admin-money-screens",
  "test:weather",
  "test:platform-lock",
  "test:festival",
  "test:manager-english",
  "test:manager-spec-labels",
  "test:order-lines",
  "test:otp-attempts",
  "test:read-all",
  "test:rpc-fallback",
  "test:ops-metrics",
  "test:manager-live",
  "test:manager-contract",
  "test:manager-vp-rules",
  "test:manager-menu-sheet",
  "test:manager-photo-replace",
  "test:manager-products",
  "test:manager-product-actions",
  "test:manager-exceptions",
  "test:manager-finance-rules",
  "test:manager-finance-sql",
  "test:manager-settlements",
  "test:manager-reconciliation",
  "test:manager-report-sql",
  "test:manager-reports",
  "test:manager-ops-notify",
  "test:push-reach",
  "test:manager-alerts",
  "test:limited-body",
  "test:manager-alerts-engine",
  "test:manager-alerts-routes",
  "test:manager-audit-coverage",
  "test:manager-pii"
];

const only = process.argv.slice(2);
const run = only.length ? ALL.filter((t) => only.includes(t)) : ALL;
const failed = [];
const started = Date.now();
for (const t of run) {
  const t0 = Date.now();
  const r = spawnSync("npm", ["run", "-s", t], { stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32", encoding: "utf8" });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (r.status === 0) console.log(`ok   ${t} (${secs}s)`);
  else {
    failed.push(t);
    console.log(`FAIL ${t} (${secs}s)`);
    console.log(String(r.stdout ?? "").split("\n").filter((l) => !l.startsWith("ok ")).slice(-40).join("\n"));
    console.log(String(r.stderr ?? "").slice(-2000));
  }
}
console.log(`\n${run.length - failed.length}/${run.length} passed in ${Math.round((Date.now() - started) / 1000)}s`);
if (failed.length) {
  console.log("failed: " + failed.join(", "));
  process.exit(1);
}
