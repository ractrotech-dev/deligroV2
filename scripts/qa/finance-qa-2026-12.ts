/**
 * QA — finance audit 2026-12-21: regression checks for the money fixes made then.
 * DB-free. Usage: npx tsx scripts/qa/finance-qa-2026-12.ts
 *
 *  1. "Shops to pay" and the payout sheet read each order's discount and its funder,
 *     so a Deligro-funded coupon is added back (the statement already did).
 *  2. The payout sheet keeps a shop whose money sits in an unfinished payment.
 *  3. createOrder prices a dish-limited coupon from the basket's lines.
 *  4. The vendor Earnings screen reads a discount with no funder as the shop's (as the
 *     settlement does) and does not count the rider's tip as food sold.
 */
import { readFileSync } from "node:fs";
import { breakdownOrder, orderFoodValue } from "../../src/lib/settlements/math";

let fails = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "ok  " : "FAIL"} ${m}`);
  if (!c) fails++;
};
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const between = (src: string, start: string, end: string) => {
  const i = src.indexOf(start);
  return i < 0 ? "" : src.slice(i, src.indexOf(end, i + start.length));
};

// 1 ---------------------------------------------------------------------------
const settlements = read("src/lib/data-access/admin-settlements.ts");
const scan = between(settlements, "async function scanDeliveredOrders", "\n}\n");
ok(scan.length > 0, "scanDeliveredOrders exists");
ok(/selectOrders\(/.test(scan), "the queue's first page reads through selectOrders (discount columns, 0041 fallback)");
ok(/orderSelect\([\s\S]*ORDER_DISCOUNT_COLUMNS/.test(scan), "later pages ask for the discount columns too");
ok(!/payment_method, payment_status" : ""/.test(scan), "the old payment-only column list is gone");

// The arithmetic the queue now gets: ₹500 order, ₹100 Deligro-funded coupon, 10%.
const order = { total: 449, deliveryFee: 20, taxAmount: 29, tip: 0, discount: 100 };
const withFunder = breakdownOrder({ ...order, discountFundedBy: "platform", commissionPct: 10, paymentMethod: "cod", paymentStatus: "pending", approvedRefunds: 0 });
const withoutColumns = breakdownOrder({ ...order, discount: 0, discountFundedBy: null, commissionPct: 10, paymentMethod: "cod", paymentStatus: "pending", approvedRefunds: 0 });
ok(withFunder.foodGross === 500 && withFunder.vendorNet === 450, "a Deligro-funded ₹100 coupon is added back: food ₹500, shop gets ₹450");
ok(withoutColumns.vendorNet === 360, "(what the queue paid before the fix: ₹360, ₹90 short)");

// 2 ---------------------------------------------------------------------------
const sheet = between(settlements, "export async function listPayoutSheet", "\n}\n");
ok(/r\.netPayable > 0 \|\| r\.openDraftAmount > 0/.test(sheet), "the payout sheet keeps a shop with an unfinished payment");
ok(/unfinishedAmount: Math\.max\(0, Math\.round\(r\.openDraftAmount\)\)/.test(sheet), "and shows that amount apart from the new one");
const button = read("src/app/admin/settlements/payout-sheet-button.tsx");
ok(/unfinished: r\.unfinishedAmount/.test(button), "the Excel sheet has the unfinished-payment column");

// 3 ---------------------------------------------------------------------------
const orders = read("src/lib/data-access/orders.ts");
const coupon = between(orders, "const wantsCoupon = input.couponCode?.trim();", "const rules = await getVendorPaymentRules");
const priced = between(read("src/lib/data-access/coupons.ts"), "export async function evaluateCouponForBasket(", "\n}\n");
ok(/evaluateCouponForBasket\(/.test(coupon) && /preview\.error !== "no_eligible_items"/.test(priced) && /evaluateCoupon\(code, subtotal, restaurantId, items\)/.test(priced),
  "a dish-limited code is asked again with the basket's lines");
ok(/menuItemId: itemFor\(line\.itemId\)!\.id/.test(coupon) && /variantId: line\.variantId/.test(coupon) && /addonIds: line\.addonIds/.test(coupon),
  "the lines carry the dish uuid, the size and the add-ons");
const mig = read("supabase/migrations/0206_coupon_preview_prices_like_the_bill.sql");
ok(/discount_price >= mi\.price/.test(mig) && /menu_item_variants/.test(mig) && /menu_item_addons/.test(mig),
  "0206 prices preview lines like guard_order_item_insert (scripts/qa/sql/migration-0206.mjs runs it)");

// 4 ---------------------------------------------------------------------------
const earnings = read("src/lib/data-access/vendor-earnings.ts");
const shopValue = between(earnings, "function shopValue", "\n}\n");
ok(/discount_funded_by === "platform"/.test(shopValue) && !/=== "vendor"/.test(shopValue),
  "Earnings adds back only a discount recorded as Deligro's");
// The same rule as the settlement's food value, for a coupon with no funder.
const legacy = { total: 400, deliveryFee: 20, taxAmount: 20, tip: 0, discount: 50, discountFundedBy: null } as const;
ok(orderFoodValue(legacy) === 360, "settlement: a null-funded coupon is the shop's (food ₹360)");
ok(/value - fee - taxAmt - tipAmt/.test(earnings), "the items figure leaves out the rider's tip");
ok(/delivery_fee, tax_amount, tip, status, created_at/.test(earnings), "Earnings reads the tip");

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
