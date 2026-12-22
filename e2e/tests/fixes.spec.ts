import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { api, db, ids, ok, placeOrder, randomUUID, sleep, stateFile, type RoleKey } from "../lib";

/** Checks for the main bugs found in the five-role test of 2026-12-22, so they do not come back unseen. */
test.describe.configure({ mode: "parallel" });

const c = {} as Record<RoleKey, APIRequestContext>;
const made: string[] = [];
test.beforeAll(async () => {
  for (const r of ["customer", "vendor", "rider", "manager", "admin"] as const) c[r] = await api(r);
});
test.afterAll(async () => {
  const { data } = await db().from("orders").select("id").in("id", made).not("status", "in", "(delivered,cancelled)");
  for (const { id } of data ?? []) await staff(id, { action: "cancel", reason: "pw-test cleanup" });
  await Promise.all(Object.values(c).map((x) => x.dispose()));
});

const staff = (id: string, data: object) =>
  c.manager.post(`/api/manager/orders/${id}/actions`, { data: { clientActionId: randomUUID(), ...data } });
const row = async (id: string) => (await db().from("orders").select("*").eq("id", id).single()).data!;
const code = (id: string) => id.slice(0, 8).toUpperCase();
async function place(over = {}) {
  const res = await placeOrder(c.customer, over);
  await ok(res);
  const id = (await res.json()).order.id as string;
  made.push(id);
  return id;
}
const afterWindow = async (id: string) =>
  sleep(Math.max(0, new Date((await row(id)).created_at).getTime() + 21_500 - Date.now()));

const signedIn = (role: RoleKey, name: string, fn: (page: Page, errors: string[]) => Promise<void>, size = { width: 1440, height: 900 }) =>
  test(name, async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: stateFile(role), viewport: size });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 300)));
    page.on("console", (m) => m.type() === "error" && /hydrat|#4\d\d/i.test(m.text()) && errors.push(m.text().slice(0, 300)));
    try {
      await fn(page, errors);
      expect(errors).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
const PHONE = { width: 390, height: 844 };

for (const [name, size] of [["phone", PHONE], ["desktop", { width: 1440, height: 900 }]] as const) {
  signedIn("customer", `tracking page has content and Cancel is in view (${name})`, async (page) => {
    const id = await place();
    await page.goto(`/orders/${id}`);
    const cancel = page.getByRole("button", { name: /cancel/i }).first();
    await expect(cancel).toBeInViewport({ ratio: 0.9 });
    await expect(page.getByText(code(id)).first()).toBeAttached();
    await page.screenshot({ path: `test-results/shots/fix-tracking-${name}.png` });
    if (name === "desktop") return;
    await cancel.click();
    const sure = page.getByRole("button", { name: /yes|cancel order|cancel it/i });
    await sleep(700);
    if ((await row(id)).status !== "cancelled" && (await sure.count())) await sure.last().click();
    await expect.poll(async () => (await row(id)).status).toBe("cancelled");
    await expect(page.getByText(/pay .*cash/i)).toHaveCount(0);
  }, size);
}

signedIn("customer", "a rejection shows on the open tracking page, with the shop's reason", async (page) => {
  const id = await place();
  await page.goto(`/orders/${id}`);
  await ok(await c.vendor.patch(`/api/orders/${id}/status`, { data: { status: "cancelled", reason: "pw-test out of paneer" } }));
  await expect(page.getByText(/out of paneer/)).toBeVisible({ timeout: 45_000 });
}, PHONE);

signedIn("customer", "two live orders are both listed on Orders and on Home", async (page) => {
  const [a, b] = [await place(), await place()];
  for (const path of ["/orders", "/"]) {
    await page.goto(path);
    for (const id of [a, b]) await expect(page.locator(`a[href*="${id}"]`).first(), `${path} ${id}`).toBeVisible();
    await page.screenshot({ path: `test-results/shots/fix-two${path.replace("/", "_")}.png` });
  }
}, PHONE);

signedIn("customer", "Home has no banner that leads to a missing shop", async (page) => {
  await page.goto("/");
  await expect(page.getByText(/burger republic/i)).toHaveCount(0);
}, PHONE);

test("a dish can't be priced at ₹0", async () => {
  const { data } = await db().from("menu_items").select("id,price").eq("external_id", "pw-1").eq("restaurant_id", ids().restaurant).single();
  const edit = await c.vendor.patch(`/api/vendor/menu/${data!.id}`, { data: { price: 0 } });
  expect([edit.status(), (await edit.json()).error]).toEqual([400, "invalid_price"]);
  const make = await c.vendor.post("/api/vendor/menu", { data: { name: "pw-test free dish", price: 0, veg: true, category: "Test" } });
  expect(make.status()).toBe(400);
  const { data: now } = await db().from("menu_items").select("price").eq("id", data!.id).single();
  expect(now!.price).toBe(data!.price);
});

test("a stale staff move is refused at once, and a repeat is not applied twice", async () => {
  const id = await place();
  await afterWindow(id);
  const move = { action: "advance", expected: "placed", reason: "pw-test", clientActionId: randomUUID() };
  await ok(await staff(id, move));
  const after = (await row(id)).status;
  await ok(await staff(id, move));
  expect((await row(id)).status).toBe(after);
  const t = Date.now();
  const stale = await staff(id, { ...move, clientActionId: randomUUID() });
  expect(stale.status()).toBe(409);
  expect(Date.now() - t).toBeLessThan(10_000);
});

test("bad input to the manager API is a 400, not a crash", async () => {
  const get = async (p: string) => (await c.manager.get(p)).status();
  expect(await get("/api/manager/alerts?from=0001-01-01&to=9999-12-31")).toBe(400);
  expect(await get("/api/manager/tickets?from=0001-01-01&to=9999-12-31")).toBe(400);
  expect(await get("/api/manager/offers?q=%00")).toBe(400);
  expect((await staff(randomUUID(), { action: "toString", reason: "pw-test" })).status()).toBe(400);
});

signedIn("manager", "the web board can cancel an order, only with a reason", async (page) => {
  const id = await place();
  await page.goto("/manager");
  await page.getByRole("button", { name: new RegExp(`Cancel order .*${code(id)}`, "i") }).click();
  const go = page.getByRole("button", { name: "Cancel this order" });
  await expect(go).toBeDisabled();
  await page.getByLabel(new RegExp(`Reason for cancelling .*${code(id)}`, "i")).fill("pw-test web cancel");
  await go.click();
  await expect.poll(async () => (await row(id)).status).toBe("cancelled");
});

signedIn("admin", "an admin move waits for the cancel window, needs a reason, and is audited", async (page) => {
  const id = await place();
  await page.goto(`/admin/orders/${id}`);
  const move = page.getByRole("button", { name: "Move", exact: true });
  await page.getByLabel("Move this order to").selectOption({ index: 1 });
  await expect(move).toBeDisabled();
  await page.locator("#move-reason").fill("pw-test admin move");
  await move.click();
  await sleep(2500);
  if (Date.now() - new Date((await row(id)).created_at).getTime() < 19_000) expect((await row(id)).status).toBe("placed");
  await afterWindow(id);
  await page.reload();
  await page.getByLabel("Move this order to").selectOption({ index: 1 });
  await page.locator("#move-reason").fill("pw-test admin move");
  await move.click();
  await expect.poll(async () => (await row(id)).status).not.toBe("placed");
  const { data } = await db().from("ops_audit_log").select("*").eq("entity_id", id);
  expect(JSON.stringify(data)).toContain("pw-test admin move");
});

signedIn("admin", "a cash order with no rider can't be marked Delivered", async (page) => {
  const id = await place();
  await afterWindow(id);
  await page.goto(`/admin/orders/${id}`);
  await page.getByLabel("Move this order to").selectOption({ label: "Delivered" });
  await page.locator("#move-reason").fill("pw-test admin move");
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByText(/assign a rider first/i)).toBeVisible();
  expect((await row(id)).status).not.toBe("delivered");
});

signedIn("admin", "a cancelled order says who and why; a bad settlement id is a not-found page", async (page) => {
  const id = await place();
  await ok(await c.vendor.patch(`/api/orders/${id}/status`, { data: { status: "cancelled", reason: "pw-test gas is out" } }));
  await page.goto(`/admin/orders/${id}`);
  await expect(page.getByText(/gas is out/).first()).toBeVisible();
  await expect(page.getByText(/cancelled by .*shop|cancelled by .*vendor|cancelled by .*restaurant/i).first()).toBeVisible();
  await page.goto("/admin/settlements/abc");
  await expect(page.getByText(/not found|doesn.t exist|couldn.t find/i).first()).toBeVisible();
});

test("a rider carrying one order can't accept a second", async () => {
  test.setTimeout(150_000);
  await ok(await c.rider.post("/api/rider/status", { data: { action: "online" } }));
  await ok(await c.rider.post("/api/rider/location", { data: { lat: 21.7165, lng: 81.534 } }));
  const [a, b] = [await place({ instructions: "pw-secret-note" }), await place()];
  await afterWindow(b);
  for (const id of [a, b]) await ok(await c.vendor.patch(`/api/orders/${id}/status`, { data: { status: "kitchen", prepMinutes: 15 } }));
  await expect.poll(async () => (await c.rider.post(`/api/rider/offers/${a}/accept`)).status(), { timeout: 60_000, intervals: [3000] }).toBe(200);
  const second = await c.rider.post(`/api/rider/offers/${b}/accept`);
  expect([second.status(), (await second.json()).error]).toEqual([409, "active_delivery"]);
  const page = await c.rider.get("/driver");
  expect(await page.text()).toContain("pw-secret-note");
});
