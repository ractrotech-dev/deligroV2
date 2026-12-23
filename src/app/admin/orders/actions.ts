"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createAdminClient } from "@/lib/supabase/admin";
import { cancelOrderAsOps, MIN_CANCEL_REASON } from "@/lib/data-access/order-cancellation";
import { opsAdvance, type OpsResult } from "@/lib/data-access/manager-ops-actions";
import { getSettings } from "@/lib/settings";
import { isFeatureOn } from "@/lib/features/flags.server";
import { FORWARD_STATUSES } from "@/lib/ops/order-actions";
import type { DbOrderStatus } from "@/lib/ops/order-contract";
import { isValidReason } from "@/lib/ops/reasons";
import { shopAcceptWaitSeconds } from "@/lib/orders/accept-wait";
import { cashDue } from "@/lib/wallet/money";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

const DEMO = "Demo mode: connect Supabase to intervene on orders.";
const TOO_MANY = "Too many order changes in a minute. Wait a moment and try again.";

const MOVED_MEANWHILE = "This order moved while you were looking at it. Refresh and retry.";

/**
 * The statuses an order moves through, in order. `cancelled` is not one of them:
 * cancelling is its own action below.
 */
function isStage(v: string): v is DbOrderStatus {
  return (FORWARD_STATUSES as readonly string[]).includes(v);
}

/** What the audited move answered, as a sentence for the admin. */
function moveError(result: Extract<OpsResult, { ok: false }>): string {
  switch (result.error) {
    case "not_found":
      return "That order no longer exists.";
    case "reason_required":
      return "Write why you are moving this order (3 to 300 characters).";
    case "stale":
    case "terminal":
      return MOVED_MEANWHILE;
    default:
      return "That didn't go through. Try again.";
  }
}

/** Terminal states — nothing an operator does moves an order back out of these. */
const TERMINAL = new Set(["delivered", "cancelled"]);

function refresh(orderId: string): void {
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin/orders");
}

/**
 * Read the columns an intervention needs to decide what it is allowed to do.
 * Service role, past RLS — authorized by the `requireRole("admin")` in each
 * caller below (AGENTS.md §5).
 */
async function readOrder(orderId: string) {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("orders")
    .select("id, status, customer_id, created_at, total, payment_method, wallet_points_used, deliveries(driver_id)")
    .eq("id", orderId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * Move an order forward to a later stage, with a written reason.
 *
 * For when reality and the database disagree: the kitchen phoned to say the food
 * went out but nobody tapped the button. It goes through `opsAdvance`, the same
 * path the manager uses: one `ops_advance_order` call per step, each writing its
 * audit row in the transaction that moves the order, then the usual messages,
 * dispatch and staff cash record.
 *
 * Refused here:
 *   * a move backwards. The rider, the messages and the cash would not follow it.
 *   * a move out of `placed` while the customer can still cancel (rule book,
 *     "Cancelling"): the same wait the shop has.
 *   * `delivered` on a cash order with no rider: nobody would hold the cash.
 */
export async function overrideOrderStatus(
  orderId: string,
  status: string,
  reason: string
): Promise<ActionResult> {
  const admin = await requireRole("admin");
  const limit = await rateLimit(`admin-order-ops:${admin.id}`, 30, 60_000);
  if (!limit.ok) return { ok: false, error: TOO_MANY };
  if (!isSupabaseConfigured) return { ok: false, error: DEMO };

  if (!isStage(status)) {
    return { ok: false, error: "That is not a status an order can be moved to." };
  }
  const why = typeof reason === "string" ? reason.trim() : "";
  if (!isValidReason(why)) {
    return { ok: false, error: "Write why you are moving this order (3 to 300 characters)." };
  }

  let after: Awaited<ReturnType<typeof readOrder>>;
  try {
    const current = await readOrder(orderId);
    if (!current) return { ok: false, error: "That order no longer exists." };

    const from = current.status as string;
    if (from === status) {
      return { ok: false, error: `This order is already ${status.replace(/_/g, " ")}.` };
    }
    // A delivered or cancelled order is finished. Re-opening one would strand the
    // payment rows that were settled against its final state.
    if (!isStage(from) || TERMINAL.has(from)) {
      return { ok: false, error: `A ${from} order cannot be moved again.` };
    }
    if (FORWARD_STATUSES.indexOf(status) < FORWARD_STATUSES.indexOf(from)) {
      return { ok: false, error: "An order can only be moved forward. If it can't go on, cancel it with a reason." };
    }

    if (from === "placed") {
      const [settings, customerCanCancel] = await Promise.all([
        getSettings(),
        isFeatureOn("customer.cancel", current.customer_id as string | null),
      ]);
      const wait = shopAcceptWaitSeconds({
        createdAt: current.created_at as string,
        windowSeconds: settings.customerCancelSeconds,
        customerCanCancel,
      });
      if (wait > 0) {
        return {
          ok: false,
          error: `The customer can still cancel for ${wait} more second${wait === 1 ? "" : "s"}. Move it after that.`,
        };
      }
    }

    // Anything not paid online is cash (0025: older orders have no method).
    const delivery = Array.isArray(current.deliveries) ? current.deliveries[0] : current.deliveries;
    const cash =
      current.payment_method === "online" ? 0 : cashDue(current.total ?? 0, current.wallet_points_used ?? 0);
    if (status === "delivered" && cash > 0 && !delivery?.driver_id) {
      return {
        ok: false,
        error: "Assign a rider first. This is a cash order, and no one is on it to collect the cash.",
      };
    }

    const result = await opsAdvance(
      { id: admin.id, role: "admin" },
      orderId,
      from,
      why,
      crypto.randomUUID(),
      status
    );
    if (!result.ok) return { ok: false, error: moveError(result) };
    after = await readOrder(orderId);
  } catch {
    refresh(orderId);
    return { ok: false, error: "Could not finish that. Refresh to see where the order is now." };
  }

  refresh(orderId);
  // Several steps, and a later one was refused: the earlier ones stand.
  if (after && after.status !== status) {
    return {
      ok: false,
      error: `The order is now ${String(after.status).replace(/_/g, " ")}, not ${status.replace(/_/g, " ")}. Refresh and check it.`,
    };
  }
  return { ok: true };
}

/**
 * Cancel an order, with a written reason (rule book: staff can cancel until the cash is
 * collected, and the app records who did it and why).
 *
 * The work is `cancelOrderAsOps` (order-cancellation.ts), which an approved
 * failed delivery runs too: one audited RPC (ops_cancel_order, 0191) that cancels
 * and stops the delivery in one transaction. This is the admin console's door to
 * it: the role check, the demo guard, and the operator-facing sentences.
 */
export async function cancelOrderAsAdmin(
  orderId: string,
  reason: string
): Promise<ActionResult> {
  const admin = await requireRole("admin");
  const limit = await rateLimit(`admin-order-ops:${admin.id}`, 30, 60_000);
  if (!limit.ok) return { ok: false, error: TOO_MANY };
  if (!isSupabaseConfigured) return { ok: false, error: DEMO };

  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < MIN_CANCEL_REASON) {
    return { ok: false, error: `Write why you are cancelling (at least ${MIN_CANCEL_REASON} characters).` };
  }

  let result: Awaited<ReturnType<typeof cancelOrderAsOps>>;
  try {
    result = await cancelOrderAsOps(orderId, {
      by: "admin",
      reason: why,
      requestedBy: admin.id,
    });
  } catch {
    return { ok: false, error: "Could not read that order. Try again." };
  }

  if (!result.ok) {
    switch (result.error) {
      case "not_found":
        return { ok: false, error: "That order no longer exists." };
      case "already_cancelled":
        return { ok: false, error: "This order is already cancelled." };
      case "delivered":
        return { ok: false, error: "This order was delivered, so it can't be cancelled." };
      case "cash_collected":
        return {
          ok: false,
          error: "The rider has collected the cash for this order, so it can't be cancelled. There are no refunds.",
        };
      case "stale":
        return { ok: false, error: MOVED_MEANWHILE };
      case "reason_required":
        return { ok: false, error: `Write why you are cancelling (at least ${MIN_CANCEL_REASON} characters).` };
      default:
        return { ok: false, error: "That didn't go through. Try again." };
    }
  }

  refresh(orderId);
  return { ok: true };
}
