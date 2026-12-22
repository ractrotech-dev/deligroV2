"use client";

import { create } from "zustand";
import type { CartLine, MenuItem } from "@/types";
import { NO_CHOICE, type OptionChoice } from "@/lib/orders/order-options";
import { useCart } from "@/stores/cart-store";

/**
 * The one-restaurant-per-cart rule, made visible.
 *
 * `useCart.add` silently drops the existing lines when the dish comes from a
 * different kitchen. That was survivable while every Add lived inside one
 * restaurant's menu — you had to walk out of a shop to trigger it. Dish-first
 * search puts food from six kitchens in one list, so the same tap now wipes a
 * cart the customer is still building, with no warning and nothing to undo.
 *
 * So every Add goes through `request`: same shop (or empty cart) adds straight
 * away, a different shop parks the intent here until the customer confirms.
 * "Again" on a past order replaces the basket too, so it asks the same way.
 */
interface PendingSwitch {
  restaurant: { slug: string; name: string };
  /** What to do once the customer agrees. */
  apply: () => void;
  /** The cart that would be discarded — named so the prompt can say whose. */
  currentName: string;
  currentCount: number;
}

interface CartSwitchState {
  pending: PendingSwitch | null;
  /** `qty`: null = "one more" (the Add pill); a number = "exactly this" (item sheet). */
  request: (
    item: MenuItem,
    restaurant: { slug: string; name: string },
    qty?: number | null,
    choice?: OptionChoice
  ) => void;
  /** Put a past order in the basket; `onDone` runs only once it is there. */
  requestReorder: (
    restaurant: { slug: string; name: string },
    lines: CartLine[],
    onDone: () => void
  ) => void;
  confirm: () => void;
  cancel: () => void;
}

function commit(
  item: MenuItem,
  restaurant: { slug: string; name: string },
  qty: number | null,
  choice: OptionChoice
) {
  const cart = useCart.getState();
  // Creates the line (and switches shop if needed).
  const key = cart.add(item, restaurant, choice);
  if (qty !== null) cart.setQty(key, qty);
}

export const useCartSwitch = create<CartSwitchState>((set, get) => {
  /** Run it now, or ask first when it would empty another shop's basket. */
  const guard = (restaurant: { slug: string; name: string }, apply: () => void) => {
    const cart = useCart.getState();
    const conflict =
      cart.lines.length > 0 &&
      cart.restaurantSlug !== null &&
      cart.restaurantSlug !== restaurant.slug;

    if (!conflict) {
      apply();
      return;
    }

    set({
      pending: {
        restaurant,
        apply,
        currentName: cart.restaurantName ?? "your current basket",
        currentCount: cart.count(),
      },
    });
  };

  return {
    pending: null,

    request: (item, restaurant, qty = null, choice = NO_CHOICE) =>
      guard(restaurant, () => commit(item, restaurant, qty, choice)),

    requestReorder: (restaurant, lines, onDone) =>
      guard(restaurant, () => {
        useCart.getState().reorder(restaurant, lines);
        onDone();
      }),

    confirm: () => {
      const pending = get().pending;
      if (!pending) return;
      set({ pending: null });
      pending.apply();
    },

    cancel: () => set({ pending: null }),
  };
});
