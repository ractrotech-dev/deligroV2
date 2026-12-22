/**
 * QA — the order screen asks for notifications once, politely.
 * Usage: npx tsx scripts/qa/push-ask.ts
 */
import { readFileSync } from "node:fs";

let fails = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "ok  " : "FAIL"} ${m}`);
  if (!c) fails++;
};
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

const optIn = read("src/components/notifications/push-opt-in.tsx");
ok(/if \(ask && \(permission !== "default" \|\| dismissed\)\) return null;/.test(optIn), "asks only a browser never asked, and never after Not now");
ok(/declinePermission\("customer_notifications"\)/.test(optIn) && /permissionDeclined\("customer_notifications"\)/.test(optIn), "Not now is remembered");
ok(!/useEffect\([^)]*askPermission/.test(optIn) && /onClick=\{\(\) => void enable\(\)\}/.test(optIn), "the browser prompt follows a tap, never a page load");

const view = read("src/components/orders/tracking-view.tsx");
ok(/isUuid && !delivered && !cancelled \? \(\s*<PushOptIn ask \/>/.test(view), "shown on the order screen while the order is on its way");
ok(read("src/app/(customer)/profile/notifications/page.tsx").includes("<PushOptIn />"), "Profile → Notifications keeps the full control");

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
