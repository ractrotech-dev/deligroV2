/**
 * The basket a coupon preview may be priced against (0161). Pure.
 *
 * A line names its dish the way the cart does: the menu item's `external_id`,
 * or its uuid for a dish the vendor added. The route resolves both to uuids
 * for the shop before pricing (see `resolveBasket`).
 *
 * A line may also carry the chosen size and add-ons, ids only. The bill charges
 * them, so a preview that ignored them showed the wrong discount. Optional: apps
 * already installed send only the dish and the quantity.
 */
import { linePrice } from "@/lib/orders/order-options";
import { MAX_ADDONS_PER_LINE } from "@/lib/orders/validate-lines";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BasketLine {
  menuItemId: string;
  qty: number;
  variantId?: string | null;
  addonIds?: string[];
}

const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

/**
 * At most 100 lines of { menuItemId: 1–80 chars, qty: 1–50, variantId?: uuid,
 * addonIds?: up to 20 uuids }; anything else is refused.
 */
export function parseBasket(v: unknown): BasketLine[] | null {
  if (!Array.isArray(v) || v.length > 100) return null;
  const out: BasketLine[] = [];
  for (const line of v) {
    if (!line || typeof line !== "object") return null;
    const { menuItemId, qty, variantId, addonIds } = line as Record<string, unknown>;
    if (typeof menuItemId !== "string" || menuItemId.length < 1 || menuItemId.length > 80) return null;
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > 50) return null;
    if (variantId !== undefined && variantId !== null && !isUuid(variantId)) return null;
    if (addonIds !== undefined && addonIds !== null
      && !(Array.isArray(addonIds) && addonIds.length <= MAX_ADDONS_PER_LINE && addonIds.every(isUuid))) return null;
    out.push({
      menuItemId,
      qty,
      ...(isUuid(variantId) ? { variantId: variantId.toLowerCase() } : {}),
      ...(Array.isArray(addonIds) && addonIds.length ? { addonIds: (addonIds as string[]).map((a) => a.toLowerCase()) } : {}),
    });
  }
  return out;
}

/** Map each line's dish reference to the shop's menu item uuid; unknown dishes are dropped. */
export function resolveBasket(lines: BasketLine[], dishes: { id: string; external_id: string | null }[]): BasketLine[] {
  const byRef = new Map<string, string>();
  for (const d of dishes) {
    byRef.set(d.id.toLowerCase(), d.id);
    if (d.external_id) byRef.set(d.external_id, d.id);
  }
  return lines.flatMap((l) => {
    const id = byRef.get(UUID_RE.test(l.menuItemId) ? l.menuItemId.toLowerCase() : l.menuItemId);
    return id ? [{ ...l, menuItemId: id }] : [];
  });
}

/** A size or add-on as the database has it: whose it is, its price, and whether it is on sale. */
export interface PricedOption {
  price: number;
  menuItemId: string;
  available: boolean;
}

/**
 * The basket's food total at the shop's own prices, the way the bill adds it up
 * (`linePrice`), or null when a line names a size or add-on that is not on sale
 * for that dish. The order would refuse that line, so there is nothing true to
 * preview: pricing it without the option would show a discount nobody gets.
 * Lines whose dish is sold out are left out, as preview_coupon leaves them out.
 */
export function basketSubtotal(
  lines: BasketLine[],
  dishes: { id: string; price: number; discount_price: number | null; available: boolean }[],
  options: { variants: Map<string, PricedOption>; addons: Map<string, PricedOption> },
): number | null {
  const byId = new Map(dishes.map((d) => [d.id, d]));
  let sum = 0;
  for (const l of lines) {
    const dish = byId.get(l.menuItemId);
    if (!dish) continue;
    const mine = (o: PricedOption | undefined): o is PricedOption => !!o && o.available && o.menuItemId === dish.id;
    const variant = l.variantId ? options.variants.get(l.variantId) : null;
    const addons = (l.addonIds ?? []).map((id) => options.addons.get(id));
    if (variant !== null && !mine(variant)) return null;
    if (!addons.every(mine)) return null;
    if (dish.available) sum += linePrice(dish, variant, addons) * l.qty;
  }
  return sum;
}
