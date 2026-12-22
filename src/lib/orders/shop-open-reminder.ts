/**
 * Which shops should be asked "did you forget to open?" (owner's rule, 2026-12-23,
 * docs/RULE-BOOK.md). Pure, so it is tested without a database; the reading and
 * sending is data-access/shop-open-reminder.ts.
 *
 * A shop with opening hours opens and closes by itself (0062). The one thing the
 * clock cannot undo is the owner's switch left off ("Until I open it again"), so
 * that is the only case asked about: not a timed closing, which ends by itself,
 * nor a weekly off, a holiday or a shop without hours.
 */
export const REMIND_AFTER_MIN = 15;

export interface ReminderShop {
  id: string;
  /** Visible to customers; a shop Deligro switched off cannot open itself. */
  approved: boolean;
  /** The owner's switch. */
  isOpen: boolean;
  /** "HH:MM" or "HH:MM:SS", IST. */
  openingTime: string | null;
  /** Inside its hours, on a day it works (ops_vendor_downtime_facts). */
  scheduledOpen: boolean;
  /** Minutes since the switch last moved; null when unknown. */
  closedMinutes: number | null;
}

/** Minutes since the shop's opening time last came round, in IST. */
export function minutesSinceOpening(openingTime: string, now: Date): number {
  const [h, m] = openingTime.split(":").map(Number);
  const ist = new Date(now.getTime() + 330 * 60_000);
  const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return (minute - (h * 60 + m) + 1440) % 1440;
}

/** Off for 15 minutes of the shop's own opening hours. */
export function reminderDue(shop: ReminderShop, now: Date): boolean {
  if (!shop.approved || shop.isOpen || !shop.scheduledOpen || !shop.openingTime) return false;
  if (shop.closedMinutes === null || shop.closedMinutes < REMIND_AFTER_MIN) return false;
  return minutesSinceOpening(shop.openingTime, now) >= REMIND_AFTER_MIN;
}

/** "09:30:00" → "9:30 AM". */
export function clock12(time: string): string {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function reminderText(shopName: string, openingTime: string): { title: string; body: string } {
  return {
    title: "Did you forget to open your shop?",
    body: `${shopName} opens at ${clock12(openingTime)} but is still switched off, so customers can't order. Turn it on to start getting orders.`,
  };
}
