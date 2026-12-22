import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isFeatureOn } from "@/lib/features/flags.server";
import { notifyShop } from "@/lib/notifications/notify-user";
import { reminderDue, reminderText } from "@/lib/orders/shop-open-reminder";
import { rateLimit } from "@/lib/rate-limit";

/** The scan reads every active shop: once in five minutes is plenty. */
const SCAN_EVERY_MS = 5 * 60_000;
/** One shop hears again after three hours, and three times a day at most. */
const REMIND_EVERY_MS = 3 * 60 * 60_000;
const REMIND_PER_DAY = 3;

/**
 * Inbox row and push to every shop left switched off inside its own opening
 * hours. Called by the dispatch sweep with the service role; the rule itself is
 * `reminderDue`. Returns how many shops were told.
 */
export async function remindClosedShops(now: Date): Promise<number> {
  if (!(await rateLimit("shop-open-reminder-scan", 1, SCAN_EVERY_MS)).ok) return 0;
  const supabase = createAdminClient();
  const { data: facts, error } = await supabase.rpc("ops_vendor_downtime_facts", {
    p_now: now.toISOString(),
    p_window_minutes: 60,
    p_zone_ids: null,
    p_all: true,
  });
  if (error) throw error;
  type Fact = { restaurant_id: string; scheduled_open: boolean; closed: boolean; closed_minutes: number | null };
  const closed = new Map(
    ((facts ?? []) as Fact[]).filter((f) => f.scheduled_open && f.closed).map((f) => [f.restaurant_id, f])
  );
  if (closed.size === 0) return 0;

  const { data: shops, error: shopsError } = await supabase
    .from("restaurants")
    .select("id, name, approved, is_open, opening_time")
    .in("id", [...closed.keys()])
    .overrideTypes<
      { id: string; name: string; approved: boolean; is_open: boolean; opening_time: string | null }[]
    >();
  if (shopsError) throw shopsError;

  let told = 0;
  for (const s of shops ?? []) {
    const due = reminderDue(
      {
        id: s.id,
        approved: s.approved,
        isOpen: s.is_open,
        openingTime: s.opening_time,
        scheduledOpen: true,
        closedMinutes: closed.get(s.id)?.closed_minutes ?? null,
      },
      now
    );
    // A shop whose switch Deligro holds cannot act on the reminder.
    if (!due || !(await isFeatureOn("vendor.open_toggle", s.id))) continue;
    if (!(await rateLimit(`shop-open-reminder:${s.id}`, 1, REMIND_EVERY_MS)).ok) continue;
    if (!(await rateLimit(`shop-open-reminder-day:${s.id}`, REMIND_PER_DAY, 24 * 60 * 60_000)).ok) continue;
    await notifyShop(s.id, {
      category: "orders",
      ...reminderText(s.name, s.opening_time!),
      url: "/more/store",
      data: { kind: "shop_closed_in_hours" },
    });
    told++;
  }
  return told;
}
