/**
 * QA — festival themes (0210): every ready festival is readable and complete, the
 * rules refuse what they should, the right one shows on the right days, any
 * failure means the normal look, only a developer can change one, and the
 * colours reach the customer shell and nothing else. Runs the real rules, server
 * reader, route and actions with a fake session and database. Offline.
 * Usage: npm run test:festival
 */
import Module from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CUSTOM_START, FESTIVALS, FESTIVAL_APPS, FESTIVAL_INTENSITIES, FESTIVAL_MOTIFS, FESTIVAL_MOTIONS, PALETTE_KEYS,
  catalogFestival, suggestedDays, type FestivalPalette,
} from "../../src/lib/festival/catalog";
import { APP_GROUND, festivalCss, paletteVars, particleColours } from "../../src/lib/festival/look";
import { MAX_PARTICLES, particleCount } from "../../src/lib/festival/particles";
import {
  MIN_CONTRAST, SURFACE, contrastPairs, contrastRatio, dayEndIso, dayStartIso, festivalStatus, formatRatio, istDay,
  pickActive, toPublicFestival, validateFestival, type FestivalRow, type ThemeName,
} from "../../src/lib/festival/rules";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail: unknown = "") {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok || detail === "" ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}
const root = join(__dirname, "..", "..");
const read = (f: string) => readFileSync(join(root, f), "utf8").replace(/\r\n/g, "\n");
const THEMES: ThemeName[] = ["light", "dark"];

/** A point along the banner's gradient. */
function mix(a: string, b: string, t: number): string {
  const part = (i: number) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t);
  return `#${[1, 3, 5].map((i) => part(i).toString(16).padStart(2, "0")).join("")}`;
}

console.log("\n── the ready festivals ──");
check(`there are at least 14 (${FESTIVALS.length}), each with its own key`, FESTIVALS.length >= 14 && new Set(FESTIVALS.map((f) => f.key)).size === FESTIVALS.length);
for (const f of [...FESTIVALS, { ...CUSTOM_START, key: "custom" }]) {
  for (const theme of THEMES) {
    const p = f[theme];
    const poor = contrastPairs(p, theme).filter((x) => !x.ok).map((x) => `${x.label} ${formatRatio(x.ratio)}`);
    // Beyond the rule: accent text also sits on the page itself and on sunken rows, and the greeting on the whole gradient.
    for (const ground of ["--bg", "--surface-2"] as const) if (contrastRatio(p.accentInk, APP_GROUND[theme][ground]) < MIN_CONTRAST) poor.push(`accent text on ${ground}`);
    for (const t of [0.25, 0.5, 0.75]) if (contrastRatio(p.onBanner, mix(p.bannerFrom, p.bannerTo, t)) < MIN_CONTRAST) poor.push(`greeting at ${t}`);
    check(`${f.key} is readable in ${theme}`, poor.length === 0, poor.join(", "));
  }
}
const now = new Date("2026-12-23T06:00:00Z");
for (const f of FESTIVALS) {
  const days = suggestedDays(f, istDay(now)) ?? { firstDay: "2027-03-01", lastDay: "2027-03-03" };
  const r = validateFestival({ key: f.key, name: f.name, ...f.greeting, ...days, apps: ["customer"], motion: f.motion, motif: f.motif, intensity: f.intensity, light: f.light, dark: f.dark }, now);
  if (!r.ok) check(`${f.key} can be saved as it is`, false, r.errors.join(" "));
}
check("every one can be saved as it is, on its suggested days", failed === 0);
const words = FESTIVALS.map((f) => `${f.name} ${f.greeting.title} ${f.greeting.subtitle}`).join(" ");
check("no emoji in any of them", !/\p{Extended_Pictographic}/u.test(words));

console.log("\n── suggested days ──");
const days = (key: string, today: string) => {
  const d = suggestedDays(catalogFestival(key)!, today);
  return d && `${d.firstDay}..${d.lastDay}`;
};
check("Christmas, two days before", days("christmas", "2026-12-23") === "2026-12-24..2026-12-26", days("christmas", "2026-12-23"));
check("Christmas on its last day is still this one", days("christmas", "2026-12-26") === "2026-12-24..2026-12-26");
check("the day after, it is next year's", days("christmas", "2026-12-27") === "2027-12-24..2027-12-26");
check("New Year crosses into January", days("new-year", "2026-12-23") === "2026-12-31..2027-01-02");
check("and on 1 January is the one already running", days("new-year", "2027-01-01") === "2026-12-31..2027-01-02", days("new-year", "2027-01-01"));
check("fixed dates: Sankranti, Republic Day, Independence Day", days("makar-sankranti", "2026-12-23") === "2027-01-13..2027-01-15" && days("republic-day", "2026-12-23") === "2027-01-25..2027-01-26" && days("independence-day", "2026-12-23") === "2027-08-14..2027-08-15");
check("dates that move are never guessed", ["holi", "eid", "hareli", "raksha-bandhan", "janmashtami", "ganesh-chaturthi", "navratri-dussehra", "diwali"].every((k) => days(k, "2026-12-23") === null));

console.log("\n── the rules ──");
const ny = catalogFestival("new-year")!;
const good = { key: "new-year", name: "New Year", title: "Happy New Year", subtitle: "Good food", firstDay: "2026-12-31", lastDay: "2027-01-02", apps: ["customer"], motion: "sparkle", motif: "star", intensity: "full", light: ny.light, dark: ny.dark };
const errorsOf = (over: object) => {
  const r = validateFestival({ ...good, ...over }, now);
  return r.ok ? [] : r.errors;
};
check("a good entry passes", errorsOf({}).length === 0, errorsOf({}));
check("a blank subtitle is fine", errorsOf({ subtitle: "" }).length === 0);
const refused: [string, object, RegExp][] = [
  ["an empty title", { title: "  " }, /title is empty/i],
  ["a title over 40", { title: "x".repeat(41) }, /longer than 40/],
  ["a subtitle over 80", { subtitle: "x".repeat(81) }, /longer than 80/],
  ["text that is not in English letters", { title: "\u0420\u043e\u0436\u0434\u0435\u0441\u0442\u0432\u043e" }, /English letters/],
  ["an emoji", { title: "Happy New Year \u{1F389}" }, /English letters/],
  ["an unknown festival", { key: "nope" }, /Pick a festival/],
  ["an unknown animation", { motion: "fireworks" }, /animation/],
  ["an unknown pattern", { motif: "deity" }, /pattern/],
  ["an unknown amount", { intensity: "max" }, /Calm or Full/],
  ["no apps", { apps: [] }, /at least one app/],
  ["an unknown app", { apps: ["customer", "admin"] }, /not known/],
  ["a day that does not exist", { firstDay: "2027-02-30", lastDay: "2027-03-02" }, /first day/],
  ["the last day before the first", { firstDay: "2027-01-02", lastDay: "2027-01-01" }, /before the first/],
  ["61 days", { firstDay: "2027-01-01", lastDay: "2027-03-02" }, /60 days at most. This is 61/],
  ["one that is already over", { firstDay: "2026-12-01", lastDay: "2026-12-22" }, /already passed/],
  ["a colour that is not #rrggbb", { light: { ...ny.light, accent: "red" } }, /light colour must look like/],
  ["a colour carrying CSS", { light: { ...ny.light, accent: "#fff;}</style>" } }, /light colour must look like/],
  ["a missing colour", { dark: { ...ny.dark, onBanner: undefined } }, /dark colour must look like/],
  ["button text nobody can read", { light: { ...ny.light, onAccent: "#5a4fc5" } }, /Hard to read in light: button text/],
  ["a dark theme nobody can read", { dark: { ...ny.dark, accentInk: "#28224f" } }, /Hard to read in dark: accent text/],
  ["one bad end of the greeting", { light: { ...ny.light, bannerTo: "#ffffff" } }, /banner end/],
];
for (const [name, over, re] of refused) check(`refused: ${name}`, errorsOf(over).some((e) => re.test(e)), errorsOf(over));
check("60 days is allowed", errorsOf({ firstDay: "2027-01-01", lastDay: "2027-03-01" }).length === 0, errorsOf({ firstDay: "2027-01-01", lastDay: "2027-03-01" }));
check("nothing at all is refused, not a crash", !validateFestival(null, now).ok && !validateFestival("x", now).ok);
check("contrast matches the WCAG figures", contrastRatio("#000000", "#ffffff") === 21 && Math.abs(contrastRatio("#767676", "#ffffff") - 4.54) < 0.01);
check("4.49 is never shown as 4.5", formatRatio(4.49) === "4.4");

console.log("\n── days are India's days ──");
check("it starts at 00:00 IST", dayStartIso("2026-12-31") === "2026-12-30T18:30:00.000Z", dayStartIso("2026-12-31"));
check("and ends at 23:59:59 IST", dayEndIso("2027-01-02") === "2027-01-02T18:29:59.000Z", dayEndIso("2027-01-02"));
check("the day changes at midnight in India", istDay(new Date("2026-12-31T18:29:59Z")) === "2026-12-31" && istDay(new Date("2026-12-31T18:30:00Z")) === "2027-01-01");

console.log("\n── which one shows ──");
const row = (over: Partial<FestivalRow> = {}): FestivalRow => ({
  id: "a", key: "new-year", name: "New Year", title: "Happy New Year", subtitle: "Good food", motion: "sparkle", motif: "star", intensity: "full",
  light: ny.light, dark: ny.dark, apps: ["customer"], starts_at: "2026-12-30T18:30:00Z", ends_at: "2027-01-02T18:29:59Z", stopped_at: null, created_at: "2026-12-01T00:00:00Z", ...over,
});
const at = (iso: string) => new Date(iso);
check("scheduled, live, ended, to the second", festivalStatus(row(), at("2026-12-30T18:29:59.999Z")) === "scheduled" && festivalStatus(row(), at("2026-12-30T18:30:00Z")) === "live" && festivalStatus(row(), at("2027-01-02T18:29:59.900Z")) === "live" && festivalStatus(row(), at("2027-01-02T18:30:00Z")) === "ended");
check("stopped beats its dates", festivalStatus(row({ stopped_at: "2026-12-31T00:00:00Z" }), at("2026-12-31T06:00:00Z")) === "stopped");
const mid = at("2026-12-31T06:00:00Z");
const winter = row({ id: "w", key: "winter", starts_at: "2026-12-10T18:30:00Z", ends_at: "2027-01-31T18:29:59Z", apps: ["customer", "rider"] });
check("the one that started last wins, in either order", pickActive([winter, row()], "customer", mid)?.id === "a" && pickActive([row(), winter], "customer", mid)?.id === "a");
check("when it ends, the longer one is back", pickActive([winter, row()], "customer", at("2027-01-05T00:00:00Z"))?.id === "w");
check("an app sees only its own", pickActive([winter, row()], "rider", mid)?.id === "w" && pickActive([winter, row()], "partner", mid) === null);
check("a stopped one is skipped", pickActive([winter, row({ stopped_at: "2026-12-31T00:00:00Z" })], "customer", mid)?.id === "w");
check("same first day: the one added last", pickActive([row({ id: "new", created_at: "2026-12-02T00:00:00Z" }), row()], "customer", mid)?.id === "new");

console.log("\n── the public JSON ──");
const pub = toPublicFestival(row())!;
check("exactly the design's fields", Object.keys(pub).sort().join() === "dark,endsAt,greeting,id,intensity,key,light,motif,motion,name,startsAt" && Object.keys(pub.light).join() === PALETTE_KEYS.join() && Object.keys(pub.greeting).join() === "title,subtitle", pub);
check("an unknown animation or pattern becomes none", toPublicFestival(row({ motion: "fireworks", motif: "deity" }))?.motion === "none" && toPublicFestival(row({ motif: "deity" }))?.motif === "none");
check("bad colours mean no festival", toPublicFestival(row({ light: { ...ny.light, accent: "#fff;}" } })) === null && toPublicFestival(row({ dark: null })) === null);

console.log("\n── the look ──");
const css = read("src/app/globals.css");
const cssVar = (block: string, name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`).exec(block)?.[1];
const lightCss = css.slice(css.indexOf(":root {"), css.indexOf('[data-theme="dark"] {'));
const darkCss = css.slice(css.indexOf('[data-theme="dark"] {'), css.indexOf("@theme inline"));
for (const [theme, block] of [["light", lightCss], ["dark", darkCss]] as const) {
  const off = Object.entries(APP_GROUND[theme]).filter(([k, v]) => cssVar(block, k) !== v).map(([k]) => k);
  check(`the preview's ${theme} ground is globals.css's`, off.length === 0, off.join(", "));
  check(`contrast is measured on the real ${theme} card`, cssVar(block, "--surface") === SURFACE[theme]);
}
const allowed = ["--accent", "--accent-soft", "--accent-ink", "--on-accent", "--glow-accent", "--fest-from", "--fest-to", "--fest-ink"];
check("only the accent family and the greeting change", Object.keys(paletteVars(ny.light)).join() === allowed.join());
const sheet = festivalCss(pub);
check("it is scoped to the customer shell, light and dark", sheet.split("}").filter(Boolean).length === 2 && sheet.startsWith(".app-shell.customer-app{") && sheet.includes('[data-theme="dark"] .app-shell.customer-app{') && !sheet.includes(":root"));
check("at most 30 pieces, fewer when calm, none for none", FESTIVAL_MOTIONS.every((m) => particleCount(m, "full") <= MAX_PARTICLES && particleCount(m, "calm") <= particleCount(m, "full")) && particleCount("none", "full") === 0 && MAX_PARTICLES <= 30);
check("every animation has colours in both themes", FESTIVAL_MOTIONS.every((m) => THEMES.every((t) => particleColours(m, ny[t], t).every((c) => /^#[0-9a-f]{6}$/.test(c)))));

console.log("\n── lists held equal to the database ──");
const sql = read("supabase/migrations/0210_festival_themes.sql");
const quoted = (list: readonly string[]) => list.map((x) => `'${x}'`).join(", ");
for (const [name, list] of [["animations", FESTIVAL_MOTIONS], ["patterns", FESTIVAL_MOTIFS], ["amounts", FESTIVAL_INTENSITIES], ["apps", FESTIVAL_APPS], ["colours", PALETTE_KEYS]] as const) {
  check(`the ${name} are the same in 0210`, sql.includes(quoted(list)));
}

console.log("\n── where it is wired ──");
const layout = read("src/app/(customer)/layout.tsx");
check("the layout starts the read before it waits for the settings", layout.indexOf('getActiveFestival("customer")') > 0 && layout.indexOf('getActiveFestival("customer")') < layout.indexOf("await getSettings()"));
check("the colours are in the page ahead of the shell", layout.indexOf("<FestivalLook") > 0 && layout.indexOf("<FestivalLook") < layout.indexOf('<div className="device">'));
const canvas = read("src/components/festival/festival-canvas.tsx");
check("the animation takes no taps and is hidden from screen readers", canvas.includes("pointer-events-none") && canvas.includes('aria-hidden="true"'));
check("it is off for reduced motion and stops in a hidden tab", canvas.includes("prefers-reduced-motion: reduce") && canvas.includes("document.hidden") && canvas.includes("visibilitychange"));
check("it is only on Home", !layout.includes("HomeArrivalAnimation") && read("src/components/home/home-view.tsx").includes("<HomeArrivalAnimation"));
const cfg = read("next.config.ts");
check("the no-store rule for /api leaves it out, and it has its own", cfg.includes('"/api/:path((?!app-version|festival$).*)"') && /source: "\/api\/festival",\s*headers: \[\{ key: "Cache-Control", value: "public, max-age=60" \}\]/.test(cfg));

/* ---------- the server, with a fake database and session ---------- */
type Answer = { data: unknown; error: { code?: string; message: string } | null };
const w = {
  answer: { data: [], error: null } as Answer,
  explode: false,
  slow: 0,
  reads: 0,
  configured: true,
  role: "developer" as string | null,
  limited: false,
  rpc: [] as { fn: string; args: Record<string, unknown> }[],
  rpcError: null as { code?: string; message: string } | null,
  trail: [] as string[],
};
const stubs: Record<string, unknown> = {
  "server-only": {},
  "next/cache": { revalidatePath: () => {} },
  "@/lib/obs/emit": { recordDomain: () => {} },
  "@/lib/supabase/config": { get isSupabaseConfigured() { return w.configured; } },
  "@/lib/auth": {
    requireRole: async (role: string) => {
      w.trail.push("role");
      if (w.role !== role) throw new Error("NEXT_REDIRECT");
      return { id: "dev" };
    },
  },
  "@/lib/rate-limit": { rateLimit: async () => (w.trail.push("limit"), { ok: !w.limited }) },
  "@/lib/supabase/admin": {
    createAdminClient: () => {
      if (w.explode) throw new Error("no key");
      return {
        from: () => {
          w.reads++;
          const q: Record<string, unknown> = {};
          for (const m of ["select", "is", "gt", "order", "limit"]) q[m] = () => q;
          q.then = (yes: (v: Answer) => unknown, no: (e: unknown) => unknown) => new Promise<Answer>((r) => setTimeout(() => r(w.answer), w.slow)).then(yes, no);
          return q;
        },
        rpc: async (fn: string, args: Record<string, unknown>) => (w.trail.push("write"), w.rpc.push({ fn, args }), { error: w.rpcError }),
      };
    },
  },
};
const loader = Module as unknown as { _load: (r: string, p: unknown, m: boolean) => unknown };
const realLoad = loader._load;
loader._load = function (r, p, m) {
  return r in stubs ? stubs[r] : realLoad.call(this, r, p, m);
};

async function main() {
  const server = await import("../../src/lib/festival/festival.server");
  const { GET } = await import("../../src/app/api/festival/route");
  const actions = await import("../../src/app/developer/festivals/actions");
  const env = process.env as Record<string, string | undefined>;
  const day = 86_400_000;
  const live = row({ starts_at: new Date(Date.now() - day).toISOString(), ends_at: new Date(Date.now() + day).toISOString() });
  const id = "11111111-1111-4111-8111-111111111111";
  /** A save that succeeds clears the server's memory. */
  const forget = () => server.stopFestival("dev", id);
  const get = async (query: string) => {
    const res = await GET(new Request(`http://x/api/festival${query}`));
    return { status: res.status, body: (await res.json()) as { festival?: { key: string; name: string } | null } };
  };

  console.log("\n── reading ──");
  delete env.FESTIVAL_PREVIEW;
  w.answer = { data: [live], error: null };
  let r = await get("?app=customer");
  check("a running festival is served", r.status === 200 && r.body.festival?.key === "new-year", r);
  await get("?app=rider");
  await get("?app=customer");
  check("three requests, one database read", w.reads === 1, w.reads);
  check("another app gets null", (await get("?app=manager")).body.festival === null);
  for (const bad of ["", "?app=", "?app=admin", "?app=Customer"]) check(`400 for "${bad}"`, (await get(bad)).status === 400);

  const failures: [string, () => void][] = [
    ["the table is missing", () => { w.answer = { data: null, error: { code: "PGRST205", message: "no table" } }; }],
    ["the database refuses", () => { w.answer = { data: null, error: { code: "42501", message: "denied" } }; }],
    ["the client cannot be made", () => { w.explode = true; }],
    ["the row is broken", () => { w.answer = { data: [{ ...live, light: "x" }], error: null }; }],
    ["the row is nonsense", () => { w.answer = { data: [null], error: null }; }],
  ];
  for (const [name, set] of failures) {
    await forget();
    set();
    const f = await get("?app=customer").catch((e: Error) => e);
    check(`normal look when ${name}`, !(f instanceof Error) && f.status === 200 && f.body.festival === null, f instanceof Error ? f.message : f);
    w.explode = false;
  }
  await forget();
  w.answer = { data: [live], error: null };
  w.slow = 1_600;
  const t0 = Date.now();
  r = await get("?app=customer");
  const waited = Date.now() - t0;
  check(`a slow database holds the page for about a second, not more (${waited} ms)`, r.body.festival === null && waited < 1_400, r);
  await new Promise((done) => setTimeout(done, 900));
  w.slow = 0;
  const readsBefore = w.reads;
  check("and its answer is used once it arrives", (await get("?app=customer")).body.festival?.key === "new-year" && w.reads === readsBefore);
  await forget();
  w.answer = { data: [], error: null };
  check("a change shows at once on the server that made it", (await get("?app=customer")).body.festival === null);

  console.log("\n── preview ──");
  env.FESTIVAL_PREVIEW = "diwali";
  env.NODE_ENV = "development";
  check("FESTIVAL_PREVIEW works in development", (await get("?app=partner")).body.festival?.key === "diwali");
  env.NODE_ENV = "production";
  check("and is ignored in production", (await get("?app=partner")).body.festival === null);
  env.NODE_ENV = "development";
  env.FESTIVAL_PREVIEW = "nope";
  check("an unknown key is ignored", (await get("?app=partner")).body.festival === null);
  delete env.FESTIVAL_PREVIEW;

  console.log("\n── changing ──");
  const today = istDay(new Date());
  const entry = { ...good, firstDay: today, lastDay: today };
  const all: [string, () => Promise<{ ok: boolean; errors?: string[] }>][] = [
    ["save", () => actions.saveFestivalAction(null, entry)],
    ["stop", () => actions.stopFestivalAction(id)],
    ["delete", () => actions.deleteFestivalAction(id)],
  ];
  for (const [name, run] of all) {
    for (const role of ["admin", "manager", "customer", null]) {
      w.role = role;
      w.rpc.length = 0;
      const refusedRun = await run().then(() => false, () => true);
      check(`${role ?? "a guest"} cannot ${name}`, refusedRun && w.rpc.length === 0);
    }
    w.role = "developer";
    w.trail.length = 0;
    check(`a developer can ${name}: role, then limit, then the write`, (await run()).ok && w.trail.join() === "role,limit,write", w.trail);
    w.limited = true;
    w.rpc.length = 0;
    check(`too many changes: no ${name}`, !(await run()).ok && w.rpc.length === 0);
    w.limited = false;
  }
  w.rpc.length = 0;
  await actions.saveFestivalAction(id, { ...entry, actor: "someone", stopped_at: "x" });
  const sent = w.rpc[0];
  check("the actor is the session's, the id the entry's, and the dates India's", sent?.fn === "save_festival_theme" && sent.args.p_actor === "dev" && sent.args.p_id === id && (sent.args.p_entry as FestivalRow).starts_at === dayStartIso(today) && (sent.args.p_entry as FestivalRow).ends_at === dayEndIso(today), sent);
  check("only the known fields are sent on", Object.keys(sent?.args.p_entry as object).sort().join() === "apps,dark,ends_at,intensity,key,light,motif,motion,name,starts_at,subtitle,title", Object.keys(sent?.args.p_entry as object));
  w.rpc.length = 0;
  const poor: FestivalPalette = { ...ny.light, onAccent: ny.light.accent };
  const unreadable = await actions.saveFestivalAction(null, { ...entry, light: poor });
  check("the server refuses unreadable colours itself", !unreadable.ok && w.rpc.length === 0);
  check("an id that is not one is refused", !(await actions.stopFestivalAction("1 or 1=1")).ok && !(await actions.saveFestivalAction(undefined, entry)).ok && w.rpc.length === 0);
  w.rpcError = { code: "PGRST202", message: "Could not find the function public.save_festival_theme" };
  const missing = await actions.saveFestivalAction(null, entry);
  check("before 0210 it says the migration is missing", !missing.ok && missing.errors[0].includes("0210"), missing);

  w.answer = { data: null, error: { code: "PGRST205", message: "no table" } };
  check("the panel is told the migration is missing", (await server.listFestivals()).state === "not-applied");
  w.answer = { data: null, error: { code: "57014", message: "timeout" } };
  check("and an outage is not called a missing migration", (await server.listFestivals()).state === "unavailable");

  const page = read("src/app/developer/festivals/page.tsx");
  check("the page checks the role before it reads", page.indexOf('await requireRole("developer")') > 0 && page.indexOf('await requireRole("developer")') < page.indexOf("await listFestivals()"));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();
