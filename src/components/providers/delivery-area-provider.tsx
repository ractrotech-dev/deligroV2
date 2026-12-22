"use client";

import { createContext, useContext } from "react";

const DeliveryAreaContext = createContext(0);

/**
 * `platform_settings.delivery_radius_km` for the customer's address maps, which
 * show only the delivery area. Provided once, in the customer layout.
 */
export function DeliveryAreaProvider({
  radiusKm,
  children,
}: Readonly<{ radiusKm: number; children: React.ReactNode }>) {
  return <DeliveryAreaContext.Provider value={radiusKm}>{children}</DeliveryAreaContext.Provider>;
}

/**
 * Km around Bemetara, or 0 for no limit: the admin switched it off, or this map is
 * the shop's or the admin's own (they pin shops, not deliveries).
 */
export function useDeliveryRadiusKm(): number {
  return useContext(DeliveryAreaContext);
}
