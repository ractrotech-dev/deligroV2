import { NextResponse } from "next/server";
import { featureOffResponse, vendorFeatureOn } from "@/lib/features/guards.server";
import { isFeatureOn } from "@/lib/features/flags.server";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { getProfile } from "@/lib/auth";
import { hasVendorAccess } from "@/lib/auth/vendor-access";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { AcceptTooEarlyError, updateKitchenOrderStatus } from "@/lib/data-access/vendor-orders";
import { normalizeCancellationReason } from "@/lib/data-access/order-cancellation";
import { parsePrepMinutes } from "@/lib/orders/kitchen-stage";

const ALLOWED = new Set(["kitchen", "ready", "cancelled"]);

/**
 * PATCH /api/orders/:id/status — restaurant kitchen transitions only.
 *
 * The gate is vendor *access*, not the `restaurant` role. Since commit be36941
 * a person can run a shop while their profile stays `customer` ("stay both" —
 * their role has to remain customer for order-insert RLS to let them shop), and
 * a role check refused every one of them: they passed the /vendor layout gate,
 * saw their orders on the board, and got a 403 on both Accept and Reject. The
 * board was decorative for that entire class of vendor.
 *
 * This is the cheap first door, not the lock. `updateKitchenOrderStatus`
 * re-checks `restaurants.owner_id` against the caller for this specific order,
 * so passing here still gets you nowhere near somebody else's kitchen.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  if (!isSupabaseConfigured) {
    return NextResponse.json(
      { error: "backend_not_configured" },
      { status: 503 }
    );
  }

  const profile = await getProfile();
  if (!profile) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Throttled between authentication and authorization on purpose: the vendor
  // check below is itself a database round trip for a shop-owning customer, so
  // bounding the caller first keeps an authenticated flood from turning into
  // two queries per request. A kitchen moves orders by hand, so a minute's
  // worth of human work sits comfortably under this ceiling.
  const limit = await rateLimit(`order-status:${profile.id}`, 60, 60_000);
  if (!limit.ok) return tooManyRequests(limit);

  if (!(await hasVendorAccess(profile))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let body: { status?: string; reason?: unknown; prepMinutes?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  if (!body.status || !ALLOWED.has(body.status)) {
    return NextResponse.json({ error: "invalid_status" }, { status: 400 });
  }
  // Rejecting a new order is switchable per shop; accept and ready are core. A shop
  // can't cancel an accepted order: updateKitchenOrderStatus answers invalid_transition.
  // Read for the order's own shop: an owner of two shops can have the other one
  // open on screen. An order this session can't read gets the active shop's answer,
  // and updateKitchenOrderStatus refuses it anyway.
  if (body.status === "cancelled" && profile.role !== "admin") {
    const { data: order } = await (await createClient())
      .from("orders")
      .select("restaurant_id")
      .eq("id", id)
      .maybeSingle();
    const shopId = (order as { restaurant_id?: string } | null)?.restaurant_id ?? null;
    const on = shopId ? await isFeatureOn("vendor.reject_orders", shopId) : await vendorFeatureOn("vendor.reject_orders");
    if (!on) return featureOffResponse("vendor.reject_orders");
  }

  // Trimmed and capped here as well as in the database: the column's check
  // constraint would reject an over-long reason by failing the whole
  // cancellation, and a kitchen that pasted too much text should still be able
  // to reject the order.
  const reason =
    typeof body.reason === "string"
      ? normalizeCancellationReason(body.reason)
      : undefined;

  // Accept only: the prep time the kitchen promises (Partner app). Present but
  // malformed is a bad request, not a silent fallback to the shop default.
  let prepMinutes: number | null = null;
  if (body.status === "kitchen" && body.prepMinutes !== undefined && body.prepMinutes !== null) {
    prepMinutes = parsePrepMinutes(body.prepMinutes);
    if (prepMinutes === null) {
      return NextResponse.json({ error: "invalid_prep_minutes" }, { status: 400 });
    }
  }

  try {
    const ok = await updateKitchenOrderStatus(
      id,
      body.status as "kitchen" | "ready" | "cancelled",
      reason,
      prepMinutes
    );
    if (!ok) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}

/** What a failed `updateKitchenOrderStatus` tells the client. */
function transitionErrorResponse(e: unknown) {
  // The customer's cancel window is still open (owner's rule, 2026-12-21).
  // `message` is shown as written by the Partner app; `secondsLeft` lets a
  // screen count down instead of guessing.
  if (e instanceof AcceptTooEarlyError) {
    return NextResponse.json(
      {
        error: "accept_too_early",
        secondsLeft: e.secondsLeft,
        message: `The customer can still cancel for ${e.secondsLeft} more second${e.secondsLeft === 1 ? "" : "s"}. Accept after that.`,
      },
      { status: 409, headers: { "Retry-After": String(e.secondsLeft) } }
    );
  }
  const message = e instanceof Error ? e.message : "server_error";
  if (message === "forbidden") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (message === "invalid_transition") {
    return NextResponse.json(
      { error: "invalid_transition" },
      { status: 409 }
    );
  }
  // guard_order_cod_ceiling (0181/0194/0198) refuses to let a cash order leave
  // 'placed' once cash is switched off or the order is over the cash limit, e.g.
  // after an admin changed the rule while the order was waiting. That is a rule,
  // not a crash: say so, so the shop asks Deligro to cancel it instead of
  // retrying a "server error". The Partner app shows `message` as written.
  // The error arrives as a PostgrestError object, not an Error instance.
  const dbMessage =
    typeof e === "object" && e !== null && typeof (e as { message?: unknown }).message === "string"
      ? (e as { message: string }).message
      : message;
  // The database's copy of the cancel-window rule (0207), if the clock check
  // above passed a moment before the database's did.
  if (dbMessage.includes("accept_too_early")) {
    return NextResponse.json(
      {
        error: "accept_too_early",
        secondsLeft: 1,
        message: "The customer can still cancel for a moment. Accept again in a few seconds.",
      },
      { status: 409, headers: { "Retry-After": "2" } }
    );
  }
  if (
    dbMessage.includes("cash on delivery is switched off") ||
    dbMessage.includes("over the cash limit for this order")
  ) {
    return NextResponse.json(
      {
        error: "cash_rule_blocked",
        message:
          "This cash order is over Deligro's current cash rules, so it can't be accepted. Ask Deligro support to cancel it.",
      },
      { status: 409 }
    );
  }
  return NextResponse.json({ error: "server_error" }, { status: 500 });
}
