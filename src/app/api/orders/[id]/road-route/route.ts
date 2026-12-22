import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { getOrderRoadRoute } from "@/lib/data-access/order-tracking";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";

/**
 * GET /api/orders/:id/road-route — the way along the roads from the shop to the
 * door, for the tracking map on the website and in the customer app.
 *
 * `{ route: { km, minutes, points: [[lat, lng], …] } }`, or `{ route: null }` when
 * there is no road route to draw (an unpinned shop or address, or the routing
 * server did not answer). Asked for once per order, not on every tracking poll.
 * The order is read as the caller, through RLS.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isSupabaseConfigured) {
    return NextResponse.json({ error: "backend_not_configured" }, { status: 503 });
  }
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const limit = await rateLimit(`order-road-route:${user?.id ?? clientIp(request)}`, 30, 60_000);
  if (!limit.ok) return tooManyRequests(limit);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const found = await getOrderRoadRoute(id);
    if (!found) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json({ route: found.route });
  } catch {
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
