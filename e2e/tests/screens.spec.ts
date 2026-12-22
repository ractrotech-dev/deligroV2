import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";
import { api, db, DROP, ids, ok, placeOrder, randomUUID, SHOP, sleep, stateFile, type RoleKey } from "../lib";

/** Fixes that only show on a screen. The rider test needs the one test rider to itself. */
test.describe.configure({ mode: "parallel" });

const c = {} as Record<RoleKey, APIRequestContext>;
const made: string[] = [];
let riderUsed = false;
test.beforeAll(async () => {
  for (const r of ["customer", "vendor", "rider", "manager"] as const) c[r] = await api(r);
});
test.afterAll(async () => {
  const { data } = await db().from("orders").select("id").in("id", made).not("status", "in", "(delivered,cancelled)");
  for (const { id } of data ?? [])
    await c.manager.post(`/api/manager/orders/${id}/actions`, { data: { action: "cancel", reason: "pw-test cleanup", clientActionId: randomUUID() } });
  if (riderUsed) await c.rider.post("/api/rider/status", { data: { action: "offline" } });
  await Promise.all(Object.values(c).map((x) => x.dispose()));
});

const PHONE = { width: 390, height: 844 };
const open = async (browser: Browser, role: RoleKey, viewport = { width: 1440, height: 900 }) =>
  (await browser.newContext({ storageState: stateFile(role), viewport })).newPage();
async function place(over = {}) {
  const res = await placeOrder(c.customer, over);
  await ok(res);
  const o = (await res.json()).order as { id: string };
  made.push(o.id);
  return o.id;
}
async function accept(id: string) {
  const { data } = await db().from("orders").select("created_at").eq("id", id).single();
  await sleep(Math.max(0, new Date(data!.created_at).getTime() + 21_500 - Date.now()));
  await ok(await c.vendor.patch(`/api/orders/${id}/status`, { data: { status: "kitchen", prepMinutes: 15 } }));
}

test("Again asks before it empties another shop's basket", async ({ browser }) => {
  const page = await open(browser, "customer", PHONE);
  const cart = { restaurantSlug: "pw-other-shop", restaurantName: "Other Shop", lines: [{ key: "x", itemId: randomUUID(), name: "Tea", price: 10, qty: 1, veg: true }] };
  await page.addInitScript((v) => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("deligro-cart", v); sessionStorage.setItem("seeded", "1"); } }, JSON.stringify({ state: cart, version: 0 }));
  const slug = () => page.evaluate(() => JSON.parse(localStorage.getItem("deligro-cart") ?? "{}").state?.restaurantSlug);
  await page.goto("/orders");
  const again = page.getByRole("button", { name: /again/i }).first();
  await again.click();
  await expect(page.getByText("Start a new basket?")).toBeVisible();
  await page.getByRole("button", { name: "Keep basket" }).click();
  expect(await slug()).toBe("pw-other-shop");
  await again.click();
  await page.getByRole("button", { name: "Start new" }).click();
  await expect.poll(slug).toBe(ids().slug);
});

test("shop board: Accept never counts from more than 20, and Cancelled shows the real total", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await open(browser, "vendor");
  await page.goto("/vendor");
  await sleep(65_000); // the old clock drifted while the board sat idle
  await place();
  const wait = page.getByRole("button", { name: /^Accept in \d+s/ }).first();
  await expect(wait).toBeVisible({ timeout: 40_000 });
  expect(Number(/\d+/.exec(await wait.innerText())![0])).toBeLessThanOrEqual(20);
  const { count } = await db().from("orders").select("id", { count: "exact", head: true }).eq("restaurant_id", ids().restaurant).eq("status", "cancelled");
  expect(count!).toBeGreaterThan(6);
  await page.reload();
  // The figure under the "Cancelled" label at the top of the board.
  await expect(page.locator("body")).toContainText(new RegExp(`Cancelled${count}(?!\\d)`));
});

test("manager cash form asks for the rider before saving", async ({ browser }) => {
  const page = await open(browser, "manager");
  await page.goto("/manager/cash");
  const before = await db().from("cash_handovers").select("*", { count: "exact", head: true });
  await page.getByPlaceholder("0").first().fill("5");
  await page.getByRole("button", { name: "Record handover" }).click();
  await expect(page.getByText("Pick the rider who handed over the cash.")).toBeVisible();
  const after = await db().from("cash_handovers").select("*", { count: "exact", head: true });
  expect(after.count).toBe(before.count);
});

test("admin shop form names a wrong IFSC and keeps what was typed", async ({ browser }) => {
  const page = await open(browser, "admin");
  await page.goto(`/admin/vendors/${ids().restaurant}/edit`);
  const ifsc = page.locator("[name=bankIfsc]");
  // Required, and the test shop has none: the browser would stop on it first.
  await page.locator("[name=ownerEmail]").fill("pw-test@example.com");
  await ifsc.fill("BAD1");
  await page.getByRole("button", { name: /^save/i }).last().click();
  await expect(page.getByText(/That IFSC doesn.t look right/).first()).toBeVisible();
  await expect(ifsc).toHaveValue("BAD1");
  const { data } = await db().from("restaurants").select("*").eq("id", ids().restaurant).single();
  expect(JSON.stringify(data)).not.toContain("BAD1");
});

test("rider website: decline, one order's wallet change, and the right cash at the end", async ({ browser }) => {
  test.setTimeout(240_000);
  riderUsed = true;
  await ok(await c.rider.post("/api/rider/status", { data: { action: "online" } }));
  await ok(await c.rider.post("/api/rider/location", { data: SHOP }));
  const first = await place();
  await accept(first);
  const page = await open(browser, "rider", PHONE);
  // The location question comes up by itself; a rider would answer it first.
  const ask = page.getByRole("dialog", { name: "Enable delivery location" });
  await page.addLocatorHandler(ask, () => ask.getByRole("button", { name: "Not now" }).click());
  const code = (id: string) => id.slice(0, 8).toUpperCase();
  await expect(async () => {
    await page.goto("/driver");
    await expect(page.getByText(new RegExp(code(first))).first()).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60_000 });
  await expect(page.getByText(/full address after you accept/i).first()).toBeVisible();
  await expect(page.getByText(/no street address recorded/i)).toHaveCount(0);
  await page.getByRole("button", { name: "Decline" }).first().click();
  await page.getByRole("dialog", { name: /declining/i }).getByRole("button").filter({ hasText: /\w/ }).first().click();
  await expect(page.getByText(new RegExp(code(first)))).toHaveCount(0);
  await page.reload();
  await sleep(1500);
  await expect(page.getByText(new RegExp(code(first)))).toHaveCount(0);

  const id = await place();
  await accept(id);
  await expect.poll(async () => (await c.rider.post(`/api/rider/offers/${id}/accept`)).status(), { timeout: 60_000, intervals: [3000] }).toBe(200);
  const act = async (action: string, at: object = SHOP) =>
    ok(await c.rider.post(`/api/rider/deliveries/${id}/action`, { data: { action, actionId: randomUUID(), ...at } }));
  for (const a of ["arrive_pickup", "pickup", "start_trip"]) await act(a);
  await ok(await c.rider.post("/api/rider/location", { data: { lat: DROP.lat, lng: DROP.lng } }));
  await act("arrive_drop", { lat: DROP.lat, lng: DROP.lng });

  const buyer = await open(browser, "customer", PHONE);
  await buyer.goto(`/orders/${id}`);
  await buyer.getByRole("button", { name: /code/i }).first().click();
  const shown = buyer.getByText(/^\s*\d[\d\s]{5,}\s*$/).first();
  await expect(shown, "the customer's website shows a wallet code").toBeVisible();
  const walletCode = (await shown.innerText()).replace(/\D/g, "");

  await page.goto("/driver");
  await page.getByRole("button", { name: /wallet/i }).first().click();
  await page.getByPlaceholder(/^More than/).fill("300");
  await page.getByPlaceholder("6 digits").fill(walletCode);
  await page.getByRole("button", { name: "Add to wallet" }).last().click();
  const confirm = page.getByRole("button", { name: /confirm delivery/i }).first();
  await expect(confirm, "locked while the change is being added").toBeDisabled();
  await expect(confirm).toBeEnabled({ timeout: 40_000 });
  await confirm.click();
  const done = page.getByRole("status").filter({ hasText: "Delivery complete" });
  await expect(done).toBeVisible({ timeout: 40_000 });
  await expect(done, "all the cash received, not just the bill").toContainText("₹300");
});

test("a slow connection: the rider's board still updates and its buttons unlock", async ({ browser }) => {
  test.setTimeout(240_000);
  riderUsed = true;
  await ok(await c.rider.post("/api/rider/status", { data: { action: "online" } }));
  await ok(await c.rider.post("/api/rider/location", { data: SHOP }));
  const page = await open(browser, "rider", PHONE);
  const ask = page.getByRole("dialog", { name: "Enable delivery location" });
  await page.addLocatorHandler(ask, () => ask.getByRole("button", { name: "Not now" }).click());
  await page.goto("/driver");
  // Every refresh now takes longer than the board's own 4-second timer.
  await page.route(/\/driver\?_rsc=/, async (route) => {
    await sleep(6000);
    await route.continue().catch(() => undefined);
  });
  const id = await place();
  await accept(id);
  const shown = page.getByText(new RegExp(id.slice(0, 8).toUpperCase()));
  await expect(shown.first(), "the new order appears by itself").toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Decline" }).first().click();
  await page.getByRole("dialog", { name: /declining/i }).getByRole("button").filter({ hasText: /\w/ }).first().click();
  await expect(shown, "the declined order goes").toHaveCount(0, { timeout: 45_000 });
});
