import { test, expect, request } from "@playwright/test";
import { api, BASE, type RoleKey } from "../lib";

/** Roles are the security boundary: every door is tried by everyone who must not open it. */
const doors: [string, RoleKey[]][] = [
  ["/api/vendor/orders/board", ["customer", "rider", "manager"]],
  ["/api/vendor/earnings", ["customer", "rider", "manager"]],
  ["/api/rider/board", ["customer", "vendor", "manager"]],
  ["/api/rider/cash/summary", ["customer", "vendor", "manager"]],
  ["/api/manager/orders", ["customer", "vendor", "rider"]],
  ["/api/manager/customers", ["customer", "vendor", "rider"]],
  ["/api/manager/finance/overview", ["customer", "vendor", "rider"]],
];
for (const [path, roles] of doors) {
  test(`${path} is shut to ${roles.join(", ")} and guests`, async () => {
    const guest = await request.newContext({ baseURL: BASE });
    expect(await guest.get(path).then((r) => r.status())).toBe(401);
    for (const r of roles) {
      const c = await api(r);
      expect(await c.get(path).then((x) => x.status()), r).toBe(403);
      await c.dispose();
    }
  });
}
for (const [portal, roles] of [
  ["admin", ["customer", "vendor", "rider", "manager"]],
  ["vendor", ["customer", "rider", "manager"]],
  ["driver", ["customer", "vendor", "manager"]],
  ["manager", ["customer", "vendor", "rider"]],
] as const) {
  test(`/${portal} turns away ${roles.join(", ")}`, async ({ browser }) => {
    for (const r of roles) {
      const ctx = await browser.newContext({ storageState: `e2e/.auth/${r}.json`, baseURL: BASE });
      const page = await ctx.newPage();
      await page.goto(`/${portal}`);
      await expect(page, r).toHaveURL(new RegExp(`/${portal}/login`), { timeout: 30_000 });
      await ctx.close();
    }
  });
}
