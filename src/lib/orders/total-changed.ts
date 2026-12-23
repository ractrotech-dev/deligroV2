/**
 * The order API's 409 `total_changed`, read by the website's checkout: the server's
 * bill is not the one on the screen, and nothing was ordered. Pure; tested by
 * scripts/qa/checkout-total.ts.
 *
 * The answer carries what the bill was worked out from (fees, unit prices), so the
 * checkout puts those back and does its own sum again. It never shows a total it
 * can't itemise, and the next try sends exactly the total this one asked about.
 */
import { lineKey } from "@/lib/orders/order-options";
import { formatINR } from "@/lib/utils/format";

export interface FreshBill {
  /** The bill before points, in whole rupees. */
  total: number;
  discount: number;
  fees: { deliveryFee: number; taxRate: number; taxAfterDiscount: boolean; freeDeliveryThreshold: number; minOrder: number };
  /** Unit price by basket line (`cartLineKey`). */
  prices: Record<string, number>;
}

const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** The new bill, or null when the answer isn't one we can put on the screen. */
export function readTotalChanged(body: unknown): FreshBill | null {
  if (!isObj(body) || body.error !== "total_changed" || !isObj(body.bill) || !isObj(body.fees) || !Array.isArray(body.lines)) return null;
  const { total, discount } = body.bill;
  const { deliveryFee, taxRate, freeDeliveryThreshold, minOrder } = body.fees;
  if (!isAmount(total) || !isAmount(discount)) return null;
  if (!isAmount(deliveryFee) || !isAmount(taxRate) || !isAmount(freeDeliveryThreshold) || !isAmount(minOrder)) return null;
  const prices: Record<string, number> = {};
  for (const l of body.lines) {
    if (!isObj(l) || typeof l.itemId !== "string" || !isAmount(l.price)) return null;
    const variantId = typeof l.variantId === "string" ? l.variantId : null;
    const addonIds = Array.isArray(l.addonIds) ? l.addonIds.filter((a): a is string => typeof a === "string") : [];
    prices[lineKey(l.itemId, { variantId, addonIds })] = l.price;
  }
  return { total, discount, fees: { deliveryFee, taxRate, taxAfterDiscount: body.fees.taxAfterDiscount === true, freeDeliveryThreshold, minOrder }, prices };
}

export function totalChangedMessage(shown: number, now: number): string {
  return `A price or fee changed, so your bill is now ${formatINR(now)}, not ${formatINR(shown)}. Nothing has been ordered yet. Check the bill, then tap the button again to order.`;
}
