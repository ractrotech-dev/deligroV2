import { after } from "next/server";
import { VendorOrdersBoard } from "@/components/vendor/vendor-orders-board";
import { VendorPageHeader } from "@/components/vendor/vendor-page-header";
import { getProfile } from "@/lib/auth";
import { hasVendorAccess } from "@/lib/auth/vendor-access";
import {
  listKitchenOrders,
  listVendorOrderHistory,
} from "@/lib/data-access/vendor-orders";
import {
  getVendorPace,
  resolveVendorRestaurant,
  type VendorPace,
} from "@/lib/data-access/vendor-restaurant";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { getSettings } from "@/lib/settings";
import { maybeSweepDispatch } from "@/lib/dispatch/sweep";
import { DEFAULT_SETTINGS } from "@/lib/settings-defaults";
import type { KitchenOrder } from "@/lib/roles-data";
import type { PlatformSettings } from "@/types";

export const dynamic = "force-dynamic";

export default async function VendorOrdersPage() {
  if (!isSupabaseConfigured) {
    return (
      <div className="space-y-6">
        <VendorPageHeader
          title="Live orders"
          subtitle="Connect Supabase to load kitchen orders."
        />
      </div>
    );
  }

  const profile = await getProfile();
  if (!(await hasVendorAccess(profile))) {
    return (
      <div className="space-y-6">
        <VendorPageHeader
          title="Live orders"
          subtitle="Restaurant access required."
        />
      </div>
    );
  }

  let restaurant: Awaited<ReturnType<typeof resolveVendorRestaurant>> = null;
  try {
    restaurant = await resolveVendorRestaurant();
  } catch {
    return (
      <div className="space-y-6">
        <VendorPageHeader
          title="Live orders"
          subtitle="Could not load your restaurant. Try again."
        />
      </div>
    );
  }

  if (!restaurant) {
    return (
      <div className="space-y-6">
        <VendorPageHeader
          title="Live orders"
          subtitle="No restaurant linked to your account."
        />
      </div>
    );
  }

  // The kitchen board polls every 8 s even when hidden — the dispatch sweep's
  // heartbeat on a deployment without a cron. See lib/dispatch/sweep.ts.
  after(maybeSweepDispatch);

  let incoming: KitchenOrder[] = [];
  let preparing: KitchenOrder[] = [];
  let ready: KitchenOrder[] = [];
  let recent: KitchenOrder[] = [];
  let cancelled: KitchenOrder[] = [];
  let completedTotal = 0;
  let cancelledTotal = 0;
  // Soft: an un-migrated database simply doesn't offer the busy control.
  let pace: VendorPace = { extraMinutes: 0, until: null, supported: false };

  let settings: PlatformSettings = DEFAULT_SETTINGS;
  try {
    const board = await listKitchenOrders(restaurant.id);
    incoming = board.incoming;
    preparing = board.preparing;
    ready = board.ready;
    const history = await listVendorOrderHistory(restaurant.id);
    recent = history.completed;
    cancelled = history.cancelled;
    completedTotal = history.completedTotal;
    cancelledTotal = history.cancelledTotal;
    pace = await getVendorPace(restaurant.id).catch(() => pace);
    settings = await getSettings();
  } catch {
    return (
      <div className="space-y-6">
        <VendorPageHeader
          title="Live orders"
          subtitle={`Could not load orders for ${restaurant.name}.`}
        />
      </div>
    );
  }

  return (
    <VendorOrdersBoard
      initialIncoming={incoming}
      initialPreparing={preparing}
      initialReady={ready}
      initialRecent={recent}
      initialCancelled={cancelled}
      completedTotal={completedTotal}
      cancelledTotal={cancelledTotal}
      live
      restaurantName={restaurant.name}
      pace={pace}
      alertSoundPreset={settings.vendorAlertSoundPreset}
      alertSoundUrl={settings.vendorAlertSoundUrl}
      acceptWaitSeconds={settings.customerCancelSeconds}
    />
  );
}
