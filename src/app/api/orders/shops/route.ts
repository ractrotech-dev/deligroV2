import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { getProfile } from "@/lib/auth";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { shopNamesForOrders } from "@/lib/data-access/orders";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 100;

/**
 * GET /api/orders/shops?ids=<order ids> — the shop's name and picture for the
 * caller's own orders, also when the shop is switched off.
 *
 * The customer app reads its orders straight from the database, where a switched
 * off shop is hidden, and every past order from it then read "Restaurant". The
 * order ids are looked up as the caller, so nobody learns about another order.
 */
export async function GET(request: Request) {
  if (!isSupabaseConfigured) return NextResponse.json({ error: "backend_not_configured" }, { status: 503 });
  const profile = await getProfile();
  if (!profile) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const limit = await rateLimit(`orders-shops:${profile.id}`, 60, 60_000);
  if (!limit.ok) return tooManyRequests(limit);

  const ids = [...new Set((new URL(request.url).searchParams.get("ids") ?? "").split(",").filter(Boolean))];
  if (!ids.length || ids.length > MAX_IDS || !ids.every((id) => UUID.test(id))) {
    return NextResponse.json({ error: "invalid_ids" }, { status: 400 });
  }
  try {
    return NextResponse.json({ shops: await shopNamesForOrders(ids) });
  } catch (err) {
    console.error("[orders-shops] read failed", err);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
