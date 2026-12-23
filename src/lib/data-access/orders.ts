import "server-only";
import { readLiveDishes } from "@/lib/menu/live";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { cancelOrderRow } from "@/lib/data-access/order-cancellation";
import { areValidOrderLines } from "@/lib/orders/validate-lines";
import { computeChargesWith } from "@/lib/pricing";
import { getSettings } from "@/lib/settings";
import { formatINR } from "@/lib/utils/format";
import {
  blocksOrder,
  checkServiceArea,
  outOfRangeMessage,
} from "@/lib/geo/service-area";
import { loadChosenOptions } from "@/lib/data-access/chosen-options";
import { evaluateCouponForBasket } from "@/lib/data-access/coupons";
import { FeatureDisabledError } from "@/lib/features/flags.server";
import { customerFeatures } from "@/lib/features/guards.server";
import { onlinePaymentsEnabled } from "@/lib/payments/availability";
import { getVendorPaymentRules } from "@/lib/payments/vendor-rules";
import {
  refusalMessage,
  refusePayment,
  type PaymentRefusalCode,
  type VendorPaymentRules,
} from "@/lib/payments/cod-rules";
import {
  notifyOrderPlaced,
  notifyVendorLowStock,
  notifyVendorNewOrder,
} from "@/lib/notifications/order-events";
import {
  closedMessage,
  isShopStatus,
  linePrice,
  refusalFromItemError,
  type ShopStatus,
} from "@/lib/orders/order-options";
import { rateLimit } from "@/lib/rate-limit";
import {
  columnKnownMissing,
  isMissingColumn,
  rememberColumn,
} from "@/lib/data-access/schema-probe";
import type { PaymentMethod, PaymentStatus } from "@/types";
import type { PricedOption } from "@/lib/coupons/basket";
import { deferNotify } from "@/lib/notifications/defer";
import { normalizeInstructions } from "@/lib/orders/instructions";
import { saveOrderInstructions } from "@/lib/data-access/order-instructions";
import { readWalletBalance, spendOnOrder, walletIsOnFor } from "@/lib/data-access/wallet";
import { cashDue, parseWalletPoints, walletSpendMessage } from "@/lib/wallet/money";

/**
 * Secure data access for orders. Every query here runs through the anon key,
 * so Row Level Security is in force: the database returns a row ONLY if the
 * caller is allowed to see it (own order / owning restaurant / actively-assigned
 * driver / admin). App code cannot accidentally widen that — the fix for IDOR
 * lives in the DB, not in remembering to add a `where`.
 */

interface OrderItem {
  name: string;
  qty: number;
  price: number;
}

export interface Order {
  id: string;
  restaurant_id: string;
  status: string;
  total: number;
  delivery_fee: number;
  tax_amount: number;
  tip: number;
  /** Present once migration 0025 is applied; COD before that. */
  payment_method?: PaymentMethod;
  payment_status?: PaymentStatus;
  /** Present once 0031 is applied. Rupees off the grand total; 0 when no coupon. */
  discount?: number;
  coupon_code?: string | null;
  /** Present once 0198 is applied. Wallet points on this order; cash due = total − this. */
  wallet_points_used?: number;
  /** Present once 0051 is applied. Null on a row cancelled before it. */
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
  created_at: string;
  address: { label?: string; line?: string } | null;
  order_items: OrderItem[];
  restaurants?: {
    slug: string;
    name: string;
    image_url?: string | null;
    accent_tint?: string | null;
    eta_min?: number | null;
    eta_max?: number | null;
  } | null;
}

const TIP_COLUMN = "orders.tip";
/** The payment columns arrive together in 0025, so one probe covers both. */
const PAYMENT_COLUMNS = "orders.payment_method";
/** `discount` / `coupon_code` arrive together in 0031. */
const COUPON_COLUMNS = "orders.discount";
/** `cancelled_by` / `cancellation_reason` arrive together in 0051. */
const CANCELLATION_COLUMNS = "orders.cancelled_by";
const OPTIONS_COLUMN = "order_items.options";
/** `wallet_points_used` arrives in 0198. */
const WALLET_COLUMN = "orders.wallet_points_used";
/** `idempotency_key` arrives in 0049. */
const IDEMPOTENCY_COLUMN = "orders.idempotency_key";
/** Postgres's "duplicate key value violates unique constraint". */
const UNIQUE_VIOLATION = "23505";

interface SelectFlags {
  /** `tip` only exists once migration 0013 has been applied. */
  tip: boolean;
  /** `payment_method` / `payment_status` only exist from 0025. */
  payment: boolean;
  /** `discount` / `coupon_code` only exist from 0031. */
  coupon: boolean;
  /** `cancelled_by` / `cancellation_reason` only exist from 0051. */
  cancellation: boolean;
  /** `order_items.options` (chosen size and add-ons) only exists from 0062. */
  options: boolean;
  /** `wallet_points_used` only exists from 0198. */
  wallet: boolean;
}

function select(flags: SelectFlags): string {
  return [
    "id, restaurant_id, status, total, delivery_fee, tax_amount",
    flags.tip ? ", tip" : "",
    flags.payment ? ", payment_method, payment_status" : "",
    flags.coupon ? ", discount, coupon_code" : "",
    flags.wallet ? ", wallet_points_used" : "",
    flags.cancellation ? ", cancelled_by, cancellation_reason" : "",
    ", created_at, address",
    flags.options
      ? ", order_items(name, qty, price, options, menu_items(id, external_id, veg))"
      : ", order_items(name, qty, price, menu_items(id, external_id, veg))",
    ", restaurants(slug, name, image_url, accent_tint, eta_min, eta_max)",
  ].join("");
}

interface QueryResult<T> {
  data: T | null;
  error: { code?: string } | null;
}

/**
 * Run an order query, narrowing the column list on a database that predates
 * 0013 or 0025.
 *
 * Each optional group is dropped independently and remembered, so an
 * environment missing one migration still gets everything the other provides —
 * and after the first probe the retry cost is gone.
 */
async function selectOrders<T>(
  run: (columns: string) => PromiseLike<QueryResult<T>>,
): Promise<T | null> {
  const flags: SelectFlags = {
    tip: !columnKnownMissing(TIP_COLUMN),
    payment: !columnKnownMissing(PAYMENT_COLUMNS),
    coupon: !columnKnownMissing(COUPON_COLUMNS),
    cancellation: !columnKnownMissing(CANCELLATION_COLUMNS),
    options: !columnKnownMissing(OPTIONS_COLUMN),
    wallet: !columnKnownMissing(WALLET_COLUMN),
  };

  // `isMissingColumn` doesn't say WHICH column is missing, so drop the newest
  // migration's group first and re-probe rather than guessing. At most one
  // attempt per still-optimistic group, plus the final bare one.
  const groups: Array<{ key: keyof SelectFlags; column: string }> = [
    { key: "wallet", column: WALLET_COLUMN },
    { key: "options", column: OPTIONS_COLUMN },
    { key: "cancellation", column: CANCELLATION_COLUMNS },
    { key: "coupon", column: COUPON_COLUMNS },
    { key: "payment", column: PAYMENT_COLUMNS },
    { key: "tip", column: TIP_COLUMN },
  ];

  for (const { key, column } of groups) {
    if (!flags[key]) continue;

    const { data, error } = await run(select(flags));
    if (!error) {
      for (const g of groups) if (flags[g.key]) rememberColumn(g.column, true);
      return data;
    }
    if (!isMissingColumn(error)) throw error;

    rememberColumn(column, false);
    flags[key] = false;
  }

  const { data, error } = await run(select(flags));
  if (error) throw error;
  return data;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ServerClient = Awaited<ReturnType<typeof createClient>>;

/**
 * The shop's status from `restaurant_status_now` (0062), or null on a
 * database without it — where `is_open`, already checked, is the only gate.
 */
async function shopStatusNow(supabase: ServerClient, restaurantId: string): Promise<ShopStatus | null> {
  const { data, error } = await supabase.rpc("restaurant_status_now", { p_restaurant: restaurantId });
  if (error) return null;
  return isShopStatus(data) ? data : null;
}

/** Hours between two low-stock alerts for the same dish. */
const LOW_STOCK_LATCH_MS = 12 * 60 * 60 * 1000;

/**
 * Tell the kitchen about dishes at or below their low-stock level (0062). Runs
 * after the response; service role, safe as one: the ids are this order's own
 * dishes. Each dish alerts at most once per LOW_STOCK_LATCH_MS.
 */
async function alertLowStock(orderId: string, menuItemIds: string[]): Promise<void> {
  if (!menuItemIds.length) return;
  try {
    const { data, error } = await createAdminClient()
      .from("menu_items")
      .select("id, name, stock_qty, low_stock_at")
      .in("id", menuItemIds)
      .not("stock_qty", "is", null)
      .not("low_stock_at", "is", null);
    if (error) return;
    const low: { name: string; left: number }[] = [];
    for (const m of data ?? []) {
      if (Number(m.stock_qty) > Number(m.low_stock_at)) continue;
      if (!(await rateLimit(`low-stock:${m.id}`, 1, LOW_STOCK_LATCH_MS)).ok) continue;
      low.push({ name: String(m.name), left: Number(m.stock_qty) });
    }
    if (low.length) await notifyVendorLowStock(orderId, low);
  } catch {
    // Best effort: an alert must never touch the order.
  }
}

interface CreateOrderLine {
  /** The dish: its `external_id`, or its uuid for a dish the vendor added. */
  itemId: string;
  qty: number;
  /** Chosen variant and add-ons (0062) — ids only; the database prices them. */
  variantId?: string | null;
  addonIds?: string[] | null;
}

export interface CreateOrderInput {
  restaurantSlug: string;
  lines: CreateOrderLine[];
  /**
   * `lat`/`lng` are the delivery pin. Optional because an address saved before
   * the map picker existed has none — and because they are the customer's to
   * send, so they are checked, never trusted (see the service-area gate in
   * `createOrder`).
   */
  address: {
    label: string;
    line: string;
    lat?: number | null;
    lng?: number | null;
  };
  /** Courier tip, in whole rupees. Clamped server-side to what the UI offers. */
  tip?: number;
  /**
   * How the customer intends to pay. Defaults to COD, and `online` is honoured
   * only when the server itself says online payment is on offer — the client
   * asking for it is a request, not a decision.
   */
  paymentMethod?: PaymentMethod;
  /**
   * A promo code to try against this order. The code only — never an amount.
   * What it is worth is decided by `apply_coupon_to_order()` from the order's
   * own items, so the preview the customer saw at checkout has no authority
   * over what they are charged.
   */
  couponCode?: string;
  /**
   * The total the customer was shown, in whole rupees. A question, not an
   * amount: nothing is priced from it. When it differs from the server's bill the
   * order is refused (`OrderTotalChanged`) with that bill. It is the bill after the
   * promo code and before any wallet points (`payable` in `createOrder`). Optional:
   * without it nothing is compared.
   */
  expectedTotal?: number;
  /**
   * One UUID per checkout attempt, sent unchanged on every retry of that same
   * attempt (a timed-out request the client retries, a double-tap that slips
   * past the disabled button). Lets `createOrder` recognize a replay and hand
   * back the order already placed instead of placing a second one. Optional,
   * and degrades to no dedup on a database that predates 0049 — see
   * `IDEMPOTENCY_COLUMN`.
   */
  idempotencyKey?: string;
  /**
   * A note for the rider ("ring twice, dog in the yard"), apart from the
   * address. Trimmed, at most 300 characters (`instructions_too_long`
   * otherwise); blank is no note. Written to `orders.delivery_instructions`
   * with the service role once the order exists (0082 locks the column against
   * direct writes), and folded onto the address line where 0082 is not applied.
   */
  instructions?: string;
  /**
   * Wallet points to use on this order, whole rupees (0198). A request: the amount is
   * checked against the customer's balance and the bill under a row lock by
   * `wallet_spend_on_order`. `orders.total` stays the full bill; cash due is the rest.
   */
  walletPoints?: number;
}

/** Why a coupon didn't apply. Mirrors the RPC's vocabulary 1:1. */
type CouponFailure =
  | "empty"
  | "invalid"
  | "not_started"
  | "expired"
  | "min_order"
  | "wrong_restaurant"
  | "wrong_zone"
  | "no_eligible_items"
  | "feature_off"
  | "already_used"
  | "already_applied"
  | "exhausted"
  | "order_not_open"
  | "order_not_found";

/**
 * A coupon the customer asked for and cannot have. Carries the reason as a
 * code so the API can map it to a message without matching on prose.
 */
export class CouponRejected extends Error {
  constructor(
    public readonly reason: CouponFailure,
    /** The code's own minimum, on `min_order`: the sentence has to name it. */
    public readonly minOrder?: number,
  ) {
    super(`coupon_${reason}`);
    this.name = "CouponRejected";
  }
}

/**
 * The shop does not take this payment method for this amount.
 *
 * Carries its own message rather than a bare code: the ceiling is per vendor,
 * so "Orders above ₹300 must be paid online" cannot be written as a constant
 * in the API layer — only the rules that refused the order know the number.
 */
export class PaymentRefused extends Error {
  readonly customerMessage: string;
  constructor(
    public readonly reason: PaymentRefusalCode,
    rules: VendorPaymentRules,
  ) {
    super(reason);
    this.name = "PaymentRefused";
    this.customerMessage = refusalMessage(reason, rules);
  }
}

/** Platform-level reasons an order is refused before anything is written. */
export type OrderRefusalCode =
  | "orders_paused"
  | "below_minimum"
  | "outside_delivery_area"
  // 0062: the shop or a dish can't be ordered right now, with the reason.
  | "restaurant_closed"
  | "out_of_stock"
  | "item_unavailable"
  | "invalid_options"
  // 0198: the customer's points can't be used as asked.
  | "wallet_refused";

/**
 * The platform, not the shop, is refusing this order.
 *
 * Carries its own sentence for the same reason `PaymentRefused` does: the
 * numbers in it — the maintenance message the admin wrote, the configured
 * minimum, the shop's radius — are only known to the code that refused. The API
 * layer would have to guess them to write the message itself.
 */
/**
 * The bill the server just worked out is not the one the customer was shown (a
 * fee, tax or price changed while the checkout was open). Nothing was written:
 * the app shows this bill and asks again, rather than charging a total the
 * customer never saw.
 */
export class OrderTotalChanged extends Error {
  constructor(
    public readonly bill: {
      subtotal: number;
      deliveryFee: number;
      taxes: number;
      tip: number;
      discount: number;
      total: number;
    },
    /**
     * What that bill was worked out from: the fees, and each line's unit price in the
     * order it was sent. The website puts these back on its own screen, so the total
     * it shows next is this one.
     */
    public readonly basis: {
      fees: { deliveryFee: number; taxRate: number; taxAfterDiscount: boolean; freeDeliveryThreshold: number; minOrder: number };
      lines: { itemId: string; variantId: string | null; addonIds: string[]; price: number }[];
    },
  ) {
    super("total_changed");
    this.name = "OrderTotalChanged";
  }
}

export class OrderRefused extends Error {
  readonly customerMessage: string;
  constructor(
    public readonly reason: OrderRefusalCode,
    customerMessage: string,
  ) {
    super(reason);
    this.name = "OrderRefused";
    this.customerMessage = customerMessage;
  }
}

/**
 * Cancel an order whose items could not be written. Best effort and logged:
 * the original failure is what the caller must see, so this never throws.
 * Conditional on `placed` so it cannot touch an order someone has since moved.
 */
async function discardHalfMadeOrder(
  orderId: string,
  opts: { freeIdempotencyKey?: boolean } = {},
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { error } = await cancelOrderRow(
      (patch) =>
        admin
          .from("orders")
          .update(patch)
          .eq("id", orderId)
          .eq("status", "placed")
          .select("id"),
      { actor: "system", reason: "Order could not be completed" },
    );
    if (error) throw error;
    // The customer will fix the amount and try again with the same checkout key.
    // That has to place a new order, not hand back this cancelled one.
    if (opts.freeIdempotencyKey) {
      await admin.from("orders").update({ idempotency_key: null }).eq("id", orderId).eq("status", "cancelled");
    }
  } catch (err) {
    console.error("[orders] could not discard half-made order", orderId, err);
  }
}

/** An order with no dishes this long after it was placed belongs to a request that died. */
const HALF_MADE_AFTER_MS = 30_000;

/**
 * The order an earlier request with the same checkout key placed, once it is whole.
 *
 * The order row is written before its dishes, so the row existing proves nothing:
 * a request cut off in between (a crash, a killed function) leaves an empty ₹0
 * order, and handing that back told the customer their food was coming. So:
 *   - dishes there      → that order, with its total worked out if it wasn't yet;
 *   - none yet, recent  → the first request may still be running: wait for it a
 *                         little, then `order_in_progress` so the app retries;
 *   - none, and old     → cancel it, free the key, and answer null: place afresh.
 */
async function finishedReplay(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orderId: string,
): Promise<Order | null> {
  for (let attempt = 0; ; attempt++) {
    const [{ data: row, error }, { count, error: countError }] = await Promise.all([
      supabase.from("orders").select("status, total, created_at").eq("id", orderId).maybeSingle(),
      supabase.from("order_items").select("id", { count: "exact", head: true }).eq("order_id", orderId),
    ]);
    if (error ?? countError) throw error ?? countError;
    if (!row) return null;

    if (row.status !== "placed" || (count ?? 0) > 0) {
      if (row.status === "placed" && row.total === 0) {
        const { error: totalError } = await supabase.rpc("recompute_order_total", { oid: orderId });
        if (totalError) throw totalError;
      }
      return getOrderById(orderId);
    }

    if (Date.now() - Date.parse(row.created_at as string) > HALF_MADE_AFTER_MS) {
      await discardHalfMadeOrder(orderId, { freeIdempotencyKey: true });
      return null;
    }
    if (attempt >= 6) throw new Error("order_in_progress");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/**
 * Place an order — prices validated server-side from menu_items, never trusted from client.
 */
export async function createOrder(
  input: CreateOrderInput,
): Promise<Order> {

  // The cheapest check first, before any query: a note that can never be stored
  // must not be discovered after the order row exists.
  const noted = normalizeInstructions(input.instructions);
  if (!noted.ok) throw new Error(noted.error);
  const instructions = noted.value;

  const walletPoints = parseWalletPoints(input.walletPoints);
  if (walletPoints === null) {
    throw new OrderRefused("wallet_refused", walletSpendMessage("invalid_points"));
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("unauthorized");

  // Shape first, before any query: a fractional, string or enormous quantity
  // would otherwise survive to the order_items insert and fail there, after the
  // order row already exists.
  if (Array.isArray(input.lines) && input.lines.length === 0) {
    throw new Error("empty_cart");
  }
  if (!areValidOrderLines(input.lines)) throw new Error("invalid_items");

  // A replay of an already-placed order — same customer, same key — hands
  // back the order that already exists instead of placing a second one. This
  // is the fast path; the unique index from 0049 is what makes it correct
  // under a race between two concurrent requests carrying the same key (see
  // the insert's UNIQUE_VIOLATION handling below).
  if (input.idempotencyKey && !columnKnownMissing(IDEMPOTENCY_COLUMN)) {
    const { data: existing, error: existingError } = await supabase
      .from("orders")
      .select("id")
      .eq("customer_id", user.id)
      .eq("idempotency_key", input.idempotencyKey)
      .maybeSingle();

    if (existingError) {
      if (!isMissingColumn(existingError)) throw existingError;
      rememberColumn(IDEMPOTENCY_COLUMN, false);
    } else {
      rememberColumn(IDEMPOTENCY_COLUMN, true);
      if (existing) {
        // A retry of an order that was placed but lost its answer, perhaps before its
        // points were taken. The spend answers with the first one if it already ran,
        // and a refusal here leaves the order as it is: it's real, and the customer
        // sees what it really owes. The customer's own wallet switch is asked here
        // too: the database checks only the platform switch, and a retry must not
        // spend points the first request would have been refused.
        const whole = await finishedReplay(supabase, existing.id);
        if (whole) {
          if (walletPoints > 0 && (await walletIsOnFor(user.id))) {
            await spendOnOrder(user.id, existing.id, walletPoints);
          }
          const already = await getOrderById(existing.id);
          if (already) return already;
        }
      }
    }
  }

  // Admin → App features. After the replay check, so a retry of an order that
  // was placed before the switch changed still gets its order. An old app ignores
  // the switches and may send these, so each is refused rather than quietly dropped:
  // the customer must not think the rider got a tip or a note they didn't.
  if (input.couponCode?.trim() || (input.tip ?? 0) > 0 || input.instructions?.trim()) {
    const features = await customerFeatures();
    if (input.couponCode?.trim() && !features["customer.promo_codes"]) throw new FeatureDisabledError("customer.promo_codes");
    if ((input.tip ?? 0) > 0 && !features["customer.tips"]) throw new FeatureDisabledError("customer.tips");
    if (input.instructions?.trim() && !features["customer.delivery_notes"]) throw new FeatureDisabledError("customer.delivery_notes");
  }

  // The platform-level gates, re-decided here.
  //
  // The checkout screen has its own copies of these — `checkoutBlocked` — and
  // they are advisory, exactly like every other rule on that screen. Three
  // things get past them: a tab that was already open when ops flipped the
  // pause, a stale basket placed later, and any direct POST to /api/orders.
  // Every other checkout rule in this file is already re-decided server-side;
  // these two were the omissions.
  const settings = await getSettings();
  if (!settings.acceptingOrders) {
    throw new OrderRefused(
      "orders_paused",
      settings.maintenanceMessage.trim() ||
        "We're not accepting orders right now. Please try again shortly.",
    );
  }

  const { data: restaurant, error: restaurantError } = await supabase
    .from("restaurants")
    .select("id, slug, name, is_open, lat, lng, opening_time")
    .eq("slug", input.restaurantSlug)
    .eq("approved", true)
    .maybeSingle();

  if (restaurantError) throw restaurantError;
  if (!restaurant?.id) throw new Error("restaurant_not_found");
  if (!restaurant.is_open) throw new Error("restaurant_closed");
  // 0062: hours, weekly off, holidays and "closed for a while" — the reason,
  // in the customer's language. The order-line guard enforces the same rule.
  const status = await shopStatusNow(supabase, restaurant.id);
  if (status && status !== "open") {
    throw new OrderRefused("restaurant_closed", closedMessage(status, restaurant.opening_time ?? null));
  }

  if (!input.lines.length) throw new Error("empty_cart");

  // Delivery area. Measured from the address the customer is actually sending,
  // not the one they previewed with.
  //
  // `blocksOrder`, not `status === "out_of_range"`: an address with no pin, or
  // a shop pinned outside the city, refuses too. Measured from Bemetara's
  // centre (one city circle), so an unpinned in-town shop is not taken offline.
  // See `checkServiceArea`.
  const area = checkServiceArea({
    shop: restaurant,
    destination: input.address,
    radiusKm: settings.deliveryRadiusKm,
  });
  if (blocksOrder(area)) {
    throw new OrderRefused(
      "outside_delivery_area",
      outOfRangeMessage(area),
    );
  }

  // A line names its dish by `external_id`, or — for a dish the vendor added
  // in the app or portal, which has none — by its uuid. Matching only
  // external_id made every vendor-added dish unorderable ("invalid_items").
  // Same rule as manager-phone-orders.ts.
  const itemIds = [...new Set(input.lines.map((l) => l.itemId))];
  const uuidIds = itemIds.filter((id) => UUID_RE.test(id));
  const [byExternal, byId] = await Promise.all([
    readLiveDishes((live) =>
      live(
        supabase
          .from("menu_items")
          .select("id, external_id, name, price, discount_price, available")
          .eq("restaurant_id", restaurant.id)
          .in("external_id", itemIds)
      )
    ),
    uuidIds.length
      ? readLiveDishes((live) =>
          live(
            supabase
              .from("menu_items")
              .select("id, external_id, name, price, discount_price, available")
              .eq("restaurant_id", restaurant.id)
              .in("id", uuidIds)
          )
        )
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (byExternal.error) throw byExternal.error;
  if (byId.error) throw byId.error;
  const menuItems = [...(byExternal.data ?? []), ...(byId.data ?? [])];
  if (!menuItems.length) throw new Error("invalid_items");
  const itemFor = (itemId: string) =>
    menuItems.find((m) => m.external_id === itemId) ?? menuItems.find((m) => m.id === itemId);

  // Chosen variants and add-ons, so the minimum-order and coupon pre-checks see
  // the subtotal the database will charge (guard_order_item_insert prices the
  // lines itself, and refuses an invalid choice).
  const options = await loadChosenOptions(supabase, input.lines);

  // One unit price per line: the subtotal below and the order rows both use it.
  const unitPrices = input.lines.map((line) => {
    const item = itemFor(line.itemId);
    if (!item?.available || line.qty < 1) {
      throw new Error("invalid_items");
    }
    // A size or add-on of another dish is not a choice. (One that is only off sale
    // is left to the guard, whose refusal names it.)
    const mine = (o: PricedOption | undefined): PricedOption => {
      if (!o || o.menuItemId !== item.id) throw new Error("invalid_items");
      return o;
    };
    const variant = line.variantId ? mine(options.variants.get(line.variantId)) : null;
    const addons = (line.addonIds ?? []).map((id) => mine(options.addons.get(id)));
    return linePrice(item, variant, addons);
  });
  const itemSubtotal = input.lines.reduce((sum, line, i) => sum + unitPrices[i] * line.qty, 0);

  // The minimum order, against the subtotal the SERVER just derived from its
  // own prices — not the one the browser previewed with. Without this the
  // policy was advisory: a ₹40 basket placed from a stale tab or a script was
  // accepted and dispatched at a loss.
  if (settings.minOrder > 0 && itemSubtotal < settings.minOrder) {
    throw new OrderRefused(
      "below_minimum",
      `Orders start at ${formatINR(settings.minOrder)} — add ${formatINR(
          settings.minOrder - itemSubtotal,
        )} more to place this one.`,
    );
  }

  // The client may ASK to pay online; whether that is on offer is the server's
  // call. Asking while it is switched off (or unconfigured) is refused loudly
  // rather than quietly downgraded to COD — silently changing how someone pays
  // is its own kind of wrong.
  const wantsOnline = input.paymentMethod === "online";
  if (wantsOnline && !(await onlinePaymentsEnabled())) {
    throw new Error("online_payments_unavailable");
  }
  const paymentMethod: PaymentMethod = wantsOnline ? "online" : "cod";

  // A coupon is checked BEFORE anything is written, against the subtotal the
  // server just derived rather than the one the browser previewed with. The
  // order cannot be rolled back later — a customer has no DELETE on `orders`,
  // by design — so a code that is going to be refused has to be refused while
  // there is still nothing to undo. Charging someone full price for an order
  // they placed expecting a discount is the same wrong as quietly downgrading
  // how they pay, and gets the same answer: refuse loudly.
  //
  // It also has to happen before the cash-ceiling check below, because the
  // discount is what decides whether this order is over the ceiling: a ₹320
  // basket with a ₹50 code is ₹270 of cash at the door.
  const wantsCoupon = input.couponCode?.trim();
  let previewDiscount = 0;
  if (wantsCoupon) {
    // Asked exactly as the checkout's "apply code" button asks. The redemption below
    // re-derives the amount from the order's own rows either way.
    const preview = await evaluateCouponForBasket(
      wantsCoupon,
      itemSubtotal,
      restaurant.id,
      input.lines.map((line) => ({
        menuItemId: itemFor(line.itemId)!.id,
        qty: line.qty,
        variantId: line.variantId ?? null,
        addonIds: line.addonIds ?? [],
      })),
    );
    if (!preview.ok) throw new CouponRejected(preview.error as CouponFailure, preview.discount);
    previewDiscount = Math.max(0, Math.round(preview.discount ?? 0));
  }

  // Charges are derived here from the live platform settings and the DB's own
  // prices — the client sends items and a tip, never an amount. This is the
  // authoritative bill: whatever fee/tax/threshold the admin set applies here. After the
  // coupon, because the tax is on the food after the discount.
  const charges = computeChargesWith(settings, itemSubtotal, input.tip ?? 0, previewDiscount);

  // What this shop takes, and up to what amount in cash. Re-read from the
  // database on every order: the rules the browser was shown may be minutes
  // old, and an admin who has just switched cash off for a shop expects that to
  // hold from the next order, not the next page load.
  const rules = await getVendorPaymentRules(restaurant.id);
  const payable = Math.max(0, charges.total - previewDiscount);

  // Nothing has been written yet: the customer sees the real total before it becomes
  // an order. Asked before the wallet and the cash limit, which are judged on this
  // total: refusing "more points than the bill" against a bill the customer hasn't
  // seen would leave them with no way forward.
  if (typeof input.expectedTotal === "number" && input.expectedTotal !== payable) {
    throw new OrderTotalChanged(
      {
        subtotal: itemSubtotal,
        deliveryFee: charges.deliveryFee,
        taxes: charges.taxes,
        tip: charges.tip,
        discount: previewDiscount,
        total: payable,
      },
      {
        fees: {
          deliveryFee: settings.deliveryFee,
          taxRate: settings.taxRate,
          taxAfterDiscount: settings.taxAfterDiscount,
          freeDeliveryThreshold: settings.freeDeliveryThreshold,
          minOrder: settings.minOrder,
        },
        lines: input.lines.map((line, i) => ({
          itemId: line.itemId,
          variantId: line.variantId ?? null,
          addonIds: line.addonIds ?? [],
          price: unitPrices[i],
        })),
      },
    );
  }

  // The wallet, checked while there is still nothing to undo. A preview, like the
  // coupon's: the spend below is the write that decides, under a lock. Points go with
  // cash only for now: the gateway charges an online order's whole total.
  if (walletPoints > 0) {
    if (paymentMethod !== "cod") {
      throw new OrderRefused("wallet_refused", walletSpendMessage("cash_orders_only"));
    }
    if (!(await walletIsOnFor(user.id))) {
      throw new OrderRefused("wallet_refused", walletSpendMessage("wallet_off"));
    }
    const balance = await readWalletBalance(user.id);
    if (walletPoints > balance) {
      throw new OrderRefused("wallet_refused", walletSpendMessage("insufficient", balance));
    }
    if (walletPoints > payable) {
      throw new OrderRefused("wallet_refused", walletSpendMessage("over_bill"));
    }
  }

  // The cash limit is judged on the cash the rider will actually collect (0194, 0198).
  const refusal = refusePayment(rules, paymentMethod, cashDue(payable, walletPoints));
  if (refusal) throw new PaymentRefused(refusal, rules);

  const base: Record<string, unknown> = {
    customer_id: user.id,
    restaurant_id: restaurant.id,
    status: "placed",
    // Sent for clarity only: for a customer session the database zeroes both at
    // insert and recompute_order_total() derives them from platform_settings
    // (0180, 0214), with the same arithmetic as computeChargesWith().
    delivery_fee: charges.deliveryFee,
    tax_amount: charges.taxes,
    // Placeholder: recompute_order_total() below writes the authoritative sum.
    total: 0,
    address: input.address,
  };

  // `payment_status` is deliberately not sent: the 0025 insert trigger pins it
  // to 'pending' for anything holding a user JWT, so sending it would be theatre.
  const insertOrder = (
    withTip: boolean,
    withPayment: boolean,
    withIdempotency: boolean,
  ) =>
    supabase
      .from("orders")
      .insert({
        ...base,
        ...(withTip ? { tip: charges.tip } : {}),
        ...(withPayment ? { payment_method: paymentMethod } : {}),
        ...(withIdempotency && input.idempotencyKey
          ? { idempotency_key: input.idempotencyKey }
          : {}),
      })
      .select("id")
      .single();

  const withTip = !columnKnownMissing(TIP_COLUMN);
  let withPayment = !columnKnownMissing(PAYMENT_COLUMNS);
  let withIdempotency = !columnKnownMissing(IDEMPOTENCY_COLUMN);

  let { data: order, error: orderError } = await insertOrder(
    withTip,
    withPayment,
    withIdempotency,
  );

  if (orderError && isMissingColumn(orderError) && withIdempotency) {
    // Migration 0049 hasn't been applied. Proceed without a key rather than
    // refuse the order over a dedup guarantee this database can't yet keep.
    rememberColumn(IDEMPOTENCY_COLUMN, false);
    withIdempotency = false;
    ({ data: order, error: orderError } = await insertOrder(
      withTip,
      withPayment,
      false,
    ));
  }

  if (orderError && isMissingColumn(orderError) && withPayment) {
    // Migration 0025 hasn't been applied. COD is what this database can record,
    // so a COD order proceeds unchanged; an online one cannot be taken at all.
    rememberColumn(PAYMENT_COLUMNS, false);
    if (paymentMethod === "online")
      throw new Error("online_payments_unavailable");
    withPayment = false;
    ({ data: order, error: orderError } = await insertOrder(
      withTip,
      false,
      withIdempotency,
    ));
  }

  if (orderError && isMissingColumn(orderError) && withTip) {
    // Migration 0013 hasn't been applied. We can still take the order — but we
    // cannot take the tip, because there is nowhere to put it and charging for
    // something we can't record is exactly the bug this replaced. Refuse the tip
    // loudly instead of pocketing it silently.
    rememberColumn(TIP_COLUMN, false);
    if (charges.tip > 0) throw new Error("tip_unsupported");
    ({ data: order, error: orderError } = await insertOrder(
      false,
      withPayment,
      withIdempotency,
    ));
  }

  if (orderError?.code === UNIQUE_VIOLATION && input.idempotencyKey) {
    // Lost a race against another request carrying the same key — that other
    // request is the one that actually placed the order. Hand back what it
    // created rather than telling this customer their order failed.
    const { data: existing, error: raceError } = await supabase
      .from("orders")
      .select("id")
      .eq("customer_id", user.id)
      .eq("idempotency_key", input.idempotencyKey)
      .maybeSingle();
    if (!raceError && existing) {
      const already = await finishedReplay(supabase, existing.id);
      if (already) return already;
      throw new Error("order_in_progress");
    }
  }

  if (orderError) throw orderError;
  if (!order) throw new Error("order_not_created");

  const orderItems = input.lines.map((line, i) => {
    const item = itemFor(line.itemId)!;
    const hasOptions = Boolean(line.variantId) || (line.addonIds?.length ?? 0) > 0;
    return {
      order_id: order.id,
      menu_item_id: item.id,
      name: item.name,
      qty: line.qty,
      // What was actually charged, discount, size and add-ons included — this is
      // the price a later reorder/order-history view snapshots, and it must match
      // what itemSubtotal above billed. guard_order_item_insert re-derives it (and
      // the name) from the database for a customer; it lets an admin account's own
      // order through as sent, so what is sent has to be the full price.
      price: unitPrices[i],
      ...(hasOptions
        ? { options: { variantId: line.variantId ?? null, addonIds: line.addonIds ?? [] } }
        : {}),
    };
  });

  const { error: itemsError } = await supabase
    .from("order_items")
    .insert(orderItems);
  if (itemsError) {
    // The order row is already real. Left alone it is an empty `placed` order the
    // customer cannot delete and the kitchen board would show.
    await discardHalfMadeOrder(order.id, { freeIdempotencyKey: true });
    // The guard's refusals (0062: shop closed, stock, schedule, options) are
    // the customer's to act on; anything else is a fault.
    const refusal = refusalFromItemError(String(itemsError.message ?? ""));
    if (refusal) throw new OrderRefused(refusal.code, refusal.message);
    throw itemsError;
  }

  // Now apply it for real. The pre-check above priced it; this is the write
  // that decides, and it re-derives the amount from the rows just inserted.
  //
  // A refusal here is a race the pre-check cannot cover — the last use of the
  // code landed on another request in between. The customer agreed to the price
  // with the code, so the order is cancelled before anyone has heard of it, the
  // way a refused wallet spend is below, and they are told why. Cancelling puts
  // the stock back (0062) and, had the code been taken after all with the answer
  // lost, gives its use back (0161 counts no cancelled order).
  if (wantsCoupon) {
    const { data: applied, error: couponError } = await supabase.rpc("apply_coupon_to_order", {
      oid: order.id,
      coupon: wantsCoupon,
    });
    const result = applied as { ok?: boolean; error?: string; minOrder?: number } | null;
    // `already_applied` on an order this request just made is this same code: an
    // earlier send of this very call went through.
    if (!result?.ok && result?.error !== "already_applied") {
      await discardHalfMadeOrder(order.id, { freeIdempotencyKey: true });
      if (couponError) throw couponError;
      throw new CouponRejected((result?.error ?? "invalid") as CouponFailure, result?.minOrder);
    }
  }

  // Runs whether or not a coupon applied — the RPC recomputes on success, and
  // this is what sets the total in every other case. Idempotent either way.
  const { error: totalError } = await supabase.rpc("recompute_order_total", {
    oid: order.id,
  });
  if (totalError) {
    // Without a total this is a ₹0 order on the kitchen's board. Same answer as a
    // failed items insert: the customer is told it failed, so it must not exist.
    await discardHalfMadeOrder(order.id, { freeIdempotencyKey: true });
    throw totalError;
  }

  // The points, once the bill is final and before anyone is told about the order. One
  // transaction: both row locks, the check, the debit, the ledger row and the order's
  // own column. The order row itself was written above by the customer's session, so its
  // triggers apply, and it can't share this transaction. So a refusal here (a second
  // checkout spent the points a moment ago) cancels the order nobody has heard of yet,
  // the way a failed items insert does. A crash in between leaves a real order with the
  // whole bill still due, never points taken with nothing to show for it, and a retry
  // of the same checkout finishes the job (above).
  if (walletPoints > 0) {
    const spent = await spendOnOrder(user.id, order.id, walletPoints);
    if (!spent.ok) {
      await discardHalfMadeOrder(order.id, { freeIdempotencyKey: true });
      throw new OrderRefused("wallet_refused", walletSpendMessage(spent.error, spent.balance));
    }
  }

  // The rider's note. After the order is whole, and never allowed to fail it:
  // `saveOrderInstructions` reports its own failures.
  await saveOrderInstructions({
    orderId: order.id,
    customerId: user.id,
    instructions,
    address: input.address,
  });

  // Dishes this order took to (or below) their low-stock level: tell the
  // kitchen once, not on every order (requirements §7.6, §13). Only now that the
  // order stands: a refused code or refused points put the stock back.
  deferNotify(() => alertLowStock(order.id, menuItems.map((m) => m.id)));

  // Announce it. Fire-and-forget by contract (order-events swallows its own
  // failures), and deliberately not awaited as a pair with the insert: the
  // order is already real, and a push outage must not fail a placed order.
  deferNotify(() => notifyOrderPlaced(order.id));

  // The vendor is alerted only once the order is actually theirs to cook. A COD
  // order is actionable immediately; an online one is not until the money
  // lands, and settlePayment() raises the alert then. Without this split a
  // kitchen would be rung for every abandoned checkout.
  if (paymentMethod === "cod") {
    deferNotify(() => notifyVendorNewOrder(order.id, input.lines.length));
  }

  const created = await getOrderById(order.id);
  if (!created) throw new Error("order_not_found");
  return created;
}

/**
 * A shop that is switched off is hidden from customers, and its name went with it:
 * past orders and receipts read "Restaurant". These are orders the caller may
 * already see, so only the name and picture are filled in, never a link to the shop.
 */
async function withHiddenShopNames(orders: Order[]): Promise<Order[]> {
  const missing = [
    ...new Set(orders.filter((o) => !o.restaurants && o.restaurant_id).map((o) => o.restaurant_id as string)),
  ];
  if (!missing.length) return orders;
  try {
    const { data, error } = await createAdminClient()
      .from("restaurants")
      .select("id, name, image_url, accent_tint")
      .in("id", missing);
    if (error || !data) return orders;
    const byId = new Map(data.map((r) => [r.id as string, r]));
    return orders.map((o) => {
      const r = o.restaurants ? undefined : byId.get(o.restaurant_id as string);
      return r
        ? ({ ...o, restaurants: { slug: "", name: r.name, image_url: r.image_url, accent_tint: r.accent_tint } } as unknown as Order)
        : o;
    });
  } catch {
    return orders;
  }
}

/** Shop name and picture by order id, for the caller's own orders only (RLS picks them). */
export async function shopNamesForOrders(
  ids: string[]
): Promise<Record<string, { name: string; image: string | null; accent: string | null }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("orders").select("id, restaurant_id").in("id", ids);
  if (error) throw error;
  const shopIds = [...new Set((data ?? []).flatMap((o) => (o.restaurant_id ? [o.restaurant_id as string] : [])))];
  if (!shopIds.length) return {};
  const shops = await createAdminClient().from("restaurants").select("id, name, image_url, accent_tint").in("id", shopIds);
  if (shops.error) throw shops.error;
  const byId = new Map((shops.data ?? []).map((r) => [r.id as string, r]));
  return Object.fromEntries(
    (data ?? []).flatMap((o) => {
      const r = byId.get(o.restaurant_id as string);
      return r ? [[o.id as string, { name: r.name as string, image: r.image_url as string | null, accent: r.accent_tint as string | null }]] : [];
    })
  );
}

/** One order by id, or null if it doesn't exist OR isn't visible to the caller. */
export async function getOrderById(id: string): Promise<Order | null> {
  const supabase = await createClient();
  const data = await selectOrders<Record<string, unknown>>((columns) =>
    supabase
      .from("orders")
      .select(columns)
      .eq("id", id)
      .maybeSingle()
      .overrideTypes<Record<string, unknown>>(),
  );

  if (!data) return null;
  const row = data;
  const restaurants = row.restaurants;
  const restaurant = Array.isArray(restaurants) ? restaurants[0] : restaurants;
  return (await withHiddenShopNames([{ ...row, restaurants: restaurant ?? null } as Order]))[0];
}

/**
 * Orders visible to the current user. No explicit `where user = me` needed:
 * RLS already scopes the result to what this role may see. A customer gets
 * their own; a vendor gets its restaurant's; a driver gets active assignments.
 */
export async function listVisibleOrders(): Promise<Order[]> {
  const supabase = await createClient();
  const data = await selectOrders<Record<string, unknown>[]>((columns) =>
    supabase
      .from("orders")
      .select(columns)
      .order("created_at", { ascending: false })
      .overrideTypes<Record<string, unknown>[]>(),
  );

  return (data ?? []).map((row) => {
    const record = row as Record<string, unknown>;
    const restaurants = record.restaurants;
    const restaurant = Array.isArray(restaurants)
      ? restaurants[0]
      : restaurants;
    return { ...record, restaurants: restaurant ?? null } as Order;
  });
}

/**
 * The signed-in account's OWN orders — what the customer app means by "my
 * orders".
 *
 * Not the same question as `listVisibleOrders()`, and the difference only shows
 * up for an operator. "orders — read" (0001) grants an admin every row on the
 * platform, so the owner/developer account shopping through the customer app
 * saw the whole company's order book on /orders, with a stranger's delivery
 * sitting in the "Active" card. RLS is the ceiling on what may be read; this
 * query is the customer app choosing to stay under it and ask only for what the
 * screen actually claims to show.
 *
 * For a plain customer the two return exactly the same rows — the filter is
 * what RLS was already imposing — so this is the safe default for any
 * customer-facing surface.
 */
export async function listMyOrders(
  options: {
    /**
     * Page backwards from here — an ISO `created_at`, exclusive. The cursor is
     * a timestamp rather than an offset because the list is ordered by it and
     * a new order arriving mid-scroll would otherwise shift every page
     * boundary and show somebody the same row twice.
     */
    before?: string;
    limit?: number;
    /**
     * Only orders in one of these statuses. Home asks for the single newest
     * active order, which is far cheaper than paging the whole history and
     * filtering it afterwards.
     */
    statuses?: readonly string[];
  } = {},
): Promise<Order[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  // The Orders tab shows recent history, not a permanent archive — without a
  // cap this fetches every order a long-tenured customer has ever placed, in
  // full (items, restaurant), on every visit. An active order is always recent
  // by definition, so this cannot hide the Active card. Callers page past it
  // with `before`; 200 is the ceiling on what one request may ask for.
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 200);

  const data = await selectOrders<Record<string, unknown>[]>((columns) => {
    let query = supabase
      .from("orders")
      .select(columns)
      .eq("customer_id", user.id)
      .order("created_at", { ascending: false });
    if (options.before) query = query.lt("created_at", options.before);
    if (options.statuses?.length) query = query.in("status", [...options.statuses]);
    return query.limit(limit).overrideTypes<Record<string, unknown>[]>();
  });

  return withHiddenShopNames((data ?? []).map((row) => {
    const record = row as Record<string, unknown>;
    const restaurants = record.restaurants;
    const restaurant = Array.isArray(restaurants)
      ? restaurants[0]
      : restaurants;
    return { ...record, restaurants: restaurant ?? null } as Order;
  }));
}
