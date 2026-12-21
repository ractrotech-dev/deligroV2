// Proves migration 0206 on the real migration chain: preview_coupon(code, shop, items)
// prices each line the way the bill does (guard_order_item_insert): the dish's
// discount price, a chosen size's price, plus add-ons. Before 0206 it used the list
// price, so a percent code limited to a dish on discount previewed a bigger discount
// than the bill gave, and a minimum order could pass the preview and fail the bill.
//
// Needs: npm i --no-save @electric-sql/pglite@0.2.17     Usage: node scripts/qa/sql/migration-0206.mjs
import { freshChain } from "./chain-lib.mjs";

let fails = 0;
const ok = (c, m, extra = "") => {
  if (c) console.log(`ok   ${m}`);
  else {
    fails++;
    console.log(`FAIL ${m}${extra ? " — " + extra : ""}`);
  }
};

const { db, err } = await freshChain();
if (err) {
  console.log(`FAIL the migration chain does not apply: ${err}`);
  process.exit(1);
}

const uuid = (n) => `00000000-0000-4000-8000-0000000206${String(n).padStart(2, "0")}`;
const [CUST, VEND, SHOP, DISH, SIZED, PLAIN, SMALL, LARGE, GROUP, CHEESE] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(uuid);

await db.exec(`select set_config('test.jwt','{"role":"service_role"}',false);`);
await db.exec(`
  insert into auth.users (id, email) values ('${CUST}', 'c@x.test'), ('${VEND}', 'v@x.test');
  insert into public.profiles (id, role, full_name) values ('${CUST}','customer','C'), ('${VEND}','restaurant','V')
    on conflict (id) do update set role = excluded.role;
  insert into public.restaurants (id, slug, name, owner_id, approved, is_open, lat, lng)
    values ('${SHOP}', 'coupon-shop', 'Coupon Shop', '${VEND}', true, true, 21.71, 81.53);
  -- On discount: list 200, charged 150.
  insert into public.menu_items (id, restaurant_id, name, price, discount_price, available)
    values ('${DISH}', '${SHOP}', 'Discounted', 200, 150, true),
           ('${SIZED}', '${SHOP}', 'Sized', 100, null, true),
           ('${PLAIN}', '${SHOP}', 'Plain', 80, null, true);
  insert into public.menu_item_variants (id, menu_item_id, name, price) values
    ('${SMALL}', '${SIZED}', 'Small', 100), ('${LARGE}', '${SIZED}', 'Large', 160);
  insert into public.menu_item_addon_groups (id, menu_item_id, name, min_select, max_select)
    values ('${GROUP}', '${SIZED}', 'Extras', 0, 2);
  insert into public.menu_item_addons (id, group_id, name, price) values ('${CHEESE}', '${GROUP}', 'Cheese', 20);
  delete from public.coupons;
  insert into public.coupons (code, kind, value, min_order, active) values
    ('DISH10', 'percent', 10, 0, true),
    ('SIZE10', 'percent', 10, 0, true),
    ('MIN320', 'flat', 50, 320, true),
    ('ALL10',  'percent', 10, 0, true);
  insert into public.coupon_items (code, menu_item_id) values ('DISH10', '${DISH}'), ('SIZE10', '${SIZED}');
`);
await db.exec(`select set_config('test.jwt','',false);`);

async function preview(code, items) {
  const claims = { role: "authenticated", sub: CUST };
  await db.exec(`reset role; select set_config('test.uid','${CUST}',false); select set_config('test.jwt','${JSON.stringify(claims)}',false); set role authenticated;`);
  try {
    const r = await db.query(`select public.preview_coupon($1::text, $2::uuid, $3::jsonb) as res`, [code, SHOP, JSON.stringify(items)]);
    return r.rows[0].res;
  } catch (e) {
    return { ok: false, error: String(e.message) };
  } finally {
    await db.exec(`reset role; select set_config('test.uid','',false); select set_config('test.jwt','',false);`);
  }
}

// 2 × the discounted dish: the bill charges 2 × 150 = 300, so 10% is 30 (not 40).
let r = await preview("DISH10", [{ menuItemId: DISH, qty: 2 }]);
ok(r.ok === true && r.discount === 30, "a dish on discount is priced at its discount price (10% of 300 = 30)", JSON.stringify(r));

// Large (160) + cheese (20): the bill charges 180, so 10% is 18 (not 10% of the dish's 100).
r = await preview("SIZE10", [{ menuItemId: SIZED, qty: 1, variantId: LARGE, addonIds: [CHEESE] }]);
ok(r.ok === true && r.discount === 18, "a chosen size replaces the dish's price and add-ons add on (10% of 180 = 18)", JSON.stringify(r));

// An old caller sending only id and qty still gets the effective price.
r = await preview("ALL10", [{ menuItemId: DISH, qty: 1 }, { menuItemId: PLAIN, qty: 1 }]);
ok(r.ok === true && r.discount === 23, "a line with no options is priced at the effective price (10% of 230 = 23)", JSON.stringify(r));

// The minimum order is judged on what the bill will charge: 300, under 320.
r = await preview("MIN320", [{ menuItemId: DISH, qty: 2 }]);
ok(r.ok === false && r.error === "min_order", "the minimum order is checked against the bill's subtotal, not list prices", JSON.stringify(r));

// A dish-limited code with none of its dishes in the basket is still refused.
r = await preview("DISH10", [{ menuItemId: PLAIN, qty: 3 }]);
ok(r.ok === false && r.error === "no_eligible_items", "a dish-limited code with none of its dishes is refused", JSON.stringify(r));

// A size id from another dish is ignored, not priced.
r = await preview("ALL10", [{ menuItemId: PLAIN, qty: 1, variantId: LARGE }]);
ok(r.ok === true && r.discount === 8, "another dish's size is ignored (10% of 80 = 8)", JSON.stringify(r));

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
