/**
 * QA — nobody meets a system permission prompt that Deligro hasn't explained first.
 * Runs the real gate with a fake browser. Offline. Usage: npm run test:permission-gate
 */
import { permissionStep } from "../../src/lib/privacy/permission-step";

let fails = 0;
const ok = (c: boolean, m: string, extra: unknown = "") => {
  console.log(`${c ? "ok  " : "FAIL"} ${m}${c ? "" : ` ${String(extra)}`}`);
  if (!c) fails++;
};

const never = { accepted: null, declined: null };
ok(permissionStep("prompt", never, 1, true) === "explain", "first tap: explained before the system asks");
ok(permissionStep("unknown", never, 1, true) === "explain", "a browser that won't say is treated as never asked");
ok(permissionStep("prompt", { accepted: 1, declined: null }, 1, true) === "system", "agreed to before: only the system prompt");
ok(permissionStep("prompt", { accepted: 1, declined: null }, 2, true) === "explain", "the wording changed: explained again");
ok(permissionStep("prompt", { accepted: null, declined: 1 }, 1, true) === "explain", "Not now, then a tap: explained again");
ok(permissionStep("prompt", { accepted: null, declined: 1 }, 1, false) === "leave", "Not now, no tap: left alone");
ok(permissionStep("denied", never, 1, true) === "blocked", "blocked in the system: told how to undo it");
ok(permissionStep("denied", never, 1, false) === "leave", "blocked, no tap: left alone");
ok(permissionStep("granted", never, 2, false) === "ready", "already allowed: no questions");

// ---- the gate itself ----
const mem = new Map<string, string>();
const g = globalThis as unknown as Record<string, unknown>;
g.window = globalThis;
g.isSecureContext = true;
g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
const sent: { permission: string; event: string; version: number }[] = [];
g.fetch = async (_url: string, init: { body: string }) => {
  sent.push(JSON.parse(init.body));
  return new Response("{}");
};
let system = "prompt";
let prompts = 0;
let answerNext = "granted";
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    permissions: { query: async () => ({ state: system }) },
    geolocation: {
      getCurrentPosition: (yes: (p: unknown) => void, no: (e: unknown) => void) => {
        prompts++;
        system = answerNext;
        if (answerNext === "granted") yes({ coords: { latitude: 21.7, longitude: 81.5 } });
        else no({ code: 1, PERMISSION_DENIED: 1 });
      },
    },
  },
});

async function main() {
  const { askPermission, suggestPermission, usePermissionSheet } = await import("../../src/lib/privacy/permission-service");
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const sheet = () => usePermissionSheet.getState().request;

  let asked = askPermission("customer_location");
  await tick();
  ok(sheet()?.mode === "explain" && prompts === 0, "the explanation is up and the system has not been asked");
  const twin = askPermission("customer_location");
  sheet()!.answer(false);
  ok((await asked) === "not_now" && (await twin) === "not_now", "Not now ends it, for both taps");
  ok(prompts === 0, "...and the system prompt never came");
  ok((await suggestPermission("customer_location")) === "not_now" && sheet() === null, "a screen can't bring it back by itself");

  asked = askPermission("customer_location");
  await tick();
  sheet()!.answer(true);
  ok((await asked) === "granted" && prompts === 1, "Enable leads to one system prompt");
  ok((await askPermission("customer_location")) === "granted" && sheet() === null && prompts === 1, "next time nothing is asked");

  system = "denied"; // switched off in the settings while the app was in the background
  asked = askPermission("customer_location");
  await tick();
  ok(sheet()?.mode === "blocked" && prompts === 1, "switched off later: the state is read afresh, and how to undo it is shown");
  sheet()!.answer(false);
  ok((await asked) === "blocked", "...and the feature is told");

  system = "prompt";
  answerNext = "denied";
  asked = askPermission("rider_location_foreground");
  await tick();
  ok(sheet()?.id === "rider_location_foreground", "another permission is explained on its own");
  sheet()!.answer(true);
  ok((await asked) === "denied", "a refusal in the system prompt is reported as one");

  ok(sent.map((s) => s.event).join() === "explained,not_now,explained,granted,blocked,explained,denied", "every answer is recorded, in order", sent.map((s) => s.event));
  ok(sent.every((s) => Object.keys(s).sort().join() === "event,permission,platform,version"), "nothing but the answer is sent: no position");

  console.log(fails ? `\n${fails} failed` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
void main();
