import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, request, type APIRequestContext } from "@playwright/test";

const root = process.cwd();
function load(file: string) {
  const out: Record<string, string> = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    out[t.slice(0, t.indexOf("=")).trim()] = t.slice(t.indexOf("=") + 1).trim();
  }
  return out;
}
const env = { ...load(join(root, ".env.local")), ...process.env } as Record<string, string>;

export const PASSWORD = load(join(root, "e2e/.e2e-env")).E2E_PASSWORD ?? "";
export const PHONES = {
  customer: "9000000101",
  vendor: "9000000102",
  rider: "9000000103",
  manager: "9000000104",
  admin: "9000000105",
} as const;
export type RoleKey = keyof typeof PHONES;
export const ids = () =>
  JSON.parse(readFileSync(join(root, "e2e/.e2e-ids.json"), "utf8")) as Record<RoleKey | "restaurant" | "slug", string>;
export const stateFile = (r: RoleKey) => join(root, "e2e/.auth", `${r}.json`);
export const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3005";

/** Service-role client: for test setup and for checking what was really written. */
export const db = () =>
  createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

export async function api(role: RoleKey): Promise<APIRequestContext> {
  return request.newContext({
    baseURL: BASE,
    storageState: stateFile(role),
    // Tests wait out the 20 s cancel window; a kept-alive socket would be closed under them.
    extraHTTPHeaders: { connection: "close" },
  });
}

/** The delivery pin: about 200 m from the test shop. */
export const DROP = { label: "Home", line: "pw-test address, Bemetara", lat: 21.718, lng: 81.5345 };
export const SHOP = { lat: 21.7165, lng: 81.534 };

export async function placeOrder(c: APIRequestContext, over: Record<string, unknown> = {}) {
  const { data: items } = await db().from("menu_items").select("id,external_id,price").eq("restaurant_id", ids().restaurant);
  const item = items!.find((i) => i.external_id === "pw-1")!;
  const res = await c.post("/api/orders", {
    data: {
      restaurantSlug: ids().slug,
      lines: [{ itemId: item.id, qty: 1 }],
      address: DROP,
      paymentMethod: "cod",
      idempotencyKey: randomUUID(),
      ...over,
    },
  });
  return res;
}

export async function setShop(open: boolean) {
  const { error } = await db().from("restaurants").update({ is_open: open, approved: open }).eq("id", ids().restaurant);
  if (error) throw new Error(error.message);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function ok(res: { ok(): boolean; status(): number; text(): Promise<string>; url(): string }) {
  expect(res.ok(), `${res.url()} -> ${res.status()} ${(await res.text()).slice(0, 300)}`).toBeTruthy();
}
export { randomUUID };
