/**
 * QA — the payout sheet is admin only and agrees with "Shops to pay".
 * Usage: npx tsx scripts/qa/payout-sheet.ts
 */
import { readFileSync } from "node:fs";

let fails = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "ok  " : "FAIL"} ${m}`);
  if (!c) fails++;
};
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

const actions = read("src/app/admin/settlements/actions.ts");
const fn = actions.slice(actions.indexOf("export async function payoutSheetAction"));
ok(/^export async function payoutSheetAction[\s\S]{0,200}const admin = await requireRole\("admin"\);/.test(fn), "starts with an admin check (it carries bank account numbers)");
ok(/rateLimit\(`payout-sheet:\$\{admin\.id\}`/.test(fn), "rate limited");

const data = read("src/lib/data-access/admin-settlements.ts");
const sheet = data.slice(data.indexOf("export async function listPayoutSheet"));
ok(/await listVendorSettlementQueue\(\)/.test(sheet), "built from the same queue as Shops to pay");
ok(/r\.netPayable > 0/.test(sheet), "only shops owed money");
ok(/amount: Math\.max\(0, Math\.round\(r\.netPayable\)\)/.test(sheet), "whole rupees, the screen's figure");
// QA 2026-12-21: a shop whose orders are all in an unfinished payment stays on the sheet.
ok(/r\.netPayable > 0 \|\| r\.openDraftAmount > 0/.test(sheet), "a shop with an unfinished payment is not dropped");
ok(/unfinishedAmount: Math\.max\(0, Math\.round\(r\.openDraftAmount\)\)/.test(sheet), "the unfinished amount rides along, apart from the new amount");

const button = read("src/app/admin/settlements/payout-sheet-button.tsx");
ok(/NOT ON FILE/.test(button), "a shop with no bank or UPI is flagged, not left blank");
ok(/label: "In unfinished payment \(₹\)"/.test(button), "the sheet shows money already in an unfinished payment");
ok(read("src/app/admin/settlements/page.tsx").includes("actions={<PayoutSheetButton />}"), "offered on Settlements");

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
