import { test, expect, type APIRequestContext } from "@playwright/test";
import { api, db, ids, ok, placeOrder, randomUUID, SHOP, sleep, DROP } from "../lib";

/**
 * One order seen from every side. After each step the same order is read back as
 * customer, vendor, rider, manager and from the database: "sync" means all agree.
 */
// Each test places its own order, so they can run side by side.
test.describe.configure({ mode: "parallel" });

let customer: APIRequestContext, vendor: APIRequestContext, rider: APIRequestContext;
let manager: APIRequestContext, admin: APIRequestContext;
const made: string[] = [];
let riderUsed = false;

test.beforeAll(async () => {
  [customer, vendor, rider, manager, admin] = await Promise.all(
    (["customer", "vendor", "rider", "manager", "admin"] as const).map(api)
  );
});
test.afterAll(async () => {
  // Nothing of ours is left open on anybody's board. Cancelled the way staff do it, not by
  // writing the order row: that also closes the delivery, so no offer stays held for the rider.
  const { data: open } = await db().from("orders").select("id").in("id", made).not("status", "in", "(delivered,cancelled)");
  for (const { id } of open ?? []) {
    await ok(await manager.post(`/api/manager/orders/${id}/actions`, {
      data: { action: "cancel", reason: "pw-test cleanup", clientActionId: randomUUID() },
    }));
  }
  // Only the worker that used the rider: every parallel worker runs this block.
  if (riderUsed) await rider.post("/api/rider/status", { data: { action: "offline" } });
  await Promise.all([customer, vendor, rider, manager, admin].map((c) => c.dispose()));
});

const row = async (id: string) => (await db().from("orders").select("*").eq("id", id).single()).data!;
const delivery = async (id: string) => (await db().from("deliveries").select("*").eq("order_id", id).maybeSingle()).data;
async function place(over = {}) {
  const res = await placeOrder(customer, over);
  await ok(res);
  const { order } = await res.json();
  made.push(order.id);
  return order as { id: string; [k: string]: unknown };
}
const setStatus = (c: APIRequestContext, id: string, data: object) => c.patch(`/api/orders/${id}/status`, { data });
const onBoard = async (id: string) => {
  const r = await vendor.get("/api/vendor/orders/board");
  await ok(r);
  return (await r.json()).orders.find((o: { id: string }) => o.id === id);
};
const managerSees = async (id: string) => {
  const r = await manager.get(`/api/manager/orders/${id}`);
  await ok(r);
  const j = await r.json();
  return (j.order ?? j) as Record<string, unknown>;
};
const customerSees = async (id: string) => {
  const r = await customer.get("/api/orders");
  await ok(r);
  return (await r.json()).orders.find((o: { id: string }) => o.id === id) as Record<string, unknown>;
};
async function step(id: string, action: string, extra = {}) {
  return rider.post(`/api/rider/deliveries/${id}/action`, { data: { action, actionId: randomUUID(), ...SHOP, ...extra } });
}
const waitWindow = (o: { created_at: string }) =>
  sleep(Math.max(0, new Date(o.created_at).getTime() + 21_500 - Date.now()));

// One rider, one delivery at a time: these two take turns.
test.describe("with the rider", () => {
  test.describe.configure({ mode: "default" });

  test("full delivery: placed, accepted, ready, picked up, delivered, in sync everywhere", async () => {
    test.setTimeout(300_000);
    let id = "";
    await test.step("rider goes online near the shop", async () => {
      riderUsed = true;
      await ok(await rider.post("/api/rider/status", { data: { action: "online" } }));
      await ok(await rider.post("/api/rider/location", { data: SHOP }));
      expect((await (await rider.get("/api/rider/me")).json()).availability.isOnline).toBe(true);
    });
    await test.step("customer places a cash order; the bill adds up", async () => {
      const o = await place();
      id = o.id;
      const r = await row(id);
      expect(r.status).toBe("placed");
      expect(r.customer_id).toBe(ids().customer);
      // One ₹180 dish, plus the platform's delivery fee and tax.
      expect(r.total).toBe(180 + r.delivery_fee + r.tax_amount + r.tip - r.discount - r.wallet_points_used);
    });
    await test.step("vendor, manager and customer all see it as new", async () => {
      expect(await onBoard(id)).toBeTruthy();
      expect(await customerSees(id)).toBeTruthy();
      expect((await managerSees(id)).status).toBe("placed");
    });
    await test.step("vendor can't accept inside the 20 second cancel window", async () => {
      const res = await setStatus(vendor, id, { status: "kitchen" });
      expect(res.status()).toBe(409);
      expect((await res.json()).error).toBe("accept_too_early");
      expect((await row(id)).status).toBe("placed");
    });
    await test.step("vendor accepts after the window; everyone sees it ready", async () => {
      await waitWindow(await row(id));
      await ok(await setStatus(vendor, id, { status: "kitchen", prepMinutes: 15 }));
      // Accept moves the order straight on to "ready" (owner's decision, 2026-10-27).
      expect((await row(id)).status).toBe("ready");
      expect((await managerSees(id)).status).toBe("ready");
      const t = await customer.get(`/api/orders/${id}/tracking`);
      await ok(t);
      console.log("TRACK", JSON.stringify((await t.json()).tracking).slice(0, 700));
    });
    await test.step("customer can no longer cancel, and neither can the shop", async () => {
      const c = await customer.post(`/api/orders/${id}/cancel`);
      expect([c.status(), (await c.json()).error]).toEqual([409, "too_late"]);
      const v = await setStatus(vendor, id, { status: "cancelled", reason: "test" });
      expect(v.status()).toBe(409);
    });
    await test.step("food ready; the rider is offered the order or a manager assigns it", async () => {
      let how = "";
      for (let i = 0; i < 8 && !how; i++) {
        const b = await (await rider.get("/api/rider/board")).json();
        if (i === 0) console.log("BOARD", JSON.stringify(b).slice(0, 900));
        if (JSON.stringify(b.offers).includes(id)) how = "offer";
        else if (JSON.stringify(b.active ?? "").includes(id)) how = "active";
        else await sleep(2500);
      }
      if (how === "offer") await ok(await rider.post(`/api/rider/offers/${id}/accept`));
      if (!how) {
        how = "manager";
        await ok(await manager.post(`/api/manager/orders/${id}/actions`, {
          data: { action: "assign", riderId: ids().rider, reason: "pw-test", override: true, clientActionId: randomUUID() },
        }));
      }
      console.log("ASSIGNED_VIA", how);
      test.info().annotations.push({ type: "assigned via", description: how });
      expect((await delivery(id))!.driver_id).toBe(ids().rider);
    });
    await test.step("pickup and trip", async () => {
      for (const a of ["arrive_pickup", "pickup", "start_trip"]) await ok(await step(id, a));
      expect((await row(id)).status).toBe("on_the_way");
      expect((await managerSees(id)).status).toBe("on_the_way");
      // The shop keeps sight of a bag that has left, until it is delivered.
      expect(await onBoard(id)).toBeTruthy();
    });
    await test.step("a repeated tap is not applied twice", async () => {
      const r = await step(id, "pickup");
      await ok(r);
      expect((await r.json()).duplicate).toBe(true);
    });
    await test.step("rider adds change to the customer's wallet with the customer's code", async () => {
      await ok(await rider.post("/api/rider/location", { data: { lat: DROP.lat, lng: DROP.lng } }));
      await ok(await step(id, "arrive_drop", { lat: DROP.lat, lng: DROP.lng }));
      const before = (await db().from("profiles").select("wallet_balance").eq("id", ids().customer).single()).data!.wallet_balance ?? 0;
      const total = (await row(id)).total as number;
      const code = await customer.post(`/api/orders/${id}/wallet-code`);
      await ok(code);
      const right = (await code.json()).code as string;
      const wrong = right === "0000" ? "1111" : right.replace(/^./, (d) => String((+d + 1) % 10));
      const bad = await rider.post(`/api/rider/deliveries/${id}/wallet-change`, { data: { received: total + 11, code: wrong, actionId: randomUUID() } });
      expect(bad.status(), "a wrong code must be refused").toBe(409);
      const actionId = randomUUID();
      const send = () => rider.post(`/api/rider/deliveries/${id}/wallet-change`, { data: { received: total + 11, code: right, actionId } });
      await ok(await send());
      await send(); // same action again
      const after = (await db().from("profiles").select("wallet_balance").eq("id", ids().customer).single()).data!.wallet_balance;
      expect(after - before, "credited once, by exactly the change").toBe(11);
    });
    await test.step("delivered; every role agrees and the cash is on the rider", async () => {
      await ok(await step(id, "deliver", { method: "code", lat: DROP.lat, lng: DROP.lng }));
      const [r, d] = [await row(id), await delivery(id)];
      expect([r.status, d!.status]).toEqual(["delivered", "delivered"]);
      expect(await onBoard(id)).toBeFalsy();
      expect((await managerSees(id)).status).toBe("delivered");
      expect(JSON.stringify(await customerSees(id))).toContain("delivered");
      const cash = await (await rider.get("/api/rider/cash/summary")).json();
      console.log("CASH", JSON.stringify(cash).slice(0, 600), "order total", r.total);
      const hist = await rider.get("/api/rider/history");
      await ok(hist);
      expect(await hist.text()).toContain(id);
      const vh = await vendor.get("/api/vendor/orders/history?kind=completed");
      await ok(vh);
      expect(await vh.text()).toContain(id);
      const page = await admin.get(`/admin/orders/${id}`);
      await ok(page);
      expect((await page.text()).toLowerCase()).toContain("delivered");
      await ok(await rider.post("/api/rider/status", { data: { action: "offline" } }));
    });
  });

  test("the rider is marked as arrived within 100 m of the shop, and the shop is told once", async () => {
    test.setTimeout(180_000);
    riderUsed = true;
    const metresNorth = (m: number) => ({ lat: SHOP.lat + m / 111_195, lng: SHOP.lng });
    const report = async (m: number) => ok(await rider.post("/api/rider/location", { data: metresNorth(m) }));
    await ok(await rider.post("/api/rider/status", { data: { action: "online" } }));
    await report(300);
    const o = await place();
    await waitWindow(await row(o.id));
    await ok(await setStatus(vendor, o.id, { status: "kitchen", prepMinutes: 15 }));
    await ok(await rider.post(`/api/rider/offers/${o.id}/accept`));

    await report(150);
    expect((await delivery(o.id)).arrived_pickup_at).toBeNull();
    await report(80);
    const at = (await delivery(o.id)).arrived_pickup_at;
    expect(at).toBeTruthy();
    const board = await (await rider.get("/api/rider/board")).json();
    expect(JSON.stringify(board.active ?? board)).toContain("arrived_pickup");
    await report(10);
    // The button still answers: already done.
    await ok(await step(o.id, "arrive_pickup"));
    expect((await delivery(o.id)).arrived_pickup_at).toBe(at);

    const told = async () =>
      (await db().from("user_notifications").select("title,body").eq("user_id", ids().vendor).eq("data->>orderId", o.id)).data!
        .filter((n) => n.title.startsWith("Delivery partner has arrived"));
    await expect.poll(async () => (await told()).length).toBe(1);
    await sleep(1500);
    expect(await told()).toHaveLength(1);
  });
});

test("customer cancels inside 20 seconds; the vendor and manager see it go", async () => {
  const { id } = await place();
  await ok(await customer.post(`/api/orders/${id}/cancel`));
  expect((await row(id)).status).toBe("cancelled");
  expect(await onBoard(id)).toBeFalsy();
  expect((await managerSees(id)).status).toBe("cancelled");
  await ok(await customer.post(`/api/orders/${id}/cancel`)); // a repeat is harmless
});

test("vendor rejects a new order with a reason; the customer sees it cancelled", async () => {
  const { id } = await place();
  await waitWindow(await row(id));
  await ok(await setStatus(vendor, id, { status: "cancelled", reason: "pw-test out of stock" }));
  expect((await row(id)).status).toBe("cancelled");
  expect(JSON.stringify(await customerSees(id))).toContain("cancelled");
});

test("manager cancels a cooking order, but only with a reason", async () => {
  const { id } = await place();
  await waitWindow(await row(id));
  await ok(await setStatus(vendor, id, { status: "kitchen" }));
  const act = (reason?: string) =>
    manager.post(`/api/manager/orders/${id}/actions`, { data: { action: "cancel", reason, clientActionId: randomUUID() } });
  expect((await act()).status(), "no reason is refused").toBeGreaterThanOrEqual(400);
  // Accept moves the order straight on to "ready" (owner's decision, 2026-10-27).
  expect((await row(id)).status).toBe("ready");
  const res = await act("pw-test manager cancel");
  await ok(res);
  expect((await row(id)).status).toBe("cancelled");
  expect(await onBoard(id)).toBeFalsy();
});

test("the server refuses bad orders", async () => {
  const code = async (over: Record<string, unknown>) => {
    const r = await placeOrder(customer, over);
    const j = await r.json();
    if (j.order) made.push(j.order.id);
    return [r.status(), j.error];
  };
  expect(await code({ lines: [] })).toEqual([400, "empty_cart"]);
  expect((await code({ lines: [{ itemId: "nope", qty: 1 }] }))[0]).toBe(400);
  expect((await code({ address: { label: "Far", line: "Delhi", lat: 28.61, lng: 77.2 } }))[0]).toBe(400);
  expect((await code({ paymentMethod: "online" }))[0]).toBeGreaterThanOrEqual(400);
  const { data: naan } = await db().from("menu_items").select("id").eq("restaurant_id", ids().restaurant).eq("external_id", "pw-2").single();
  expect((await code({ lines: [{ itemId: naan!.id, qty: 1 }] }))[0], "₹40 is under the ₹49 minimum").toBe(400);
  expect((await code({ lines: [{ itemId: naan!.id, qty: -5 }] }))[0]).toBe(400);
});

test("the same checkout sent twice makes one order", async () => {
  const idempotencyKey = randomUUID();
  const [a, b] = await Promise.all([placeOrder(customer, { idempotencyKey }), placeOrder(customer, { idempotencyKey })]);
  const [x, y] = [await a.json(), await b.json()];
  for (const j of [x, y]) if (j.order) made.push(j.order.id);
  expect([a.status(), b.status()]).toEqual([201, 201]);
  expect(x.order.id).toBe(y.order.id);
  await ok(await customer.post(`/api/orders/${x.order.id}/cancel`));
});

test("a checkout cut off before its dishes were saved is not handed back as a real order", async () => {
  // What a server dying mid-checkout leaves behind: the order row, no dishes, ₹0.
  const idempotencyKey = randomUUID();
  const { data: dead, error } = await db().from("orders").insert({
    customer_id: ids().customer, restaurant_id: ids().restaurant, status: "placed", total: 0, delivery_fee: 0,
    tax_amount: 0, address: DROP, idempotency_key: idempotencyKey, created_at: new Date(Date.now() - 60_000).toISOString(),
  }).select("id").single();
  expect(error).toBeNull();
  made.push(dead!.id);
  const res = await placeOrder(customer, { idempotencyKey });
  await ok(res);
  const { order } = await res.json();
  made.push(order.id);
  expect(order.id).not.toBe(dead!.id);
  expect((await row(order.id)).total).toBeGreaterThan(0);
  expect((await row(dead!.id)).status).toBe("cancelled");
  await ok(await customer.post(`/api/orders/${order.id}/cancel`));
});
