/**
 * QA test logins for signed-in testing, and their removal.
 *
 *   npx tsx scripts/qa/qa-test-accounts.ts create   # makes 4 logins, writes qa-final/.qa-accounts.json
 *   npx tsx scripts/qa/qa-test-accounts.ts delete   # removes them (and the hidden test shop)
 *
 * Writes to whatever database .env.local points at — on this project that is
 * the LIVE one, so it is only run with the owner's say-so. What it makes:
 *   - a customer, an admin, a manager (in the default zone), a vendor;
 *   - the vendor owns "QA Test Shop (hidden)", approved = false, so it never
 *     appears in the customer catalog, search or store pages (they all filter
 *     approved = true; see src/lib/data-access/restaurants.ts).
 * Emails are on the reserved .test domain and confirmed here, so no mail goes
 * out; logins are mobile + password, so no SMS goes out either.
 * Passwords are random, never printed, and kept only in qa-final/.qa-accounts.json
 * (excluded from git).
 */
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const g = globalThis as { WebSocket?: unknown };
if (g.WebSocket === undefined) g.WebSocket = createRequire(import.meta.url)("ws");

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const t = line.trim();
  if (!t || t.startsWith("#") || !t.includes("=")) continue;
  const k = t.slice(0, t.indexOf("=")).trim();
  if (!process.env[k]) process.env[k] = t.slice(t.indexOf("=") + 1).trim();
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url || !key) throw new Error("missing Supabase URL / secret key in .env.local");
const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const FILE = join(root, "qa-final", ".qa-accounts.json");
const SHOP_SLUG = "qa-test-shop-hidden";

type Role = "customer" | "admin" | "manager" | "restaurant";
const ACCOUNTS: { tag: string; role: Role; name: string }[] = [
  { tag: "customer", role: "customer", name: "QA Test Customer" },
  { tag: "admin", role: "admin", name: "QA Test Admin" },
  { tag: "manager", role: "manager", name: "QA Test Manager" },
  { tag: "vendor", role: "restaurant", name: "QA Test Vendor" },
];
const emailFor = (tag: string) => `qa-${tag}@deligro-qa.test`;

async function findUserId(email: string): Promise<string | undefined> {
  for (let page = 1; page <= 100; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email === email);
    if (hit) return hit.id;
    if (data.users.length < 1000) return undefined;
  }
  return undefined;
}

/** Four consecutive +91 90000 000xx numbers that no profile uses yet. */
async function freePhones(n: number): Promise<string[]> {
  for (let base = 11; base < 99 - n; base += n) {
    const phones = Array.from({ length: n }, (_, i) => `+9190000000${String(base + i).padStart(2, "0")}`);
    const { data, error } = await admin.from("profiles").select("phone").in("phone", phones);
    if (error) throw error;
    if ((data ?? []).length === 0) return phones;
  }
  throw new Error("no free test phone block");
}

async function create() {
  if (existsSync(FILE)) throw new Error(`${FILE} exists — run delete first`);
  const { data: zone, error: zErr } = await admin
    .from("delivery_zones").select("id").eq("is_default", true).maybeSingle();
  if (zErr || !zone) throw new Error(`no default delivery zone: ${zErr?.message ?? "none"}`);
  const zoneId = (zone as { id: string }).id;

  const phones = await freePhones(ACCOUNTS.length);
  const password = randomBytes(15).toString("base64url");
  const out: Record<string, unknown> = { createdAt: new Date().toISOString(), password, accounts: {} };
  const made: Record<string, unknown> = out.accounts as Record<string, unknown>;

  for (const [i, a] of ACCOUNTS.entries()) {
    const email = emailFor(a.tag);
    if (await findUserId(email)) throw new Error(`${email} already exists — run delete first`);
    const { data, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name: a.name },
    });
    if (error) throw error;
    const id = data.user.id;
    const mobile = phones[i];
    const { error: pErr } = await admin.from("profiles")
      .upsert({ id, role: a.role, full_name: a.name, phone: mobile }, { onConflict: "id" });
    if (pErr) throw pErr;
    made[a.tag] = { id, email, mobile: mobile.slice(3), role: a.role };
    console.log(`created ${a.tag} (${a.role})`);

    if (a.role === "manager") {
      const { error } = await admin.from("staff_zones")
        .upsert({ user_id: id, zone_id: zoneId }, { onConflict: "user_id,zone_id", ignoreDuplicates: true });
      if (error) throw error;
    }
    if (a.role === "restaurant") {
      const { data: shop, error } = await admin.from("restaurants").insert({
        owner_id: id, slug: SHOP_SLUG, name: "QA Test Shop (hidden)",
        tagline: "QA testing only — not listed", approved: false, is_open: false,
        zone_id: zoneId, owner_name: a.name, owner_mobile: mobile,
      }).select("id").single();
      if (error) throw error;
      const shopId = (shop as { id: string }).id;
      const { error: mErr } = await admin.from("menu_items").insert([
        { restaurant_id: shopId, name: "QA Test Dish", price: 100, veg: true, available: false },
      ]);
      if (mErr) console.warn(`  menu item not added: ${mErr.message}`);
      (made[a.tag] as Record<string, unknown>).shopId = shopId;
      console.log("  hidden test shop created (approved = false, closed)");
    }
  }
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(out, null, 2));
  console.log(`saved logins to ${FILE} (password not printed)`);
}

async function remove() {
  for (const a of ACCOUNTS) {
    const email = emailFor(a.tag);
    const id = await findUserId(email);
    if (!id) { console.log(`${a.tag}: not found`); continue; }
    if (a.role === "restaurant") {
      const { error } = await admin.from("restaurants").delete().eq("owner_id", id).eq("slug", SHOP_SLUG);
      if (error) console.warn(`  shop not deleted: ${error.message}`);
    }
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) {
      // Rows that point at the user without cascade (audit trails) can block it:
      // fall back to banning + scrubbing so the login is dead either way.
      console.warn(`  ${a.tag}: delete refused (${error.message}); banning and scrubbing instead`);
      await admin.auth.admin.updateUserById(id, { ban_duration: "876000h", password: randomBytes(24).toString("base64url") });
      await admin.from("profiles").update({ phone: null, role: "customer" }).eq("id", id);
    } else console.log(`${a.tag}: deleted`);
  }
  if (existsSync(FILE)) writeFileSync(FILE, JSON.stringify({ deletedAt: new Date().toISOString() }));
}

const cmd = process.argv[2];
(cmd === "create" ? create() : cmd === "delete" ? remove() : Promise.reject(new Error("usage: create | delete")))
  .catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
