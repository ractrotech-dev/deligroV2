/**
 * QA — no permission without an explanation.
 *
 * Every registry entry is complete, every permission in an Android manifest and every place
 * that calls the system prompt is accounted for, and the copy inside the apps is current.
 * Pure file reads. Usage: npm run test:privacy-registry
 */
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { CONSENTS } from "../../src/lib/privacy/consent";
import { NOT_REQUESTED, PERMISSIONS, disclosureProblems, permissionsFor } from "../../src/lib/privacy/permissions";
import { RECIPIENTS } from "../../src/lib/privacy/recipients";
import { ORDER_SHARING, PRIVACY_PROMISE, dataSharingFor } from "../../src/lib/privacy/sharing";
import { PRIVACY_ROLES, type PermissionDefinition } from "../../src/lib/privacy/types";

let fails = 0;
const ok = (c: boolean, m: string, extra: unknown = "") => {
  console.log(`${c ? "ok  " : "FAIL"} ${m}${c ? "" : ` -> ${String(extra)}`}`);
  if (!c) fails++;
};
const files = (dir: string, want: RegExp): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return /^(node_modules|build|\.dart_tool|third_party|test)$/.test(f) ? [] : files(p, want);
    return want.test(f) ? [p.replace(/\\/g, "/")] : [];
  });

// ---- the registry itself ----
const all = PERMISSIONS as readonly PermissionDefinition[];
const problems = all.flatMap(disclosureProblems);
ok(problems.length === 0, `all ${all.length} permissions are fully explained`, problems.join(" | "));
ok(new Set(all.map((p) => p.id)).size === all.length, "every id is used once");
const unknown = all.flatMap((p) => p.disclosure.recipients.filter((r) => !(r in RECIPIENTS)).map((r) => `${p.id}: ${r}`));
ok(unknown.length === 0, "every named receiver is a real one", unknown.join(" | "));
for (const role of PRIVACY_ROLES) ok(permissionsFor(role).length > 0 && dataSharingFor(role).companies.length > 0, `${role}: has permissions and receivers to show`);
const leak = PRIVACY_ROLES.filter((r) => r !== "admin").flatMap((r) => permissionsFor(r).filter((p) => p.role !== r));
ok(leak.length === 0, "no role is shown another role's permission");
ok(CONSENTS.every((c) => c.title && c.summary && c.detail && c.whenOff && c.version >= 1), "every optional choice says what it is and what off means");
ok(/restaurant/i.test(ORDER_SHARING) && /delivery partner|rider/i.test(ORDER_SHARING), "the order sentence names the shop and the rider");
ok(PRIVACY_PROMISE.startsWith("Deligro respects your information."), "the promise is worded as agreed");

// ---- Android manifests ----
const ROLE_OF = { customer: "customer", rider: "rider", vendor: "vendor", manager: "manager" } as const;
/** Granted at install without asking the person. Each needs a reason to be here. */
const NO_PROMPT = new Set([
  "android.permission.INTERNET",
  "android.permission.ACCESS_NETWORK_STATE",
  "android.permission.WAKE_LOCK", // ringing and the location service with the screen off
  "android.permission.VIBRATE", // the order ring
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_LOCATION", // rider, while online
  "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK", // the order ring
]);
const refused = new Set(NOT_REQUESTED.flatMap((n) => n.android));
for (const [app, role] of Object.entries(ROLE_OF)) {
  const xml = readFileSync(`apps/${app}/android/app/src/main/AndroidManifest.xml`, "utf8").replace(/<!--[\s\S]*?-->/g, "");
  const asked = [...xml.matchAll(/<uses-permission[^>]*>/g)].map((m) => m[0]).filter((t) => !/tools:node="remove"/.test(t)).map((t) => /android:name="([^"]+)"/.exec(t)![1]);
  const explained = new Set(permissionsFor(role).flatMap((p) => p.android));
  const bad = asked.filter((a) => refused.has(a));
  const silent = asked.filter((a) => !NO_PROMPT.has(a) && !explained.has(a) && !refused.has(a));
  ok(asked.length > 0 && bad.length === 0, `${app} app: asks for nothing on the refused list`, bad.join(", "));
  ok(silent.length === 0, `${app} app: every permission in its manifest is explained`, silent.join(", "));
}

// ---- only the gate reaches the system prompt ----
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const webCalls = files("src", /\.tsx?$/).filter((f) =>
  f !== "src/lib/privacy/device.ts" &&
  /navigator\.geolocation|geolocation\.(getCurrentPosition|watchPosition)|Notification\.requestPermission|\.requestPermission\(|\.optIn\(|getUserMedia/.test(strip(readFileSync(f, "utf8"))));
// optIn() subscribes a browser that already said yes; the line below checks that every caller asked first.
const SUBSCRIBE = "src/components/notifications/onesignal-init.tsx";
ok(webCalls.every((f) => f === SUBSCRIBE), "website: only lib/privacy/device.ts opens a system prompt", webCalls.join(", "));
const early = files("src", /\.tsx?$/).filter((f) => f !== SUBSCRIBE).flatMap((f) => {
  const lines = strip(readFileSync(f, "utf8")).split("\n").filter((l) => /subscribeToPush\(\)/.test(l));
  return lines.some((l) => !/=== "granted"/.test(l)) ? [f] : [];
});
ok(early.length === 0, "website: push is subscribed only after a yes", early.join(", "));

const generated = spawnSync("npx", ["tsx", "scripts/privacy/generate-dart.ts", "--check"], { encoding: "utf8", shell: true });
ok(generated.status === 0, "the copy inside the phone apps is current (npm run privacy:generate)", (generated.stdout + generated.stderr).slice(0, 300));

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
