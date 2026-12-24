import type { KitchenOrder } from "@/lib/roles-data";

/**
 * What one order is worth to the shop: its dishes, less a discount the shop itself
 * gave. Never the delivery charge, the tax, the tip or a discount Deligro paid for:
 * a shop is shown its own amount only (client, 2026-12-24). The same figure as
 * `orderFoodValue` in lib/settlements/math.ts, from the order's lines. A discount
 * with no recorded funder is the shop's, as on the settlement.
 *
 * Demo orders carry no breakdown; their `total` is the dishes.
 */
export function shopAmount(
  o: Pick<KitchenOrder, "total" | "itemsSubtotal" | "discount" | "discountFundedBy">
): number {
  if (o.itemsSubtotal === undefined) return o.total;
  const own = o.discountFundedBy === "platform" ? 0 : (o.discount ?? 0);
  return Math.max(0, Math.round(o.itemsSubtotal - own));
}
