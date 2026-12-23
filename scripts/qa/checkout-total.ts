/**
 * QA — the total on the website's checkout is the total charged (finance audit
 * 2026-12-23: F1-01, F1-02, F1-04, F1-12, F1-15).
 *
 * Runs the real POST /api/orders, POST /api/coupons/validate and createOrder against
 * every migration in PGlite, with row-level security on. Only the Supabase client, the
 * session and the notification senders are stand-ins, so what is refused, written and
 * left behind is the database's own answer. Nothing here can reach a live database.
 *
 * Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: npm run test:checkout-total
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";

type Db = { exec: (sql: string) => Promise<unknown>; query: (sql: string, p?: unknown[]) => Promise<{ rows: any[] }> };
let db: Db;
let user = "";
const told: string[] = [];
/** Runs just before an RPC, once: the other customer who gets there first. */
let before: { rpc: string; run: () => Promise<void> } | null = null;

// ---- a Supabase client over PGlite: only the calls this flow makes ----------
const lit = (v: unknown): string =>
  v === null || v === undefined ? "null"
    : typeof v === "number" || typeof v === "boolean" ? String(v)
      : `'${(typeof v === "object" ? JSON.stringify(v) : String(v)).replace(/'/g, "''")}'`;
const LIVE = "(t.approval_status = 'approved' or (t.approval_status = 'pending' and t.pending_price is not null))";
const TO_ONE: Record<string, string> = { "menu_item_addons.menu_item_addon_groups": "group_id", "order_items.menu_items": "menu_item_id", "orders.restaurants": "restaurant_id" };
const TO_MANY: Record<string, string> = { "orders.order_items": "order_id" };

function columns(list: string, table: string, alias: string): string {
  const parts: string[] = [];
  let depth = 0, cur = "";
  for (const ch of list) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && !depth) { parts.push(cur); cur = ""; } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = /^(\w+)\s*\(([\s\S]*)\)$/.exec(p);
    if (!m) return `${alias}.${p}`;
    const [, child, inner] = m, key = `${table}.${child}`, a = `${alias}x`;
    const body = `select row_to_json(y) from (select ${columns(inner, child, a)}`;
    if (TO_ONE[key]) return `(${body} from public.${child} ${a} where ${a}.id = ${alias}.${TO_ONE[key]}) y) as ${child}`;
    if (TO_MANY[key]) return `(select coalesce(json_agg(z.j), '[]') from (${body.replace("select row_to_json(y)", "select row_to_json(y) j")} from public.${child} ${a} where ${a}.${TO_MANY[key]} = ${alias}.id) y) z) as ${child}`;
    throw new Error(`embed ${key} is not in this test's client`);
  }).join(", ");
}

let queue: Promise<unknown> = Promise.resolve();
/** One statement as a role, the way PostgREST sets it up. Serial: PGlite has one connection. */
function runAs(service: boolean, sql: string): Promise<any[]> {
  const claims = service ? { role: "service_role" } : { role: "authenticated", sub: user };
  const uid = service ? "" : user;
  const job = queue.then(async () => {
    await db.exec(`reset role; select set_config('test.uid','${uid}',false), set_config('test.role','${claims.role}',false), set_config('test.jwt','${JSON.stringify(claims)}',false); set role ${claims.role};`);
    try { return (await db.query(sql)).rows; }
    finally { await db.exec(`reset role; select set_config('test.uid','',false), set_config('test.jwt','',false);`); }
  });
  queue = job.catch(() => undefined);
  return job;
}

class Query {
  private where: string[] = [];
  private one = false;
  private cols: string | null = null;
  private count = false;
  private op: { kind: "select" | "insert" | "update"; body?: any } = { kind: "select" };
  private tail = "";
  constructor(private service: boolean, private table: string) {}
  select(cols: string, opts?: { head?: boolean }) { this.cols = cols; this.count = opts?.head === true; return this; }
  insert(body: any) { this.op = { kind: "insert", body }; return this; }
  update(body: any) { this.op = { kind: "update", body }; return this; }
  eq(c: string, v: unknown) { this.where.push(`t.${c} = ${lit(v)}`); return this; }
  in(c: string, v: unknown[]) { this.where.push(v.length ? `t.${c}::text in (${v.map((x) => lit(String(x))).join(",")})` : "false"); return this; }
  gt(c: string, v: unknown) { this.where.push(`t.${c} > ${lit(v)}`); return this; }
  /** Only ever called as `.not(column, "is", null)`. */
  not(c: string) { this.where.push(`t.${c} is not null`); return this; }
  or(filter: string) {
    if (!filter.startsWith("approval_status.eq.approved,")) return this.unknown(filter);
    this.where.push(LIVE);
    return this;
  }
  private unknown(what: string): this { throw new Error(`filter ${what} is not in this test's client`); }
  order() { return this; }
  limit(n: number) { this.tail = ` limit ${n}`; return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; return this; }
  overrideTypes() { return this; }
  private sql(): string {
    const where = this.where.length ? ` where ${this.where.join(" and ")}` : "";
    const t = `public.${this.table}`;
    if (this.op.kind === "insert") {
      const rows = Array.isArray(this.op.body) ? this.op.body : [this.op.body];
      const keys = [...new Set(rows.flatMap((r: any) => Object.keys(r)))];
      return `insert into ${t} as t (${keys.join(",")}) values ${rows.map((r: any) => `(${keys.map((k) => lit(r[k])).join(",")})`).join(",")}${this.cols ? ` returning ${columns(this.cols, this.table, "t")}` : ""}`;
    }
    if (this.op.kind === "update") {
      const set = Object.entries(this.op.body).map(([k, v]) => `${k} = ${lit(v)}`).join(", ");
      return `update ${t} t set ${set}${where}${this.cols ? ` returning ${columns(this.cols, this.table, "t")}` : ""}`;
    }
    if (this.count) return `select count(*)::int n from ${t} t${where}`;
    return `select row_to_json(z) j from (select ${columns(this.cols!, this.table, "t")} from ${t} t${where}${this.tail}) z`;
  }
  async then(done: (v: any) => unknown, failed?: (e: unknown) => unknown) {
    let out: any;
    try {
      let rows = await runAs(this.service, this.sql());
      if (this.count) out = { data: null, count: rows[0].n, error: null };
      else {
        if (this.op.kind === "select") rows = rows.map((r) => r.j);
        out = { data: this.one ? rows[0] ?? null : this.cols ? rows : null, error: null };
      }
    } catch (e: any) { out = { data: null, count: null, error: { code: e.code ?? "XX000", message: String(e.message), details: e.detail ?? null } }; }
    return Promise.resolve(out).then(done, failed);
  }
}
const client = (service: boolean) => ({
  auth: { getUser: async () => ({ data: { user: user ? { id: user } : null } }) },
  from: (t: string) => new Query(service, t),
  rpc: async (name: string, args: Record<string, unknown>) => {
    // PGlite, like PostgREST, picks the overload by argument names.
    const list = Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}${k === "p_items" ? "::jsonb" : ""}`).join(", ");
    try {
      if (before?.rpc === name) { const b = before; before = null; await b.run(); }
      return { data: (await runAs(service, `select to_json(public.${name}(${list})) j`))[0]?.j ?? null, error: null };
    } catch (e: any) { return { data: null, error: { code: e.code ?? "XX000", message: String(e.message) } }; }
  },
});

// ---- the stand-ins ------------------------------------------------------------
const notifier = new Proxy({}, { get: (_t, k) => (k === "__esModule" ? true : k === "then" ? undefined : async () => { told.push(String(k)); }) });
const silent = new Proxy({}, { get: (_t, k) => (k === "__esModule" ? true : k === "then" ? undefined : () => ({})) });
const pending: Promise<unknown>[] = [];
const STUBS: Record<string, unknown> = {
  "server-only": {},
  "@/lib/supabase/config": { isSupabaseConfigured: true, SUPABASE_URL: "http://local.invalid", SUPABASE_SERVICE_ROLE_KEY: "none" },
  "@/lib/supabase/server": { createClient: async () => client(false) },
  "@/lib/supabase/admin": { createAdminClient: () => client(true) },
  "@/lib/auth": { getProfile: async () => (await runAs(true, `select id, role::text as role from public.profiles where id = '${user}'`))[0] ?? null },
  "@/lib/auth/customer-account": { resolveAccountByPhone: async () => ({ id: CUST, isNewUser: false }) },
  "@/lib/notifications/order-events": notifier,
  "@/lib/notifications/defer": { deferNotify: (task: () => Promise<unknown>) => { pending.push(task()); } },
  "@/lib/rate-limit": { rateLimit: async () => ({ ok: true }), tooManyRequests: () => Response.json({}, { status: 429 }) },
  "@/lib/obs/emit": silent,
  "@/lib/obs/request": { obsRequestContext: async () => ({}) },
};
const loader = Module as unknown as { _load: (id: string, ...rest: unknown[]) => unknown };
const load = loader._load;
loader._load = function (id: string, ...rest: unknown[]) {
  return id in STUBS ? STUBS[id] : load.call(this, id, ...rest);
};
globalThis.fetch = (() => { throw new Error("no network in this test"); }) as never;

// ---- the test -------------------------------------------------------------------
let failed = 0, passed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`, detail === undefined ? "" : JSON.stringify(detail)); }
}
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [CUST, RIVAL, VEND, ADMIN, SHOP, OTHER_SHOP] = [1, 2, 3, 4, 5, 6].map(id);
const [PLAIN, SIZED, SALE, STOCKED, OTHER_DISH] = [11, 12, 13, 14, 15].map(id);
const [SMALL, LARGE, OTHER_SIZE, GONE_SIZE] = [21, 22, 23, 24].map(id);
const [GROUP, CHEESE, OTHER_GROUP, OTHER_ADDON] = [31, 32, 33, 34].map(id);

async function main() {
  const { freshChain } = await import("./sql/chain-lib.mjs" as string);
  const chain = await freshChain();
  if (chain.err) { console.log(`FAIL the migration chain does not apply: ${chain.err}`); process.exit(1); }
  db = chain.db;
  const sql = async (s: string) => { await queue; await db.exec(`reset role; select set_config('test.uid','',false), set_config('test.jwt','{"role":"service_role"}',false);`); return (await db.query(s)).rows; };
  const script = async (s: string) => { await queue; await db.exec(`reset role; select set_config('test.uid','',false), set_config('test.jwt','{"role":"service_role"}',false); ${s}`); };

  await script(`
    insert into auth.users (id, email) values ('${CUST}','c@x.t'), ('${RIVAL}','r@x.t'), ('${VEND}','v@x.t'), ('${ADMIN}','a@x.t');
    insert into public.profiles (id, role, full_name) values ('${CUST}','customer','C'), ('${RIVAL}','customer','R'), ('${VEND}','restaurant','V'), ('${ADMIN}','admin','A')
      on conflict (id) do update set role = excluded.role;
    insert into public.restaurants (id, slug, name, owner_id, approved, is_open, lat, lng) values
      ('${SHOP}','shop','Shop','${VEND}',true,true,21.71,81.53), ('${OTHER_SHOP}','other','Other','${VEND}',true,true,21.71,81.53);
    insert into public.menu_items (id, restaurant_id, external_id, name, price, discount_price, available, stock_qty, low_stock_at) values
      ('${PLAIN}','${SHOP}','plain','Plain',150,null,true,null,null), ('${SIZED}','${SHOP}',null,'Sized',100,null,true,null,null),
      ('${SALE}','${SHOP}',null,'Sale',200,150,true,null,null), ('${STOCKED}','${SHOP}',null,'Stocked',120,null,true,5,4),
      ('${OTHER_DISH}','${OTHER_SHOP}',null,'Elsewhere',100,null,true,null,null);
    insert into public.menu_item_variants (id, menu_item_id, name, price, available) values ('${SMALL}','${SIZED}','Small',100,true),
      ('${LARGE}','${SIZED}','Large',320,true), ('${GONE_SIZE}','${SIZED}','Huge',500,false), ('${OTHER_SIZE}','${OTHER_DISH}','Tiny',1,true);
    insert into public.menu_item_addon_groups (id, menu_item_id, name, min_select, max_select) values ('${GROUP}','${SIZED}','Extras',0,2), ('${OTHER_GROUP}','${OTHER_DISH}','Extras',0,2);
    insert into public.menu_item_addons (id, group_id, name, price) values ('${CHEESE}','${GROUP}','Cheese',20), ('${OTHER_ADDON}','${OTHER_GROUP}','Free',0);
    delete from public.coupons;
    insert into public.coupons (code, kind, value, min_order, max_redemptions, max_per_customer) values
      ('PCT20','percent',20,0,null,null), ('LAST','flat',50,0,1,null), ('MIN300','flat',40,300,null,null), ('SIZED20','percent',20,0,null,null);
    insert into public.coupon_items (code, menu_item_id) values ('SIZED20','${SIZED}');
    insert into public.platform_settings (id) values (true) on conflict do nothing;
    update public.platform_settings set delivery_fee = 20, tax_rate = 0.05, free_delivery_threshold = 0, min_order = 49, accepting_orders = true, feature_wallet = true, delivery_radius_km = 25;
  `);

  const orders = require("../../src/app/api/orders/route") as typeof import("../../src/app/api/orders/route");
  const coupons = require("../../src/app/api/coupons/validate/route") as typeof import("../../src/app/api/coupons/validate/route");
  const { readTotalChanged } = require("../../src/lib/orders/total-changed") as typeof import("../../src/lib/orders/total-changed");
  const { computeChargesWith } = require("../../src/lib/pricing") as typeof import("../../src/lib/pricing");
  const { useCart } = require("../../src/stores/cart-store") as typeof import("../../src/stores/cart-store");
  const { lineKey } = require("../../src/lib/orders/order-options") as typeof import("../../src/lib/orders/order-options");

  const post = async (route: { POST: (r: Request) => Promise<Response> }, body: unknown) => {
    const res = await route.POST(new Request("http://local.invalid/", { method: "POST", body: JSON.stringify(body) }));
    await Promise.all(pending.splice(0));
    return { status: res.status, body: (await res.json()) as any };
  };
  const address = { label: "Home", line: "Ward 4", lat: 21.7157, lng: 81.5335 };
  const place = (body: Record<string, unknown>) => post(orders, { restaurantSlug: "shop", address, paymentMethod: "cod", ...body });
  const codeOn = (code: string, items: unknown, subtotal = 1) => post(coupons, { code, subtotal, restaurantSlug: "shop", items });
  const count = async (where = "true") => (await sql(`select count(*)::int n from public.orders where ${where}`))[0].n as number;
  user = CUST;

  console.log("\n── the code button prices what the bill takes off ──");
  const large = [{ menuItemId: SIZED, qty: 1, variantId: LARGE }];
  const show = async (code: string, items: unknown, subtotal?: number) => { const r = await codeOn(code, items, subtotal); return r.body.ok ? r.body.discount : r.body.error; };
  check("20% off one Large (₹320) is ₹64", (await show("PCT20", large)) === 64);
  check("...and with cheese (₹340) is ₹68", (await show("PCT20", [{ ...large[0], addonIds: [CHEESE] }])) === 68);
  check("a dish-limited code too", (await show("SIZED20", [{ ...large[0], addonIds: [CHEESE] }, { menuItemId: "plain", qty: 2 }])) === 68);
  check("a dish on sale is priced at its sale price", (await show("PCT20", [{ menuItemId: SALE, qty: 1 }])) === 30);
  check("an installed app that sends no size still gets an answer", (await show("PCT20", [{ menuItemId: SIZED, qty: 1 }])) === 20);
  check("...null options are the same as none", (await show("PCT20", [{ menuItemId: "plain", qty: 1, variantId: null, addonIds: null }])) === 30);
  check("...and a caller with no basket is priced from its subtotal", (await show("PCT20", undefined, 500)) === 100);
  check("another shop's size is refused, not priced low", (await show("PCT20", [{ menuItemId: SIZED, qty: 1, variantId: OTHER_SIZE }])) === "invalid_options");
  check("another dish's add-on is refused", (await show("PCT20", [{ ...large[0], addonIds: [OTHER_ADDON] }])) === "invalid_options");
  check("a size that does not exist is refused", (await show("PCT20", [{ menuItemId: SIZED, qty: 1, variantId: id(999) }])) === "invalid_options");
  check("a size that is off sale is refused", (await show("PCT20", [{ menuItemId: SIZED, qty: 1, variantId: GONE_SIZE }])) === "invalid_options");
  check("a size that isn't an id is a bad request, not a crash", (await show("PCT20", [{ menuItemId: SIZED, qty: 1, variantId: "x'); drop" }])) === "invalid_input");
  check("a list of 21 add-ons is a bad request", (await show("PCT20", [{ ...large[0], addonIds: Array(21).fill(CHEESE) }])) === "invalid_input");
  check("the client's own subtotal is ignored when it sends a basket", (await show("MIN300", [{ menuItemId: "plain", qty: 1 }], 9999)) === "min_order");

  console.log("\n── a stale total orders nothing and says what changed ──");
  const key = "11111111-aaaa-4aaa-8aaa-111111111111";
  // The page: Large + cheese ×1 at the old ₹300, plain ×2 at the old ₹100, 20% code, points, free delivery never.
  const cart = useCart.getState();
  const choice = { variantId: LARGE, addonIds: [CHEESE] };
  cart.reorder({ slug: "shop", name: "Shop" }, [
    { itemId: SIZED, key: lineKey(SIZED, choice), ...choice, name: "Sized", price: 300, qty: 1, veg: true },
    { itemId: "plain", name: "Plain", price: 100, qty: 2, veg: true },
  ]);
  let fees = { deliveryFee: 15, taxRate: 0.05, freeDeliveryThreshold: 0, taxAfterDiscount: true };
  let discount = 100;
  const screen = () => { const s = useCart.getState().lines.reduce((n, l) => n + l.price * l.qty, 0); return computeChargesWith(fees, s, 0, discount).total - discount; };
  const lines = [{ itemId: SIZED, qty: 1, ...choice }, { itemId: "plain", qty: 2 }];
  await script(`update public.profiles set wallet_balance = 1000 where id = '${CUST}'`);
  const was = await count();
  const shown = screen();
  let r = await place({ lines, couponCode: "PCT20", walletPoints: shown, idempotencyKey: key, expectedTotal: shown });
  check("a changed price and fee answer 409 total_changed", r.status === 409 && r.body.error === "total_changed", r);
  check("nothing was written, no points moved, nobody was told", (await count()) === was && Number((await sql(`select wallet_balance b from public.profiles where id = '${CUST}'`))[0].b) === 1000 && told.length === 0, told);
  const fresh = readTotalChanged(r.body)!;
  fees = fresh.fees; discount = fresh.discount; useCart.getState().reprice(fresh.prices);
  check("the bill the app reads is unchanged in shape", ["subtotal", "deliveryFee", "taxes", "tip", "discount", "total"].every((k) => typeof r.body.bill[k] === "number"), r.body.bill);
  check("with the new prices, fees and discount the screen adds up to the server's bill", screen() === fresh.total && fresh.total === 340 + 300 + 20 + 26 - 128, [screen(), fresh.total]);
  check("the tax is on the food after the discount: 5% of 512, not of 640", r.body.bill.taxes === 26 && r.body.fees.taxAfterDiscount === true, r.body);
  r = await place({ lines, couponCode: "PCT20", walletPoints: 100, idempotencyKey: key, expectedTotal: screen() });
  const first = r.body.order;
  check("placing again with the same checkout key orders at exactly that total", r.status === 201 && first.total === fresh.total, r.body);
  check("...points come off the cash, not the total", Number(first.wallet_points_used) === 100 && first.total === fresh.total);
  const again = await place({ lines, couponCode: "PCT20", walletPoints: 100, idempotencyKey: key, expectedTotal: 1 });
  check("a retry after a lost answer hands back that order, never a second one", again.status === 201 && again.body.order.id === first.id && (await count()) === was + 1, again.body);
  check("the shop and the customer were told once", told.filter((t) => t === "notifyVendorNewOrder").length === 1 && told.filter((t) => t === "notifyOrderPlaced").length === 1, told);
  await script(`update public.platform_settings set free_delivery_threshold = 300`);
  r = await place({ lines: [{ itemId: "plain", qty: 2 }], idempotencyKey: id(701), expectedTotal: 300 + 20 + 15 });
  check("free delivery switched on since: the lower bill is shown first", r.status === 409 && r.body.bill.total === 315 && r.body.fees.freeDeliveryThreshold === 300, r.body);
  r = await place({ lines: [{ itemId: "plain", qty: 2 }], idempotencyKey: id(701), expectedTotal: 315 });
  check("...and then charged", r.status === 201 && r.body.order.total === 315 && r.body.order.delivery_fee === 0, r.body);
  await script(`update public.platform_settings set free_delivery_threshold = 0`);
  r = await place({ lines: [{ itemId: "plain", qty: 1 }], idempotencyKey: id(702) });
  check("an installed app that sends no total still orders", r.status === 201 && r.body.order.total === 178, r.body);
  r = await place({ lines: [{ itemId: "plain", qty: 1 }], idempotencyKey: id(703), expectedTotal: 200, walletPoints: 200 });
  check("a bill that dropped below the points used shows the new bill, not a dead end", r.body.error === "total_changed" && r.body.bill.total === 178, r.body);
  check("an answer without the new fields is not half-applied", readTotalChanged({ error: "total_changed", bill: { total: 1, discount: 0 } }) === null);

  console.log("\n── the last use of a code goes to someone else ──");
  const rivalTakesIt = async () => {
    await script(`insert into public.orders (id, customer_id, restaurant_id, status, total, address) values ('${id(801)}','${RIVAL}','${SHOP}','placed',0,'${JSON.stringify(address)}');
      insert into public.order_items (order_id, menu_item_id, name, qty, price) values ('${id(801)}','${PLAIN}','Plain',1,150);
      select public.apply_coupon_to_order('${id(801)}','LAST');`);
  };
  const state = async () => (await sql(`select (select stock_qty from public.menu_items where id = '${STOCKED}') stock, (select wallet_balance::int from public.profiles where id = '${CUST}') points,
    (select count(*)::int from public.wallet_transactions where user_id = '${CUST}') moves, (select count(*)::int from public.coupon_redemptions where customer_id = '${CUST}' and code = 'LAST') uses,
    (select count(*)::int from public.orders where customer_id = '${CUST}' and status <> 'cancelled') live`))[0];
  told.length = 0;
  const s0 = await state();
  const k2 = "22222222-aaaa-4aaa-8aaa-222222222222";
  before = { rpc: "apply_coupon_to_order", run: rivalTakesIt };
  r = await place({ lines: [{ itemId: STOCKED, qty: 2 }], couponCode: "LAST", walletPoints: 50, idempotencyKey: k2, expectedTotal: 240 + 20 + 10 - 50 });
  check("the customer is told the code is used up", r.status === 400 && r.body.error === "coupon_exhausted", r.body);
  const s1 = await state();
  check("no live order, and stock, points and the code's uses are as they were", JSON.stringify(s1) === JSON.stringify(s0), [s0, s1]);
  const [dead] = await sql(`select id, status, cancelled_by, idempotency_key from public.orders where customer_id = '${CUST}' and status = 'cancelled'`);
  check("the unfinished order is cancelled by the system and gives its checkout key back", dead?.cancelled_by === "system" && dead.idempotency_key === null, dead);
  check("nobody was told: no shop alert, no low-stock alert, no customer message", told.length === 0, told);
  r = await place({ lines: [{ itemId: STOCKED, qty: 2 }], walletPoints: 50, idempotencyKey: k2, expectedTotal: 272 });
  check("ordering again without the code places one new order at full price", r.status === 201 && r.body.order.id !== dead.id && r.body.order.total === 272, r.body);
  check("...and only now is the shop told, low stock included", told.includes("notifyVendorNewOrder") && told.includes("notifyVendorLowStock"), told);

  before = { rpc: "apply_coupon_to_order", run: async () => { throw new Error("connection lost"); } };
  r = await place({ lines: [{ itemId: "plain", qty: 1 }], couponCode: "PCT20", idempotencyKey: id(704), expectedTotal: 176 - 30 });
  check("a fault while the code is applied is never billed at full price: no live order is left", r.status === 500 && (await count("status <> 'cancelled' and coupon_code is null and total = 178")) === 1, r);

  console.log("\n── small ones ──");
  r = await place({ lines: [{ itemId: "plain", qty: 1 }], couponCode: "MIN300", idempotencyKey: id(705) });
  check("the refusal names the code's own minimum (₹300), not the platform's (₹49)", r.body.error === "coupon_min_order" && r.body.minOrder === 300, r.body);
  user = ADMIN;
  r = await place({ lines: [{ itemId: SIZED, qty: 1, ...choice }], idempotencyKey: id(706), expectedTotal: 340 + 20 + 17 });
  check("an admin account's Large with cheese is billed ₹340, not ₹100", r.status === 201 && r.body.order.total === 377 && (await sql(`select price from public.order_items where order_id = '${r.body.order?.id}'`))[0]?.price === 340, r.body);
  r = await place({ lines: [{ itemId: SIZED, qty: 1, variantId: OTHER_SIZE }], idempotencyKey: id(707) });
  check("...and can't be priced at another dish's size", r.status === 400 && r.body.error === "invalid_items", r.body);
  user = CUST;

  console.log("\n── a phone order follows the app's area and minimum ──");
  const phone = require("../../src/lib/data-access/manager-phone-orders") as typeof import("../../src/lib/data-access/manager-phone-orders");
  const admin = { id: ADMIN, role: "admin" } as never;
  const call = async (over: Record<string, unknown> = {}, at: unknown = {}) => {
    try {
      const done = await phone.placePhoneOrder(admin, { phone: "9876500000", customerName: "C", restaurantSlug: "shop", lines: [{ itemId: "plain", qty: 1 }],
        address: { ...address, ...(at as object) }, ...over } as never);
      return { ok: true as const, id: done.orderId };
    } catch (e) { return { ok: false as const, code: phone.phoneOrderErrorCode(e), detail: phone.phoneOrderErrorDetail(e), raw: String(e) }; }
  };
  const north = (km: number) => ({ lat: 21.71 + km / 111.195, lng: 81.53 });
  const before0 = await count();
  let c = await call({}, { lat: undefined, lng: undefined });
  check("no pin: refused", !c.ok && c.code === "address_unpinned", c);
  c = await call({}, north(40));
  check("40 km away: refused, saying why", !c.ok && c.code === "outside_area" && Boolean(c.detail), c);
  await script(`update public.platform_settings set min_order = 200`);
  c = await call();
  check("₹150 of food with a ₹200 minimum: refused, saying ₹50 more", !c.ok && c.code === "below_minimum" && /₹200/.test(c.detail ?? "") && /₹50/.test(c.detail ?? ""), c);
  check("nothing was written for any of them", (await count()) === before0);
  await script(`update public.platform_settings set min_order = 150`);
  c = await call();
  const [taken] = c.ok ? await sql(`select total, tax_amount, delivery_fee, address, placed_by from public.orders where id = '${c.id}'`) : [];
  check("exactly the minimum, inside the area: taken, with the pin kept for the rider", c.ok && taken.total === 178 && taken.address.lat === address.lat && taken.address.lng === address.lng && taken.placed_by === ADMIN, [c, taken]);
  await script(`update public.platform_settings set min_order = 49`);

  console.log("\n── a database without 0206 and 0211 ──");
  const old = readFileSync(join(__dirname, "../../supabase/migrations/0161_offers_eligibility_changes.sql"), "utf8").replace(/\r\n/g, "\n");
  const at = old.indexOf("create or replace function public.preview_coupon(p_code text");
  await script(old.slice(at, old.indexOf("$$;", old.indexOf("as $$", at)) + 3));
  check("a whole-basket code is still priced with sizes and add-ons", (await show("PCT20", [{ ...large[0], addonIds: [CHEESE] }])) === 68);
  check("a dish-limited code falls back to that database's own answer", (await show("SIZED20", large)) === 20);

  console.log("\n── the checkout sends it ──");
  const view = readFileSync(join(__dirname, "../../src/components/checkout/checkout-view.tsx"), "utf8");
  check("the total sent is the bill before points", /expectedTotal: payTotal,/.test(view) && /const payTotal = Math\.max\(0, charges\.total - discount\)/.test(view));
  check("sizes and add-ons go to the code check", /menuItemId: l\.itemId,[\s\S]{0,160}variantId: l\.variantId[\s\S]{0,80}addonIds: l\.addonIds/.test(view));
  check("the code's own minimum is shown", /couponMessage\(reason, data\.minOrder\)/.test(view));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.log("FAIL", String(e?.stack ?? e).slice(0, 1500)); process.exit(1); });
