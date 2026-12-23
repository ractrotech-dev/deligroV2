import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { isMissingTable } from "@/lib/data-access/schema-probe";
import type { PricedOption } from "@/lib/coupons/basket";

/**
 * The variants and add-ons a basket names (0062), by id: whose they are, what
 * they cost and whether they are on sale. Read under the customer's own RLS
 * (approved shops). Empty when nothing was chosen, or on a database without the
 * tables, where any chosen option then fails as invalid. Shared by the order and
 * the promo-code preview, so both price the same basket the same way.
 */
export async function loadChosenOptions(
  supabase: Awaited<ReturnType<typeof createClient>>,
  lines: { variantId?: string | null; addonIds?: string[] | null }[],
): Promise<{ variants: Map<string, PricedOption>; addons: Map<string, PricedOption> }> {
  const variantIds = [...new Set(lines.map((l) => l.variantId).filter((v): v is string => Boolean(v)))];
  const addonIds = [...new Set(lines.flatMap((l) => l.addonIds ?? []))];
  const variants = new Map<string, PricedOption>();
  const addons = new Map<string, PricedOption>();
  if (variantIds.length) {
    const { data, error } = await supabase
      .from("menu_item_variants")
      .select("id, price, available, menu_item_id")
      .in("id", variantIds);
    if (error && !isMissingTable(error)) throw error;
    for (const v of data ?? []) {
      variants.set(v.id as string, { price: Number(v.price) || 0, menuItemId: v.menu_item_id as string, available: v.available === true });
    }
  }
  if (addonIds.length) {
    const { data, error } = await supabase
      .from("menu_item_addons")
      .select("id, price, available, menu_item_addon_groups(menu_item_id)")
      .in("id", addonIds);
    if (error && !isMissingTable(error)) throw error;
    for (const a of data ?? []) {
      // One group per add-on; PostgREST types it as a list, and answers with an object.
      const g = a.menu_item_addon_groups as unknown as { menu_item_id: string } | { menu_item_id: string }[] | null;
      const group = Array.isArray(g) ? g[0] : g;
      addons.set(a.id as string, { price: Number(a.price) || 0, menuItemId: group?.menu_item_id ?? "", available: a.available === true });
    }
  }
  return { variants, addons };
}
