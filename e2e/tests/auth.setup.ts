import { mkdirSync } from "node:fs";
import { test as setup, expect } from "@playwright/test";
import { PASSWORD, PHONES, stateFile } from "../lib";

mkdirSync("e2e/.auth", { recursive: true });

setup("customer signs in with OTP (dev code, no SMS)", async ({ page }) => {
  await page.goto("/login");
  await page.getByPlaceholder("Mobile number").fill(PHONES.customer);
  const reply = page.waitForResponse("**/api/auth/otp/request");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const body = await (await reply).json();
  expect(body.devMode, "server must run without RENFLAIR_API_KEY").toBe(true);
  await page.getByLabel("Enter 6-digit OTP").fill(body.devCode);
  await page.getByRole("button", { name: /Verify/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 45_000 });
  const me = await (await page.request.get("/api/me")).json();
  expect(me.role).toBe("customer");
  await page.context().storageState({ path: stateFile("customer") });
});

for (const [role, portal, dbRole] of [
  ["vendor", "vendor", "restaurant"],
  ["rider", "driver", "driver"],
  ["manager", "manager", "manager"],
  ["admin", "admin", "admin"],
] as const) {
  setup(`${role} signs in with mobile and password`, async ({ page }) => {
    await page.goto(`/${portal}/login`);
    await page.getByLabel("Email address or mobile number").fill(PHONES[role]);
    await page.getByPlaceholder("Password").fill(PASSWORD);
    await page.getByRole("button", { name: /^Sign in to/ }).click();
    await page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 45_000 });
    const me = await (await page.request.get("/api/me")).json();
    expect(me.role).toBe(dbRole);
    await page.context().storageState({ path: stateFile(role) });
  });
}
