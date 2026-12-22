/**
 * QA — who may see or change what in the privacy endpoints, and where a rider's position,
 * a customer's address and a shop's password may go. Runs the real routes and rules with a
 * fake session and store. Offline. Usage: npm run test:privacy-api
 */
import Module from "node:module";
import { readFileSync } from "node:fs";
import { offerArea, roughPoint } from "../../src/lib/privacy/offer-area";
import { riderPositionShared } from "../../src/lib/tracking/rider-position";

let fails = 0;
const ok = (c: boolean, m: string, extra: unknown = "") => {
  console.log(`${c ? "ok  " : "FAIL"} ${m}${c ? "" : ` -> ${typeof extra === "string" ? extra : JSON.stringify(extra)}`}`);
  if (!c) fails++;
};

const ME = "00000000-0000-0000-0000-0000000000aa";
const OTHER = "00000000-0000-0000-0000-0000000000bb";
const w = {
  profile: null as { id: string; role: string; accountStatus?: string } | null,
  limited: false,
  rpcError: null as string | null,
  consents: [] as { purpose: string; granted: boolean; disclosure_version: number }[],
  rpc: [] as { fn: string; args: Record<string, unknown> }[],
  owners: [] as unknown[],
  clicks: [] as unknown[],
};
const query = (table: string) => {
  const rows = table === "privacy_consents" ? w.consents : [];
  const q: Record<string, unknown> = {};
  for (const m of ["select", "order", "limit", "overrideTypes"]) q[m] = () => q;
  q.eq = (_c: string, v: unknown) => (w.owners.push(v), q);
  q.range = async () => ({ data: rows, error: null });
  q.maybeSingle = () => ({ overrideTypes: async () => ({ data: null, error: null }) });
  q.then = (yes: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(yes);
  return q;
};
const stubs: Record<string, unknown> = {
  "server-only": {},
  "@/lib/auth": { getProfile: async () => w.profile },
  "@/lib/supabase/config": { isSupabaseConfigured: true },
  "@/lib/obs/emit": { captureError: () => {} },
  "@/lib/rate-limit": { rateLimit: async () => ({ ok: !w.limited }), tooManyRequests: () => new Response(null, { status: 429 }), clientIp: () => "x", rateLimitKey: () => "x" },
  "@/lib/supabase/admin": {
    createAdminClient: () => ({
      from: query,
      rpc: async (fn: string, args: Record<string, unknown>) => {
        w.rpc.push({ fn, args });
        if (w.rpcError) return { data: null, error: { message: w.rpcError, code: "P0001" } };
        return { data: fn === "request_account_deletion" ? { id: "r", status: "scheduled", requested_at: "t", due_at: "t", note: null } : true, error: null };
      },
    }),
  },
};
const O = Module as unknown as { _load: (r: string, p: unknown, m: boolean) => unknown };
const real = O._load;
O._load = function (r, p, m) {
  return r in stubs ? stubs[r] : real.call(this, r, p, m);
};

const post = (body: unknown) => new Request("http://x/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const as = (role: string | null) => {
  w.profile = role ? { id: ME, role } : null;
  w.rpc.length = 0;
  w.owners.length = 0;
  w.rpcError = null;
  w.limited = false;
};

async function main() {
  const consent = await import("../../src/app/api/privacy/consent/route");
  const events = await import("../../src/app/api/privacy/permissions/events/route");
  const deletion = await import("../../src/app/api/privacy/deletion/route");
  const exporting = await import("../../src/app/api/privacy/export/route");
  const { hasConsent } = await import("../../src/lib/data-access/privacy");
  const { consentDefinition } = await import("../../src/lib/privacy/consent");
  const { permission } = await import("../../src/lib/privacy/permissions");
  const callExport = () => (exporting.GET as unknown as (r: Request) => Promise<Response>)(new Request("http://x/"));

  // ---- signed out ----
  as(null);
  const closed = [await consent.GET(), await consent.POST(post({})), await events.POST(post({})), await deletion.GET(), await deletion.POST(post({ confirm: true, platform: "web" })), await deletion.DELETE(), await callExport()];
  ok(closed.every((r) => r.status === 401) && w.rpc.length === 0, "signed out: every endpoint refuses and writes nothing", closed.map((r) => r.status));
  as("customer");
  w.limited = true;
  ok((await callExport()).status === 429, "too many exports are refused");

  // ---- choices ----
  const v = consentDefinition("marketing_messages")!.version;
  as("customer");
  let r = await consent.POST(post({ purpose: "marketing_messages", granted: true, version: v, platform: "web", userId: OTHER, user_id: OTHER }));
  ok(r.status === 200 && w.rpc[0].args.p_user === ME, "a choice is stored for the session's person, whatever id is sent", w.rpc);
  ok(r.headers.get("cache-control") === "no-store", "personal answers are not cached");
  as("customer");
  r = await consent.POST(post({ purpose: "marketing_messages", granted: true, version: v + 1, platform: "web" }));
  ok(r.status === 409 && w.rpc.length === 0, "a yes to wording that isn't current is refused");
  r = await consent.POST(post({ purpose: "marketing_messages", granted: false, version: 0, platform: "web" }));
  ok(r.status === 200, "a no is always taken");
  r = await consent.POST(post({ purpose: "personalized_advertising", granted: true, version: 1, platform: "web" }));
  ok(r.status === 400, "personalised advertising can't be switched on: Deligro doesn't do it");
  w.consents = [];
  ok(!(await hasConsent(ME, "advertising_measurement")), "no answer counts as no");
  w.consents = [{ purpose: "advertising_measurement", granted: true, disclosure_version: 0 }];
  ok(!(await hasConsent(ME, "advertising_measurement")), "a yes to old wording counts as no");
  w.consents = [{ purpose: "advertising_measurement", granted: true, disclosure_version: consentDefinition("advertising_measurement")!.version }];
  ok(await hasConsent(ME, "advertising_measurement"), "a current yes counts");
  w.consents = [{ ...w.consents[0], granted: false }];
  ok(!(await hasConsent(ME, "advertising_measurement")), "taking it back stops it at once");

  // ---- permission answers ----
  const event = (id: "customer_location" | "rider_location_foreground", extra = {}) => post({ permission: id, event: "granted", platform: "android", version: permission(id).disclosure.version, ...extra });
  as("customer");
  r = await events.POST(event("customer_location", { lat: 21.7, lng: 81.5, token: "secret" }));
  ok(r.status === 200 && !/21\.7|81\.5|secret/.test(JSON.stringify(w.rpc)), "an answer is kept, a position or token sent with it is not", w.rpc);
  as("customer");
  ok((await events.POST(event("rider_location_foreground"))).status === 403 && w.rpc.length === 0, "a customer can't answer for a rider's permission");
  as("driver");
  ok((await events.POST(event("rider_location_foreground"))).status === 200, "a rider can");
  ok((await events.POST(post({ permission: "microphone", event: "granted", platform: "android", version: 1 }))).status === 400, "a permission nobody explained is refused");

  // ---- closing an account ----
  as("customer");
  ok((await deletion.POST(post({ platform: "web" }))).status === 400 && w.rpc.length === 0, "closing needs an explicit yes");
  r = await deletion.POST(post({ confirm: true, platform: "web", userId: OTHER }));
  ok(r.status === 200 && w.rpc[0].args.p_user === ME, "only your own account can be closed", w.rpc);
  as("customer");
  w.rpcError = "order_in_progress";
  r = await deletion.POST(post({ confirm: true, platform: "web" }));
  ok(r.status === 409 && (await r.json()).error === "order_in_progress", "not while an order is open");

  // ---- export ----
  as("customer");
  r = await callExport();
  ok(r.status === 200 && w.owners.length > 0 && w.owners.every((o) => o === ME || o === false), "an export reads only the signed-in person's rows", w.owners);
  const text = await r.text();
  ok(!/"(documents|restaurants|online_times)"/.test(text), "a customer's export has no rider or shop parts");

  // ---- where the rider is ----
  const see = (viewerIsCustomer: boolean, orderStatus: string, deliveryStatus: string | null) => riderPositionShared({ viewerIsCustomer, orderStatus, deliveryStatus });
  ok(see(true, "on_the_way", "picked_up") && see(true, "preparing", "assigned"), "the customer sees the rider during their delivery");
  ok(!see(true, "delivered", "picked_up") && !see(true, "delivered", "delivered") && !see(true, "cancelled", "assigned"), "and not once it ends");
  ok(!see(true, "preparing", null) && !see(true, "ready", "available"), "nor before a rider takes it");
  ok(!see(false, "on_the_way", "picked_up"), "nobody else does, the shop included");

  // ---- an offer before it is accepted ----
  const address = { label: "Home", line: "House 12, Lane 4, Shanti Nagar, Bemetara", name: "Asha", phone: "9000000001", landmark: "Blue gate", lat: 21.71234, lng: 81.53987 };
  const area = offerArea(address as never) ?? "";
  ok(!/12|Lane 4|Asha|9000000001|Blue gate/.test(area), "an offer names the area, not the house, name or number", area);
  const p = roughPoint({ lat: address.lat, lng: address.lng })!;
  ok(p.lat !== address.lat && p.lng !== address.lng, "and its pin is rounded", p);
  const jobs = readFileSync("src/lib/data-access/driver-orders.ts", "utf8");
  ok(/\.\.\.toOfferedJob\(r\)/.test(jobs), "the website's offers use the same rule");

  // ---- staff views ----
  const src = (f: string) => readFileSync(f, "utf8");
  ok(!/select\("restaurant_id, password"\)/.test(src("src/lib/data-access/vendor-credentials.ts")) && !/loginPassword/.test(src("src/lib/data-access/admin-vendors.ts")), "shop passwords are never loaded with a list or a page");
  const reveal = src("src/app/admin/vendors/actions.ts").split("export async function revealVendorPasswordAction")[1]?.split("\n}\n")[0] ?? "";
  ok(reveal.indexOf('requireRole("admin")') > 0 && reveal.indexOf("logOpsAction(") > 0 && reveal.indexOf("logOpsAction(") < reveal.indexOf("tempPassword: stored"), "showing one is admin-only and recorded first");
  for (const [f, code] of [
    ["src/app/admin/vendors/[id]/documents/[docId]/route.ts", "vendor.document_view"],
    ["src/lib/data-access/manager-vendors.ts", "vendor.document_view"],
    ["src/app/admin/riders/[id]/documents/[docId]/route.ts", "rider.document_view"],
    ["src/lib/data-access/manager-riders.ts", "rider.document_view"],
  ]) ok(src(f).includes(`action: "${code}"`), `opening a document is recorded (${f.split("/").slice(2, 5).join("/")})`);

  console.log(fails ? `\n${fails} failed` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
void main();
