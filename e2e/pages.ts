import { test, expect } from "@playwright/test";
import { stateFile, type RoleKey } from "./lib";

/** Open every page as its role: no error status, no crash, no broken hydration, no sideways scroll. */
export function sweep(role: RoleKey, paths: string[]) {
  test.use({ storageState: stateFile(role) });
  for (const path of paths) {
    test(`${role} ${path}`, async ({ page }) => {
      const problems: string[] = [];
      page.on("pageerror", (e) => problems.push(`crash: ${e.message.slice(0, 300)}`));
      page.on("console", (m) => {
        if (m.type() === "error") problems.push(`console: ${m.text().slice(0, 300)} @ ${m.location().url}`);
      });
      page.on("response", (r) => {
        if (r.status() >= 500) problems.push(`${r.status()} ${r.url()}`);
      });
      const res = await page.goto(path);
      expect(res!.status()).toBeLessThan(400);
      await page.waitForTimeout(2000);
      expect(new URL(page.url()).pathname, "stayed on the page").toBe(path);
      await page.screenshot({ path: `test-results/shots/${role}${path.replaceAll("/", "_")}.png` });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect.soft(over, "sideways scroll").toBeLessThanOrEqual(1);
      expect(problems).toEqual([]);
    });
  }
}
