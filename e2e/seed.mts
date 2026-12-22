/**
 * Seed the Playwright test accounts: one per role, plus a test restaurant with a
 * small menu owned by the test vendor. Idempotent. Every record is prefixed
 * "pw-test" so `e2e/cleanup.mts` can find and remove it.
 *
 *   npx tsx e2e/seed.mts
 *
 * The shared password is generated once into e2e/.e2e-env (gitignored via .env*
 * is NOT enough for that name, so it is listed in .gitignore explicitly).
 */
import "../scripts/qa/_env.ts";
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { phoneToSyntheticEmail, toE164 } from "../src/lib/auth/phone.ts";

const here = dirname(fileURLToPath(import.meta.url));
const envFile = join(here, ".e2e-env");

export const ACCOUNTS = {
  customer: { phone: "9000000101", role: "customer", name: "pw-test Customer" },
  vendor: { phone: "9000000102", role: "restaurant", name: "pw-test Vendor" },
  rider: { phone: "9000000103", role: "driver", name: "pw-test Rider" },
  manager: { phone: "9000000104", role: "manager", name: "pw-test Manager" },
  admin: { phone: "9000000105", role: "admin", name: "pw-test Admin" },
} as const;

let password = "";
if (existsSync(envFile)) {
  password = /E2E_PASSWORD=(.+)/.exec(readFileSync(envFile, "utf8"))?.[1]?.trim() ?? "";
}
if (!password) {
  password = randomBytes(12).toString("base64url");
  writeFileSync(envFile, `E2E_PASSWORD=${password}\n`, { mode: 0o600 });
}

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

async function findByPhone(e164: string) {
  const { data } = await admin.from("profiles").select("id").eq("phone", e164).maybeSingle();
  return data?.id as string | undefined;
}

async function ensure(key: keyof typeof ACCOUNTS) {
  const a = ACCOUNTS[key];
  const e164 = toE164(a.phone)!;
  let id = await findByPhone(e164);
  const digits = e164.replace(/\D/g, "");
  if (!id) {
    const { data, error } = await admin.auth.admin.createUser({
      email: phoneToSyntheticEmail(e164),
      phone: digits,
      password,
      email_confirm: true,
      phone_confirm: true,
      user_metadata: { full_name: a.name },
    });
    if (error) throw new Error(`${key}: ${error.message}`);
    id = data.user.id;
  } else {
    const { error } = await admin.auth.admin.updateUserById(id, { password, email_confirm: true, ban_duration: "none" });
    if (error) throw new Error(`${key}: ${error.message}`);
  }
  const { error } = await admin
    .from("profiles")
    .upsert({ id, role: a.role, full_name: a.name, phone: e164 }, { onConflict: "id" });
  if (error) throw new Error(`${key} profile: ${error.message}`);
  console.log(`${key.padEnd(9)} ${e164}  ${a.role}  ${id}`);
  return id;
}

const ids: Record<string, string> = {};
for (const k of Object.keys(ACCOUNTS) as (keyof typeof ACCOUNTS)[]) ids[k] = await ensure(k);

// Test restaurant + menu, owned by the test vendor.
const slug = "pw-test-kitchen";
let { data: r } = await admin.from("restaurants").select("id").eq("slug", slug).maybeSingle();
const row = {
  owner_id: ids.vendor, slug, name: "pw-test Kitchen", tagline: "Playwright test shop",
  is_open: true, approved: true, cuisines: ["North Indian"], eta_min: 20, eta_max: 30,
  price_tier: 1, cost_for_two: 300, distance_km: 1,
  lat: 21.7165, lng: 81.534, address: "pw-test address, Bemetara",
};
if (r?.id) {
  const { error } = await admin.from("restaurants").update(row).eq("id", r.id);
  if (error) throw error;
} else {
  const ins = await admin.from("restaurants").insert(row).select("id").single();
  if (ins.error) throw ins.error;
  r = ins.data;
}
const menu = [
  { external_id: "pw-1", name: "pw-test Paneer Tikka", price: 180, veg: true, category: "Starters" },
  { external_id: "pw-2", name: "pw-test Butter Naan", price: 40, veg: true, category: "Breads" },
  { external_id: "pw-3", name: "pw-test Chicken Curry", price: 260, veg: false, category: "Mains" },
];
for (const m of menu) {
  const { data: ex } = await admin.from("menu_items").select("id").eq("restaurant_id", r!.id).eq("external_id", m.external_id).maybeSingle();
  const body = { ...m, restaurant_id: r!.id, description: "Playwright test item", available: true };
  const res = ex?.id ? await admin.from("menu_items").update(body).eq("id", ex.id) : await admin.from("menu_items").insert(body);
  if (res.error) throw res.error;
}
console.log(`restaurant ${slug} ${r!.id} with ${menu.length} items`);
writeFileSync(join(here, ".e2e-ids.json"), JSON.stringify({ ...ids, restaurant: r!.id, slug }, null, 2));
