import { clockLabel, type ShopStatus } from "@/lib/orders/order-options";

/** What the vendor's own chrome says about the shop. Plain text, so the server can pass it down. */
export interface StoreStatusText {
  /** True only when customers can order right now. */
  open: boolean;
  /** Full wording, with the reason: the top bar and the phone header. */
  label: string;
  /** One or two words: the sidebar. */
  short: string;
}

const istClock = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});

/**
 * The shop's state as customers meet it (restaurant_status_now), not the
 * open/closed switch alone: a shop that is switched on but on holiday was
 * told "Accepting orders" while every order was refused.
 *
 * `null` means the status could not be read. That never reads as open.
 */
export function storeStatusText(
  store: { status: ShopStatus; closedUntil: string | null; openingTime: string | null } | null
): StoreStatusText {
  if (!store) return { open: false, label: "Status unavailable", short: "Unknown" };
  switch (store.status) {
    case "open":
      return { open: true, label: "Accepting orders", short: "Open" };
    case "temporarily_closed":
      return {
        open: false,
        label: store.closedUntil
          ? `Paused until ${istClock.format(new Date(store.closedUntil))}`
          : "Paused for a while",
        short: "Paused",
      };
    case "holiday":
      return { open: false, label: "Closed today: holiday", short: "Holiday" };
    case "weekly_off":
      return { open: false, label: "Closed today: weekly off", short: "Weekly off" };
    case "outside_hours": {
      const opens = clockLabel(store.openingTime);
      return {
        open: false,
        label: opens ? `Outside opening hours: opens ${opens}` : "Outside opening hours",
        short: "Off hours",
      };
    }
    default:
      return { open: false, label: "Store paused", short: "Paused" };
  }
}
