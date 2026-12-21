/**
 * The shop waits out the customer's cancel window before Accept (owner, 2026-12-21).
 * DB-free check of shopAcceptWaitSeconds(); the database copy is migration-0207.mjs.
 *
 *   npx tsx scripts/qa/accept-wait.ts
 */
import { shopAcceptWaitSeconds } from "../../src/lib/orders/accept-wait";

let failed = 0;
const check = (label: string, actual: unknown, expected: unknown) => {
  const ok = actual === expected;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `  (got ${String(actual)}, want ${String(expected)})`}`);
};
const placed = new Date("2026-12-21T10:00:00Z");
const at = (s: number) => new Date(placed.getTime() + s * 1000);
const w = (s: number, extra: Partial<Parameters<typeof shopAcceptWaitSeconds>[0]> = {}) =>
  shopAcceptWaitSeconds({ createdAt: placed.toISOString(), windowSeconds: 20, customerCanCancel: true, now: at(s), ...extra });

check("just placed → 20 s to wait", w(0), 20);
check("3 s in → 17", w(3), 17);
check("19.2 s in → 1 (rounded up, never opens early)", w(19.2), 1);
check("20 s in → 0, Accept opens", w(20), 0);
check("a minute in → 0", w(60), 0);
check("window set to 45 → 42 at 3 s", w(3, { windowSeconds: 45 }), 42);
check("missing setting means 20, as the database", w(3, { windowSeconds: null }), 17);
check("negative setting means 20, as the database", w(3, { windowSeconds: -1 }), 17);
check("window 0 → no wait", w(0, { windowSeconds: 0 }), 0);
check("customer can't cancel → no wait", w(0, { customerCanCancel: false }), 0);
check("unreadable time → no wait (the server still refuses)", shopAcceptWaitSeconds({ createdAt: "x", windowSeconds: 20, customerCanCancel: true }), 0);

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
