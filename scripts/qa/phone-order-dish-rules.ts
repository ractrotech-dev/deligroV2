/**
 * Phone orders follow the same dish rules as an app order (final test 2026-12-21).
 * DB-free: checks phoneDishRefusal(), which mirrors guard_order_item_insert's
 * day / hours / stock checks in India time.
 *
 *   npx tsx --conditions=react-server scripts/qa/phone-order-dish-rules.ts
 */
import { phoneDishRefusal } from "../../src/lib/data-access/manager-phone-orders";

let failed = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = actual === expected;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `  (got ${String(actual)}, want ${String(expected)})`}`);
}

const dish = { id: "d", external_id: null, name: "Thali", price: 120, discount_price: null, available: true };
// 2026-12-21 is a Monday. 18:30 UTC = 00:00 IST Tuesday.
const mon10ist = new Date("2026-12-21T04:30:00Z"); // Mon 10:00 IST
const tue0030ist = new Date("2026-12-21T19:00:00Z"); // Tue 00:30 IST, still Monday in UTC

check("plain dish, any time → ok", phoneDishRefusal(dish, 2, mon10ist), null);
check("Monday-only dish on Monday 10:00 IST → ok", phoneDishRefusal({ ...dish, available_days: [1] }, 1, mon10ist), null);
check("Monday-only dish at Tue 00:30 IST (Mon in UTC) → refused", phoneDishRefusal({ ...dish, available_days: [1] }, 1, tue0030ist), "item_not_now");
check("lunch 11:00–15:00 at 10:00 → refused", phoneDishRefusal({ ...dish, available_from: "11:00:00", available_to: "15:00:00" }, 1, mon10ist), "item_not_now");
check("breakfast 07:00–11:00 at 10:00 → ok", phoneDishRefusal({ ...dish, available_from: "07:00:00", available_to: "11:00:00" }, 1, mon10ist), null);
check("late night 22:00–02:00 at 00:30 → ok", phoneDishRefusal({ ...dish, available_from: "22:00:00", available_to: "02:00:00" }, 1, tue0030ist), null);
check("late night 22:00–02:00 at 10:00 → refused", phoneDishRefusal({ ...dish, available_from: "22:00:00", available_to: "02:00:00" }, 1, mon10ist), "item_not_now");
check("same from/to means all day → ok", phoneDishRefusal({ ...dish, available_from: "09:00:00", available_to: "09:00:00" }, 1, mon10ist), null);
check("3 left, order 3 → ok", phoneDishRefusal({ ...dish, stock_qty: 3 }, 3, mon10ist), null);
check("3 left, order 4 → refused", phoneDishRefusal({ ...dish, stock_qty: 3 }, 4, mon10ist), "out_of_stock");
check("stock not tracked (null) → ok", phoneDishRefusal({ ...dish, stock_qty: null }, 50, mon10ist), null);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
