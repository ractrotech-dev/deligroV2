/**
 * Put the test shop and accounts away. Dry run unless called with --yes.
 *
 *   npx tsx e2e/cleanup.mts [--yes]
 *
 * Touches only the accounts and the shop named in e2e/.e2e-ids.json. Nothing is deleted:
 * orders, wallet entries, cash records and audit rows are money history. Open test orders
 * are cancelled in the database, so run it with no test run in progress. `seed.mts` undoes it.
 */
import { createRequire } from "node:module";
const { db, ids } = createRequire(import.meta.url)("./lib.ts") as typeof import("./lib");

const yes = process.argv.includes("--yes");
const a = db();
const i = ids();
const must = <T,>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

const shop = must(await a.from("restaurants").select("name,is_open,approved").eq("id", i.restaurant).single())!;
if (!shop.name.startsWith("pw-test")) throw new Error(`Not a test shop: ${shop.name}`);
const people = [i.customer, i.vendor, i.rider, i.manager, i.admin];
for (const p of must(await a.from("profiles").select("id,full_name").in("id", people))!)
  if (!p.full_name?.startsWith("pw-test")) throw new Error(`Not a test account: ${p.id}`);

const open = must(
  await a.from("orders").select("id").eq("restaurant_id", i.restaurant).eq("customer_id", i.customer).not("status", "in", "(delivered,cancelled)")
)!.map((o) => o.id as string);

console.log(`${shop.name}: open=${shop.is_open} approved=${shop.approved}; ${open.length} open test orders; ${people.length} accounts`);
if (!yes) {
  console.log("Dry run. Add --yes to cancel those orders, hide the shop, take the rider offline and ban the logins.");
  process.exit(0);
}
if (open.length) {
  must(await a.from("orders").update({ status: "cancelled", cancelled_by: "admin", cancellation_reason: "pw-test cleanup" }).in("id", open));
  must(await a.from("deliveries").update({ status: "cancelled" }).in("order_id", open).neq("status", "delivered"));
}
must(await a.from("restaurants").update({ is_open: false, approved: false }).eq("id", i.restaurant));
must(await a.from("rider_status").update({ is_online: false }).eq("driver_id", i.rider));
for (const id of people) {
  const { error } = await a.auth.admin.updateUserById(id, { ban_duration: "87600h" });
  if (error) throw error;
}
console.log("Done. Run e2e/seed.mts to use them again.");
