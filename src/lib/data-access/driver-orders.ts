import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { shortOrderId } from "@/lib/utils/order-map";
import { startOfIstDay } from "@/lib/utils/ist-time";
import { notifyRiderArriving, stopRiderRing } from "@/lib/notifications/order-events";
import type { DeliveryJob, DeliveryStop } from "@/lib/roles-data";
import { getSettings } from "@/lib/settings";
import { DEFAULT_SETTINGS } from "@/lib/settings-defaults";
import { roadDistanceKm } from "@/lib/rider/road-distance";
import { deferNotify } from "@/lib/notifications/defer";
import { captureError } from "@/lib/obs/emit";
import { haversineKm } from "@/lib/geo/distance";
import { isPlausibleFix } from "@/lib/geo/fix";
import { kitchenPrepMinutes } from "@/lib/orders/eta";
import {
  DISPATCH_COLUMNS,
  getOfferWindowSeconds,
  type OfferRow,
} from "@/lib/dispatch/rider-dispatch";
import { offerArea, roughPoint } from "@/lib/privacy/offer-area";
import { offerState, roadKmFallback } from "@/lib/rider/offer-window";
import { readRiderPresence, type RiderPresence } from "@/lib/data-access/rider-presence";
import {
  columnKnownMissing,
  isMissingColumn,
  rememberColumn,
} from "@/lib/data-access/schema-probe";
import {
  writeWithColumnFallback,
  type ColumnLatch,
} from "@/lib/data-access/column-fallback";
import type { RiderAvailability } from "@/lib/rider/availability";
import {
  isCashOrder,
  performDeliveryAction,
  recordCodCollection,
} from "@/lib/data-access/rider-delivery-actions";
import type { PaymentMethod, PaymentStatus } from "@/types";
import { riderBlockedByDocuments } from "@/lib/data-access/rider-document-block";
import { readOrderPoints, walletChangeState, type WalletChangeState } from "@/lib/data-access/wallet";
import { getFeatures } from "@/lib/features/flags.server";
import { cashDue } from "@/lib/wallet/money";

/**
 * Driver marketplace + active delivery, on live data.
 *
 * A driver can only *see* an order once a delivery is assigned to them (RLS:
 * is_active_driver_for). The "available orders" pool — orders ready for pickup
 * with no rider yet — is by design invisible to a driver under RLS, so we read
 * it here with the service-role client. Every function is role-gated by the
 * caller (server action / route handler checks role === "driver") and only ever
 * returns — or writes — the signed-in driver's own delivery.
 */

type Leg = "TO_PICKUP" | "TO_CUSTOMER";

/**
 * What the rider has to do about money at the door.
 *
 * `unconfirmed` is not hedging. It is an online order whose payment never
 * settled, which should not have reached a rider at all, and we refuse to guess
 * in either direction: telling a rider to collect from someone who already paid
 * charges that customer twice, and telling them to collect nothing hands the
 * food over for free. An operator has to break the tie.
 */
type CashInstruction = "collect" | "prepaid" | "unconfirmed";

export interface DriverPayment {
  instruction: CashInstruction;
  /**
   * Rupees to take at the door — zero unless the instruction is "collect", so
   * that a screen which renders this without checking still cannot invent a
   * demand for money. Since 0198 this is the cash due: the bill less any points.
   */
  collectAmount: number;
  /** Wallet points on this order (0198). 0 for most orders. */
  pointsUsed?: number;
  /** Points cover the whole bill: nothing to collect, and it wasn't paid online. */
  paidWithPoints?: boolean;
  /** Adding change to the customer's wallet (0198). Only on the active delivery. */
  walletChange?: WalletChangeState;
}

/**
 * The one sum from `paymentInstruction` to what the rider sees. An order the points
 * cover entirely is `prepaid` with `paidWithPoints`, so an older app that doesn't know
 * the flag still says "nothing to collect", which is the part that matters.
 */
export function driverPaymentFor(
  detail: ActiveOrderDetail,
  total: number | null | undefined,
  pointsUsed: number = detail.pointsUsed ?? 0
): DriverPayment {
  const due = cashDue(total, pointsUsed);
  let instruction = paymentInstruction(detail);
  // A row caught mid-update, with the points on it and the status not yet moved.
  if (instruction === "collect" && pointsUsed > 0 && due === 0) instruction = "prepaid";
  return {
    instruction,
    // orders.total is the authoritative bill (recompute_order_total) and includes the
    // tip, which on a cash order the rider also collects.
    collectAmount: instruction === "collect" ? due : 0,
    ...(pointsUsed > 0 ? { pointsUsed, paidWithPoints: due === 0 } : {}),
  };
}

interface DriverActive {
  job: DeliveryJob;
  leg: Leg;
  /**
   * Cash vs prepaid for THIS order. Nothing in the driver UI used to mention
   * payment at all, which was harmless only for as long as every order was COD:
   * the day online payment is switched on, a rider with no signal asks a
   * prepaid customer to pay a second time.
   */
  payment: DriverPayment;
  /**
   * Where the leg ENDS is not here: it is
   * `job.pickup` or `job.drop`, chosen by `leg`. There used to be a separate
   * `navigateTo` pin on this object, which meant the Navigate button and the
   * address printed above it were two different facts about the same place and
   * could disagree — and did, because only one of them carried a street line.
   */
  /**
   * The customer's phone, for the Call control — which was likewise inert.
   *
   * On the ACTIVE delivery only, and read in its own query rather than added to
   * `ORDER_SELECT`, because that column list also
   * feeds the available pool, and every customer's number is not something to
   * ship to every rider who opens the board.
   */
  customerPhone: string | null;
  /** The customer's note for the rider. On the job they hold only, never on an offer. */
  instructions: string | null;
}

/** Another delivery the rider holds (staff can assign more than one), waiting its turn. */
export interface AlsoActive {
  job: DeliveryJob;
  leg: Leg;
}

/** An order in the open pool, plus whether dispatch is holding it for this rider. */
interface AvailableJob extends DeliveryJob {
  /**
   * Cash or prepaid, so an offer can say what the rider would be collecting
   * BEFORE they accept. Same rule as the active delivery's `payment` — it comes
   * from `paymentInstruction` — but the pickup code and the customer's number
   * stay out of the pool: only how they're paying is needed to weigh a job.
   */
  payment: DriverPayment;
  /**
   * True while this order is inside its exclusivity window and the window
   * belongs to the rider reading the board. Orders held for *somebody else* are
   * not flagged — they are simply not in the list.
   */
  reservedForYou: boolean;
}

/**
 * A pickup this rider has been given advance notice of: the kitchen has
 * accepted it and is cooking, and dispatch picked this rider to collect it.
 *
 * The board could not show these before, because nothing existed before `ready`
 * — which is the moment the food is already on the pass. This is the difference
 * between a rider who is at the counter when the bag is and one who is told
 * about it afterwards.
 */
interface UpcomingPickup {
  job: DeliveryJob;
  /**
   * Minutes the kitchen still needs, from `accepted_at` plus this shop's prep
   * leg — the same model the customer's countdown is built on. Null when the
   * order has no acceptance stamp to measure from.
   */
  readyInMinutes: number | null;
}

export interface DriverBoardData {
  available: AvailableJob[];
  /** Accepted by a kitchen, offered to this rider, not packed yet. */
  upcoming: UpcomingPickup[];
  /** The job to work on now: food already collected comes before a pickup. */
  active: DriverActive | null;
  /** Everything else the rider holds, so food they are carrying is never off the screen. */
  alsoActive: AlsoActive[];
  // `earnings` used to sit here beside `trips`, and a money figure does not
  // belong on a salaried rider's board (see the "Salary model on the board"
  // task in build-plan.ts) — so the FIELD is gone, not merely the tile that
  // rendered it. onlineHours (5.5) and rating (4.8) went earlier, for a
  // different reason: they were constants, identical for every driver forever,
  // standing in for two things this platform has never tracked.
  today: { trips: number };
  /**
   * Whether this rider is in a shift, and until when they are on a break.
   * Not read by `getDriverBoard`: `rider-status.ts` imports this module, so the
   * page adds it from `getRiderAvailability`.
   */
  availability: RiderAvailability;
}

/** What `getDriverBoard` itself produces: the board without the rider's availability. */
export type DriverJobsBoard = Omit<DriverBoardData, "availability">;

type AdminClient = ReturnType<typeof createAdminClient>;

function one<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
}

/**
 * The pickup end, as `ORDER_SELECT` reads it.
 *
 * `address` is the vendor's own reverse-geocoded street line (migration 0009,
 * the same migration as `lat`/`lng` — which is why it can ride the existing
 * geo probe rather than needing one of its own). `landmark`/`pincode` are 0017
 * and are deliberately NOT here: adding them would widen this query's probe
 * group from "has 0009 and 0013" to "has 0017 as well", so a database at 0016
 * would silently lose shop coordinates and the tip to gain a landmark.
 */
interface OrderShop {
  name: string;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
}

interface OrderRow {
  id: string;
  total: number;
  delivery_fee?: number;
  tax_amount?: number;
  tip?: number;
  address: { label?: string; line?: string; lat?: number; lng?: number } | null;
  restaurants: OrderShop | OrderShop[] | null;
  profiles: { full_name: string | null } | { full_name: string | null }[] | null;
  order_items: { qty: number }[];
}

/** Pickup → drop, when both ends are known. Never a stand-in number. */
function jobDistance(r: OrderRow): number | undefined {
  const shop = one(r.restaurants);
  const from =
    typeof shop?.lat === "number" && typeof shop?.lng === "number"
      ? { lat: shop.lat, lng: shop.lng }
      : null;
  const to =
    typeof r.address?.lat === "number" && typeof r.address?.lng === "number"
      ? { lat: r.address.lat, lng: r.address.lng }
      : null;

  if (!from || !to) return undefined;
  return Math.round(haversineKm(from, to) * 10) / 10;
}

/** Trimmed, or undefined — never an empty string a card would render as a gap. */
function text(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

function toJob(r: OrderRow): DeliveryJob {
  const shop = one(r.restaurants);
  const restaurant = shop?.name ?? "Kitchen";
  const customer = one(r.profiles)?.full_name?.trim() || "Customer";
  const items = (r.order_items ?? []).reduce((n, i) => n + i.qty, 0);

  // Both ends carry a findable address now. They did not before: `pickupArea`
  // was the shop's NAME (so the pickup line said "Saffron Kitchen" twice and
  // never said where it was) and `dropArea` was `address.label ?? address.line`
  // — which meant a rider whose customer had saved their address as "Home" was
  // handed the word "Home" and expected to deliver to it. The street line the
  // customer actually typed at checkout, flat number and entry code included,
  // was in the row the whole time and was being thrown away by that `??`.
  const pickup: DeliveryStop = {
    area: restaurant,
    address: text(shop?.address),
    point: pointOf(shop?.lat, shop?.lng) ?? undefined,
  };
  const drop: DeliveryStop = {
    area: text(r.address?.label) ?? "Delivery",
    address: text(r.address?.line),
    point: pointOf(r.address?.lat, r.address?.lng) ?? undefined,
  };

  return {
    id: r.id,
    code: `#${shortOrderId(r.id)}`,
    restaurant,
    pickup,
    drop,
    // Was hardcoded to 2.5 for every job, on every screen, forever.
    distanceKm: jobDistance(r),
    items,
    customer,
  };
}

/** The same job before it is taken: the locality and no name (see offer-area.ts). */
function toOfferedJob(r: OrderRow): DeliveryJob {
  const job = toJob(r);
  return {
    ...job,
    drop: {
      area: offerArea(r.address) ?? "Delivery address",
      point: roughPoint(job.drop.point) ?? undefined,
    },
    customer: "Customer",
  };
}

/**
 * `profiles` is disambiguated by name because `orders` has two foreign keys to
 * it: `customer_id` and `placed_by` (migration 0029). A bare `profiles(...)`
 * embed is a hard PGRST201 from PostgREST, not a missing column, so the legacy
 * retry below cannot rescue it — the whole board 500s. The rider needs the
 * person receiving the food, which is `customer_id`; `placed_by` is the staff
 * account that typed a phone order.
 */
const ORDER_SELECT =
  "id, total, delivery_fee, tax_amount, tip, address, restaurants(name, address, lat, lng), profiles!orders_customer_id_fkey(full_name), order_items(qty)";

/**
 * The same query for a database that predates migrations 0009 (shop coords) and
 * 0013 (tip). Without this, asking for a column that doesn't exist is a hard 400
 * and the board silently shows a driver no jobs at all.
 */
const ORDER_SELECT_LEGACY =
  "id, total, delivery_fee, tax_amount, address, restaurants(name), profiles!orders_customer_id_fkey(full_name), order_items(qty)";

let ordersHaveGeoAndTip: boolean | null = null;

/** Run a driver-board order query, retrying on the pre-0009/0013 column set. */
async function selectJobs<T>(
  run: (columns: string) => PromiseLike<{ data: T | null; error: { code?: string } | null }>
): Promise<T | null> {
  if (ordersHaveGeoAndTip !== false) {
    const { data, error } = await run(ORDER_SELECT);
    if (!error) {
      ordersHaveGeoAndTip = true;
      return data;
    }
    if (!isMissingColumn(error)) throw error;
    ordersHaveGeoAndTip = false;
  }

  const { data, error } = await run(ORDER_SELECT_LEGACY);
  if (error) throw error;
  return data;
}

/** The 0025 payment columns arrive together, so one probe key covers both. */
export const PAYMENT_COLUMNS = "orders.payment_method";
/** `deliveries.driver_location_source` arrives with 0026. */
export const LOCATION_SOURCE_COLUMN = "deliveries.driver_location_source";
/** `deliveries.distance_source` arrives with 0082 (`distance_km` itself is 0081). */
const DISTANCE_SOURCE_COLUMN = "deliveries.distance_source";
/**
 * `deliveries.pickup_method` / `delivery_method` / `correction_reason` arrive
 * together with 0081, so one probe key covers the three.
 */
export const HANDOVER_COLUMNS = "deliveries.pickup_method";
/** Postgres check_violation — what guard_delivery_transition (0081) raises. */
const CHECK_VIOLATION = "23514";

/** The schema-probe latch for one key, in the shape `writeWithColumnFallback` takes. */
export function latchFor(key: string): ColumnLatch {
  return {
    knownMissing: () => columnKnownMissing(key),
    remember: (present) => rememberColumn(key, present),
  };
}

interface ActiveOrderRow {
  payment_method?: PaymentMethod | null;
  payment_status?: PaymentStatus | null;
}

export interface ActiveOrderDetail {
  method: PaymentMethod | null;
  status: PaymentStatus | null;
  /**
   * Whether this database has the 0025 payment columns at all. Separating this
   * from a null `method` matters: "there is no such thing as an online order
   * here" and "we asked and got nothing back" look identical in the row and are
   * not remotely the same answer.
   */
  paymentColumns: boolean;
  /** False when the order row could not be read back. */
  found: boolean;
  /** Wallet points on this order (0198). */
  pointsUsed?: number;
}

/**
 * How the customer is paying for the *active* order — kept out of ORDER_SELECT,
 * which also feeds the available pool. The payment pair is probed rather than
 * assumed, because 0025 may not have been applied here.
 */
export async function activeOrderDetail(
  supabase: AdminClient,
  orderId: string
): Promise<ActiveOrderDetail> {
  const read = (columns: string) =>
    supabase
      .from("orders")
      .select(columns)
      .eq("id", orderId)
      .maybeSingle()
      .overrideTypes<ActiveOrderRow>();

  const pointsUsed = (await readOrderPoints(supabase, [orderId])).get(orderId) ?? 0;
  const shape = (row: ActiveOrderRow | null, paymentColumns: boolean) => ({
    method: row?.payment_method ?? null,
    status: row?.payment_status ?? null,
    paymentColumns,
    found: row !== null,
    pointsUsed,
  });

  if (!columnKnownMissing(PAYMENT_COLUMNS)) {
    const { data, error } = await read("payment_method, payment_status");
    if (!error) {
      rememberColumn(PAYMENT_COLUMNS, true);
      return shape(data, true);
    }
    if (!isMissingColumn(error)) throw error;
    rememberColumn(PAYMENT_COLUMNS, false);
  }

  const { data, error } = await read("id");
  if (error) throw error;
  return shape(data as ActiveOrderRow | null, false);
}

/** A pin, or null when this end has never been placed on a map. */
export function pointOf(
  lat: number | null | undefined,
  lng: number | null | undefined
): { lat: number; lng: number } | null {
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

/**
 * The customer's number for one claimed order.
 *
 * Its own query, scoped to the order the rider is actually carrying. Failure is
 * soft: a rider whose Call button is disabled is worse off than one who can
 * call, but not as badly off as one whose whole board fails to load.
 */
export async function activeCustomerPhone(
  supabase: AdminClient,
  orderId: string
): Promise<string | null> {
  const { data, error } = await supabase
    .from("orders")
    .select("profiles!orders_customer_id_fkey(phone)")
    .eq("id", orderId)
    .maybeSingle()
    .overrideTypes<{ profiles: { phone: string | null } | { phone: string | null }[] | null }>();

  if (error) return null;
  return one(data?.profiles)?.phone?.trim() || null;
}

/** Cash-at-the-door, decided from what the database actually knows. */
export function paymentInstruction(detail: ActiveOrderDetail): CashInstruction {
  // We asked and got nothing. No opinion, and no guessing: collecting from
  // someone who has already paid and handing over free food are both real
  // losses, and choosing between them is an operator's call, not a default.
  if (!detail.found) return "unconfirmed";

  // Before 0025 there was no way to pay online at all, so an order on a
  // database without those columns is COD by construction — genuinely known,
  // not merely unknown.
  if (!detail.paymentColumns) return "collect";

  // Settled either way: the money is with us, or back with the customer.
  // Checked first so it holds whatever the method says.
  if (detail.status === "paid" || detail.status === "refunded") return "prepaid";
  if (detail.method === "cod") return "collect";

  // Authorized: the gateway is holding the customer's money and capturing it is
  // our problem, not the rider's. Nothing to take at the door.
  if (detail.status === "authorized") return "prepaid";

  // Online, and the money never arrived. This order should not have reached a
  // rider; say so rather than pick a side.
  return "unconfirmed";
}

/**
 * The delivery note ops added for the drop (0142), for the rider on the job.
 * Read on its own so a database without the column loses only the note.
 */
async function readOpsAddressNote(
  supabase: ReturnType<typeof createAdminClient>,
  orderId: string
): Promise<string | undefined> {
  const { data, error } = await supabase.from("orders").select("ops_address_note").eq("id", orderId).maybeSingle();
  if (error) return undefined;
  return text((data as { ops_address_note: string | null } | null)?.ops_address_note);
}

/**
 * How each open order is being paid for, in one query for the whole pool.
 *
 * The same probe-and-fall-back as `activeOrderDetail` (0025 may not be applied
 * here), and the same `paymentInstruction` decides — so an offer and the active
 * delivery it becomes can never disagree about whether to take cash. A failed
 * read comes back as "unconfirmed" rather than throwing: a board that can't say
 * how an order is paid is still a board.
 */
export async function readPoolPayments(
  supabase: AdminClient,
  orders: { id: string; total?: number }[]
): Promise<Map<string, DriverPayment>> {
  const out = new Map<string, DriverPayment>();
  if (orders.length === 0) return out;
  const ids = orders.map((o) => o.id);
  // A read that fails here says "unconfirmed" below rather than a wrong amount.
  let points: Map<string, number> | null = null;
  try {
    points = await readOrderPoints(supabase, ids);
  } catch {
    points = null;
  }
  const fromDetail = (o: { id: string; total?: number }, detail: ActiveOrderDetail): DriverPayment =>
    points
      ? driverPaymentFor(detail, o.total, points.get(o.id) ?? 0)
      : { instruction: "unconfirmed", collectAmount: 0 };

  type PayRow = {
    id: string;
    payment_method?: PaymentMethod | null;
    payment_status?: PaymentStatus | null;
  };
  const detailFor = (
    row: PayRow | undefined,
    paymentColumns: boolean
  ): ActiveOrderDetail => ({
    method: row?.payment_method ?? null,
    status: row?.payment_status ?? null,
    paymentColumns,
    found: row !== undefined,
  });

  if (!columnKnownMissing(PAYMENT_COLUMNS)) {
    const { data, error } = await supabase
      .from("orders")
      .select("id, payment_method, payment_status")
      .in("id", ids)
      .overrideTypes<PayRow[]>();
    if (!error) {
      rememberColumn(PAYMENT_COLUMNS, true);
      const byId = new Map((data ?? []).map((r) => [r.id, r]));
      for (const o of orders) out.set(o.id, fromDetail(o, detailFor(byId.get(o.id), true)));
      return out;
    }
    if (!isMissingColumn(error)) {
      for (const o of orders) out.set(o.id, fromDetail(o, detailFor(undefined, true)));
      return out;
    }
    rememberColumn(PAYMENT_COLUMNS, false);
  }

  // Before 0025: no online payment existed, so every order is cash.
  for (const o of orders) {
    out.set(o.id, fromDetail(o, detailFor({ id: o.id }, false)));
  }
  return out;
}

/** The customer's note (0082). On its own, so a database without the column loses only the note. */
async function readDeliveryNote(supabase: AdminClient, orderId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("orders")
    .select("delivery_instructions")
    .eq("id", orderId)
    .maybeSingle()
    .overrideTypes<{ delivery_instructions: string | null }>();
  if (error) return null;
  return text(data?.delivery_instructions) ?? null;
}

export async function getDriverBoard(driverId: string): Promise<DriverJobsBoard> {
  const supabase = createAdminClient();

  // Riders are salaried, not paid per order — see the "Salary model on the
  // board" task in build-plan.ts. `getSettings()` is still read once here for
  // `defaultPrepMinutes`, which the upcoming-pickup cards need.
  const settings = await getSettings();

  // This driver's deliveries (assigned or picked up). One is worked at a time; staff can
  // assign more. Food already collected first (`picked_up` sorts after `assigned`), then
  // the oldest: the same order as the app's board (readActiveDelivery in rider-jobs.ts).
  type ActiveRow = { status: string; order: OrderRow | OrderRow[] | null };
  const activeRows = await selectJobs<ActiveRow[]>((columns) =>
    supabase
      .from("deliveries")
      .select(`status, order:orders(${columns})`)
      .eq("driver_id", driverId)
      .in("status", ["assigned", "picked_up"])
      .order("status", { ascending: false })
      .order("assigned_at", { ascending: true })
      .overrideTypes<ActiveRow[]>()
  );

  const legOf = (status: string): Leg => (status === "picked_up" ? "TO_CUSTOMER" : "TO_PICKUP");
  const activeRow = one(activeRows);
  const alsoActive: AlsoActive[] = (activeRows ?? []).slice(1).flatMap((r) => {
    const order = one(r.order);
    return order ? [{ job: toJob(order), leg: legOf(r.status) }] : [];
  });
  let active: DriverActive | null = null;
  if (activeRow) {
    const order = one(activeRow.order);
    if (order) {
      const leg = legOf(activeRow.status);
      const [detail, customerPhone, instructions] = await Promise.all([
        activeOrderDetail(supabase, order.id),
        activeCustomerPhone(supabase, order.id),
        readDeliveryNote(supabase, order.id),
      ]);
      const riderSwitch = (await getFeatures("driver", driverId))["driver.cod_change"] !== false;
      const walletChange = await walletChangeState(supabase, order.id, settings, riderSwitch);

      const job = toJob(order);
      const opsNote = await readOpsAddressNote(supabase, order.id);
      if (opsNote) job.drop = { ...job.drop, opsNote };
      active = {
        job,
        leg,
        payment: { ...driverPaymentFor(detail, order.total), walletChange },
        customerPhone,
        instructions,
      };
    }
  }

  const now = Date.now();
  // Offline: no offers, as on the app's board. `acceptDelivery` would refuse them. Null is
  // a database without 0081, where accept makes no presence check either.
  const presence = await readRiderPresence(driverId, now);
  const offline = presence !== null && !presence.online;

  // Available pool: orders that are ready and not already taken by a rider.
  const readyRows = offline
    ? []
    : await selectJobs<OrderRow[]>((columns) =>
        supabase
          .from("orders")
          .select(columns)
          .eq("status", "ready")
          .order("created_at", { ascending: true })
          .overrideTypes<OrderRow[]>()
      );
  const readyIds = (readyRows ?? []).map((r) => r.id);

  // Scoped to the orders on this board. This used to select every delivery on
  // the platform that had ever reached `assigned` — including every `delivered`
  // row ever written — to answer a question about at most a handful of ready
  // orders, so the cost of drawing one rider's board grew with the lifetime
  // order count. The set it produces is identical either way.
  const { data: taken } = readyIds.length
    ? await supabase
        .from("deliveries")
        .select("order_id, status")
        .in("order_id", readyIds)
        .in("status", ["assigned", "picked_up", "delivered"])
    : { data: [] };
  const takenIds = new Set((taken ?? []).map((d) => d.order_id as string));

  // Who each open order is currently held for. Empty map on a database without
  // 0042, which is exactly the old free-for-all: nothing is held, everything is
  // offered to everyone, first thumb wins.
  const [offers, declined] = await Promise.all([
    readOffers(supabase, readyIds),
    declinedByRider(supabase, driverId, readyIds),
  ]);
  const windowSeconds = await getOfferWindowSeconds();
  const stateOf = (orderId: string) =>
    offerState(driverId, offers.get(orderId), windowSeconds, new Date(now));

  const offered = (readyRows ?? []).filter((r) => {
    if (takenIds.has(r.id) || declined.has(r.id)) return false;
    // Held for somebody else: not shown at all, rather than shown and refused.
    return stateOf(r.id) !== "held";
  });
  const payments = await readPoolPayments(supabase, offered);

  const available: AvailableJob[] = offered.map((r) => ({
    ...toOfferedJob(r),
    payment: payments.get(r.id) ?? { instruction: "unconfirmed", collectAmount: 0 },
    reservedForYou: stateOf(r.id) === "mine",
  }));
  // Whatever is being held for this rider goes to the top — it is the one card
  // on the screen that will stop being theirs if they scroll past it.
  available.sort((a, b) => Number(b.reservedForYou) - Number(a.reservedForYou));

  const upcoming = offline
    ? []
    : await readUpcomingPickups(supabase, driverId, settings.defaultPrepMinutes, now);

  // Today's completed trips. A count, and only a count: this used to embed the
  // charge columns off every delivered order so it could total the day's
  // commission, which is a query (and a pre-migration fallback for `tip`) that
  // existed solely to produce a money figure the board no longer shows.
  // IST midnight: a rider's "today" is the Indian day, whatever zone the host runs in.
  const startOfDay = startOfIstDay();
  const { count } = await supabase
    .from("deliveries")
    .select("id", { count: "exact", head: true })
    .eq("driver_id", driverId)
    .eq("status", "delivered")
    .gte("delivered_at", startOfDay.toISOString());

  return {
    available,
    upcoming,
    active,
    alsoActive,
    today: { trips: count ?? 0 },
  };
}

/** Orders this rider has already turned down: they do not reappear on their board. */
export async function declinedByRider(
  supabase: AdminClient,
  driverId: string,
  orderIds: string[]
): Promise<Set<string>> {
  if (orderIds.length === 0) return new Set();
  const { data, error } = await supabase
    .from("delivery_events")
    .select("order_id")
    .eq("driver_id", driverId)
    .eq("kind", "rejected")
    .in("order_id", orderIds)
    .overrideTypes<{ order_id: string }[]>();
  // Missing table (no 0081): nothing has ever been rejected. Any other failure
  // costs the filter, never the board.
  if (error) return new Set();
  return new Set((data ?? []).map((r) => r.order_id));
}

/**
 * order id → who it is currently offered to, for the orders on this board.
 *
 * One query for the whole board rather than one per card. Soft-fails to an
 * empty map, which is the pre-dispatch behaviour — every ready order visible to
 * every rider — rather than an empty board.
 */
export async function readOffers(
  supabase: AdminClient,
  orderIds: string[]
): Promise<Map<string, OfferRow>> {
  const out = new Map<string, OfferRow>();
  if (columnKnownMissing(DISPATCH_COLUMNS) || orderIds.length === 0) return out;

  const { data, error } = await supabase
    .from("deliveries")
    .select("order_id, offered_driver_id, offered_at")
    // Scoped to the orders actually on this board. Reading every standing offer
    // would make the query grow with the platform rather than with the screen.
    .in("order_id", orderIds)
    .eq("status", "unassigned")
    .not("offered_driver_id", "is", null)
    .overrideTypes<
      { order_id: string; offered_driver_id: string | null; offered_at: string | null }[]
    >();

  if (error) {
    if (isMissingColumn(error)) rememberColumn(DISPATCH_COLUMNS, false);
    return out;
  }
  rememberColumn(DISPATCH_COLUMNS, true);

  for (const row of data ?? []) {
    out.set(row.order_id, {
      offeredDriverId: row.offered_driver_id,
      offeredAt: row.offered_at,
    });
  }
  return out;
}

interface UpcomingOrderRow extends OrderRow {
  accepted_at?: string | null;
  restaurants:
    | (OrderShop & { prep_minutes?: number | null })
    | (OrderShop & { prep_minutes?: number | null })[]
    | null;
}

/**
 * Pickups this rider has been given notice of: still cooking, offered to them.
 *
 * Gated on the 0042 probe, and that gate is what makes the rest of the query
 * safe to write plainly. `orders.accepted_at` is 0026 and
 * `restaurants.prep_minutes` is 0036, both of which any database carrying 0042
 * necessarily has — so this needs no fallback of its own, unlike the pool query
 * above, which has to work on environments as far back as 0008.
 *
 * A failure here costs the heads-up section, never the board.
 */
async function readUpcomingPickups(
  supabase: AdminClient,
  driverId: string,
  defaultPrepMinutes: number,
  now: number
): Promise<UpcomingPickup[]> {
  if (columnKnownMissing(DISPATCH_COLUMNS)) return [];

  try {
    const { data: mine, error } = await supabase
      .from("deliveries")
      .select("order_id")
      .eq("status", "unassigned")
      .eq("offered_driver_id", driverId)
      .overrideTypes<{ order_id: string }[]>();

    if (error) {
      if (isMissingColumn(error)) rememberColumn(DISPATCH_COLUMNS, false);
      return [];
    }
    rememberColumn(DISPATCH_COLUMNS, true);

    const ids = (mine ?? []).map((r) => r.order_id);
    if (ids.length === 0) return [];

    // `kitchen` only. An offer made at acceptance whose order has since become
    // `ready` belongs in the pool below, where it can actually be accepted —
    // showing it in both places would read as two jobs.
    const { data: rows } = await supabase
      .from("orders")
      .select(
        "id, total, delivery_fee, tax_amount, tip, address, accepted_at, restaurants(name, address, lat, lng, prep_minutes), profiles!orders_customer_id_fkey(full_name), order_items(qty)"
      )
      .in("id", ids)
      .eq("status", "kitchen")
      .order("accepted_at", { ascending: true })
      .overrideTypes<UpcomingOrderRow[]>();

    return (rows ?? []).map((r) => ({
      job: toOfferedJob(r),
      readyInMinutes: readyIn(r, defaultPrepMinutes, now),
    }));
  } catch {
    return [];
  }
}

/**
 * How much longer the kitchen needs, in whole minutes.
 *
 * `accepted_at` + this shop's prep leg, floored at zero — an order already past
 * its estimate reads as "any moment now", which is true, rather than as a
 * negative number. Null without an acceptance stamp: there is then nothing to
 * measure from, and quoting the raw prep time would restart the clock every
 * time the rider's board refreshed.
 */
export function readyIn(
  r: {
    accepted_at?: string | null;
    restaurants:
      | { prep_minutes?: number | null }
      | { prep_minutes?: number | null }[]
      | null;
  },
  defaultPrepMinutes: number,
  now: number
): number | null {
  const acceptedMs = r.accepted_at ? Date.parse(r.accepted_at) : Number.NaN;
  if (!Number.isFinite(acceptedMs)) return null;

  const prep = kitchenPrepMinutes({
    restaurantPrepMinutes: one(r.restaurants)?.prep_minutes,
    defaultPrepMinutes,
  });
  return Math.max(0, Math.round((acceptedMs + prep * 60_000 - now) / 60_000));
}

export type AcceptError =
  | "already_taken"
  | "not_ready"
  | "reserved"
  | "offer_expired"
  | "not_online"
  /** This rider is already carrying a delivery: one at a time. Only staff can add another. */
  | "active_delivery"
  /** This rider declined the order; it stays off their board and cannot be taken by them. */
  | "rejected"
  /**
   * The admin switched on `block_dispatch_on_expired_docs` (0086) and this
   * rider holds an expired document that applies to them.
   */
  | "documents_expired";

export type AcceptResult = { ok: true } | { ok: false; error: AcceptError };

export interface AcceptOptions {
  /** The offer window in seconds; the platform setting when omitted. */
  windowSeconds?: number;
  /** Injected clock, for tests. */
  now?: number;
  /**
   * The rider's presence, when the caller has already read it. `null` means
   * `rider_status` does not exist (a database without 0081), which is what the
   * app's route turns into 503 and the web portal turns into "no check".
   */
  presence?: RiderPresence | null;
  /** Set by `acceptDelivery` itself, on its one second look. */
  rowAppeared?: boolean;
  /** Tests: the routing server's base URL and the fetch used to reach it. */
  routingBaseUrl?: string;
  fetch?: typeof fetch;
  /** Tests: how a previous offeree's ring is stopped. */
  stopRing?: (driverId: string, orderId: string) => Promise<unknown>;
}

/**
 * Where the rider was when they tapped Accept, and how far the job is.
 *
 * Both are best-effort: no fresh position means no coordinates are written
 * (never an invented one), and an order whose shop or drop was never pinned has
 * no distance (never a stand-in number). Neither can stop a rider taking a job.
 */
interface AcceptContext {
  position: { lat: number; lng: number } | null;
  fixAt: string | null;
  /** The straight-line x 1.3 estimate, stored at once; routing upgrades it later. */
  distanceKm: number | null;
  /** The two ends the estimate came from, for the routing request. */
  route: { from: { lat: number; lng: number }; to: { lat: number; lng: number } } | null;
}

async function acceptContext(
  supabase: AdminClient,
  orderId: string,
  presence: RiderPresence | null
): Promise<AcceptContext> {
  let distanceKm: number | null = null;
  let route: AcceptContext["route"] = null;
  try {
    const { data, error } = await supabase
      .from("orders")
      .select("address, restaurants(lat, lng)")
      .eq("id", orderId)
      .maybeSingle()
      .overrideTypes<{
        address: { lat?: number; lng?: number } | null;
        restaurants:
          | { lat: number | null; lng: number | null }
          | { lat: number | null; lng: number | null }[]
          | null;
      }>();
    if (!error && data) {
      const shop = one(data.restaurants);
      const from = pointOf(shop?.lat, shop?.lng);
      const to = pointOf(data.address?.lat, data.address?.lng);
      if (from && to) {
        distanceKm = roadKmFallback(haversineKm(from, to));
        route = { from, to };
      }
    }
  } catch {
    // no distance is better than no accept
  }
  return {
    position: presence?.position ?? null,
    fixAt: presence?.fixAt ?? null,
    distanceKm,
    route,
  };
}

/** Which of the optional delivery columns this database has (see `writeAcceptRow`). */
interface AcceptColumns {
  /** `driver_location_source`, 0026 */
  source: boolean;
  /** `distance_km`, 0081 */
  handover: boolean;
  /** `distance_source`, 0082 */
  distanceSource: boolean;
}

/**
 * One write that takes a job (insert or claim), through all three optional-column
 * fallbacks at once: `driver_location_source` (0026), `distance_km` (0081) and
 * `distance_source` (0082).
 *
 * Nested oldest outside, newest inside, and that order matters. PostgREST names
 * one missing column per answer; whichever layer sees it latches its own column
 * missing and retries. If that was the wrong layer it is wrong only in the
 * direction that is also true, because each migration implies the older ones:
 * no 0081 means no 0082, no 0026 means neither. Nesting the other way would
 * latch `driver_location_source` missing on a database that has it, for the
 * life of the process.
 */
function writeAcceptRow<R extends { error: { code?: string; message?: string } | null }>(
  write: (columns: AcceptColumns) => PromiseLike<R>
): Promise<R> {
  return writeWithColumnFallback(latchFor(LOCATION_SOURCE_COLUMN), (source) =>
    writeWithColumnFallback(latchFor(HANDOVER_COLUMNS), (handover) =>
      writeWithColumnFallback(latchFor(DISTANCE_SOURCE_COLUMN), (distanceSource) =>
        write({ source, handover, distanceSource })
      )
    )
  );
}

/** The columns an accept writes, with the optional ones `writeAcceptRow` toggles. */
function acceptFields(ctx: AcceptContext, columns: AcceptColumns): Record<string, unknown> {
  return {
    ...(ctx.position
      ? {
          driver_lat: ctx.position.lat,
          driver_lng: ctx.position.lng,
          driver_location_at: ctx.fixAt,
        }
      : {}),
    // 'none' until a device reports: the tracking map then says "estimated"
    // instead of drawing a confident position. 'gps' when the rider's phone
    // told us where it was at the tap.
    ...(columns.source ? { driver_location_source: ctx.position ? "gps" : "none" } : {}),
    ...(columns.handover && ctx.distanceKm !== null ? { distance_km: ctx.distanceKm } : {}),
    ...(columns.handover && columns.distanceSource && ctx.distanceKm !== null
      ? { distance_source: "estimate" }
      : {}),
  };
}

interface OfferSnapshot {
  offeredDriverId: string | null;
  offeredAt: string | null;
}

/**
 * Upgrade the stored estimate to the routed distance. Runs after the response
 * (the rider already has the job): asks the routing server, and only if it
 * answers writes `distance_km` + `distance_source = 'road'`. Conditional on the
 * row still being this rider's and still carrying the estimate written at
 * acceptance, so a staff correction or a later write is never overwritten.
 * A failed or slow routing server leaves the estimate, which is the stored
 * fallback by design.
 */
async function upgradeToRoadDistance(
  supabase: AdminClient,
  deliveryId: string,
  driverId: string,
  ctx: AcceptContext,
  baseUrl: string,
  fetchImpl: typeof fetch | undefined
): Promise<void> {
  if (!ctx.route || ctx.distanceKm === null) return;
  if (columnKnownMissing(HANDOVER_COLUMNS)) return;
  const km = await roadDistanceKm(baseUrl, ctx.route.from, ctx.route.to, { fetch: fetchImpl });
  if (km === null) return;

  const estimate = ctx.distanceKm;
  await writeWithColumnFallback(latchFor(HANDOVER_COLUMNS), (handover) =>
    writeWithColumnFallback(latchFor(DISTANCE_SOURCE_COLUMN), (withSource) =>
      handover
        ? supabase
            .from("deliveries")
            .update({ distance_km: km, ...(withSource ? { distance_source: "road" } : {}) })
            .eq("id", deliveryId)
            .eq("driver_id", driverId)
            .eq("distance_km", estimate)
        : Promise.resolve({ error: null as { code?: string; message?: string } | null })
    )
  );
}

/**
 * What happens once a rider has the job: the previous offeree's ring stops (a
 * rider who was offered it and lost it to someone else would otherwise keep
 * ringing), and the stored estimate is upgraded to a routed distance.
 */
async function afterAccepted(
  supabase: AdminClient,
  args: {
    deliveryId: string | null;
    driverId: string;
    orderId: string;
    previousOfferee: string | null;
    ctx: AcceptContext;
  },
  opts: AcceptOptions
): Promise<void> {
  const { deliveryId, driverId, orderId, previousOfferee, ctx } = args;

  if (previousOfferee && previousOfferee !== driverId) {
    const stop = opts.stopRing ?? stopRiderRing;
    deferNotify(() => stop(previousOfferee, orderId));
  }

  if (deliveryId && ctx.route && ctx.distanceKm !== null) {
    // Read in the request (cached, one row): `cookies()` is not available inside
    // after(), and a settings read there would silently fall back to the default
    // server instead of the configured one.
    let baseUrl = opts.routingBaseUrl;
    if (!baseUrl) {
      try {
        baseUrl = (await getSettings()).routingBaseUrl;
      } catch {
        baseUrl = DEFAULT_SETTINGS.routingBaseUrl;
      }
    }
    const base = baseUrl;
    deferNotify(() =>
      upgradeToRoadDistance(supabase, deliveryId, driverId, ctx, base, opts.fetch)
    );
  }
}

/**
 * Claim a ready order: create the delivery row assigned to this driver, or turn
 * the standing offer into one.
 *
 * The rider must be online (`not_online`), on a database that can say so: with
 * no `rider_status` table the check is skipped, so the web portal does not stop
 * working between deploying this code and applying 0081 (the app's own route
 * refuses instead - see `acceptOffer`). The window is the platform setting.
 * A rider who rejected the order cannot take it (`rejected`): their board hides
 * it, and the API must agree with the board. With the admin setting
 * `block_dispatch_on_expired_docs` on, a rider holding an expired document
 * cannot either (`documents_expired`) — checked here, so the app route and the
 * web portal's action refuse alike.
 */
export async function acceptDelivery(
  driverId: string,
  orderId: string,
  opts: AcceptOptions = {}
): Promise<AcceptResult> {
  const supabase = createAdminClient();
  const now = opts.now ?? Date.now();

  const presence =
    opts.presence !== undefined ? opts.presence : await readRiderPresence(driverId, now);
  if (presence && !presence.online) return { ok: false, error: "not_online" };
  if (await riderBlockedByDocuments(driverId, new Date(now))) return { ok: false, error: "documents_expired" };

  // Guard against a double-claim race, and against taking an order dispatch is
  // currently holding for somebody else.
  //
  // This read used to filter to the claimed statuses, so it could not see the
  // `unassigned` row an offer now leaves behind — and the insert below would
  // then hit the unique constraint on `order_id` and report "already taken" for
  // an order nobody had taken. It reads the row whatever its status and decides
  // here instead.
  const { data: existing } = await supabase
    .from("deliveries")
    .select("id, status")
    .eq("order_id", orderId)
    .maybeSingle();

  if (existing && existing.status !== "unassigned") {
    return { ok: false, error: "already_taken" };
  }

  // The order itself must be ready for pickup. An offer can exist earlier, at
  // `kitchen`, purely as advance notice (see readUpcomingPickups) — the board
  // already withholds the Accept control until `ready`, but that's a UI choice,
  // not a guarantee. Without this check, a rider holding the order id from the
  // upcoming-pickups list could accept (or claim a standing offer) before the
  // kitchen has even started, or after the order was cancelled/delivered by
  // some other path, creating a live delivery nobody can act on correctly.
  const { data: order } = await supabase
    .from("orders")
    .select("status")
    .eq("id", orderId)
    .maybeSingle();
  if (order?.status !== "ready") {
    return { ok: false, error: "not_ready" };
  }

  const history = await ownHistory(supabase, orderId, driverId);
  if (history.has("rejected")) return { ok: false, error: "rejected" };

  let previousOfferee: string | null = null;
  if (existing) {
    const windowSeconds = opts.windowSeconds ?? (await getOfferWindowSeconds());
    const offer = await readOffer(supabase, existing.id);
    previousOfferee = offer?.offeredDriverId ?? null;
    // Fails closed: an offer we could not read is treated as somebody else's
    // (readOffer throws). The window is minutes long, so the cost of being
    // wrong is a rider waiting; the cost the other way is two riders sent to
    // the same shop.
    if (offer && offerState(driverId, offer, windowSeconds, new Date(now)) === "held") {
      // Held for someone else. If this rider's own window ran out first (the
      // sweep logged it as lapsed before re-offering) say so: "expired" tells
      // them they were too slow, "reserved" that it was never theirs.
      return {
        ok: false,
        error: history.has("lapsed") ? "offer_expired" : "reserved",
      };
    }
    const ctx = await acceptContext(supabase, orderId, presence);
    if (await holdsDelivery(supabase, driverId)) return { ok: false, error: "active_delivery" };
    const claimed = await claimOffer(supabase, existing.id, driverId, ctx);
    if (claimed.ok) {
      await afterAccepted(
        supabase,
        { deliveryId: existing.id, driverId, orderId, previousOfferee, ctx },
        opts
      );
    }
    return claimed;
  }

  // No coordinates unless the rider's device has reported some. This insert used
  // to seed driver_lat/driver_lng with a fixed offset from the centre of
  // Bemetara — 21.7157 + 0.012, 81.5335 - 0.008 — and nothing in the app ever
  // wrote them again, so the dot a customer watched crossing their map had
  // never been anywhere near their courier. The honest answer is that we do not
  // know where they are, recorded as 'none' so the tracking map can say
  // "estimated" instead of drawing a confident position.
  const ctx = await acceptContext(supabase, orderId, presence);
  if (await holdsDelivery(supabase, driverId)) return { ok: false, error: "active_delivery" };
  const insert = (columns: AcceptColumns) =>
    supabase
      .from("deliveries")
      .insert({
        order_id: orderId,
        driver_id: driverId,
        status: "assigned",
        assigned_at: new Date().toISOString(),
        ...acceptFields(ctx, columns),
      })
      .select("id")
      .overrideTypes<{ id: string }[]>();

  // A write answers PGRST204, not 42703, for an unknown column —
  // `writeWithColumnFallback` checks both.
  const { data: inserted, error } = await writeAcceptRow(insert);

  if (error) {
    // deliveries.order_id is unique (0001), so 23505 means a row appeared since
    // the read above. It may be another rider's claim, or only dispatch saving
    // its offer (an `unassigned` row, often this rider's own). Going round once
    // more reads that row and answers for what it is.
    if ((error as { code?: string }).code === "23505") {
      if (opts.rowAppeared) return { ok: false, error: "already_taken" };
      return acceptDelivery(driverId, orderId, { ...opts, rowAppeared: true });
    }
    throw error;
  }
  await afterAccepted(
    supabase,
    { deliveryId: inserted?.[0]?.id ?? null, driverId, orderId, previousOfferee: null, ctx },
    opts
  );
  return { ok: true };
}

/**
 * Whether the rider already has a delivery in hand. Asked right before the claiming write,
 * and an unreadable answer throws. It is still a read and then a write: two accepts for
 * different orders in the same instant can both pass.
 */
async function holdsDelivery(supabase: AdminClient, driverId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("deliveries")
    .select("id")
    .eq("driver_id", driverId)
    .in("status", ["assigned", "picked_up"])
    .limit(1)
    .overrideTypes<{ id: string }[]>();
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * The standing offer on a delivery, or null when this database has no offers
 * (no 0042). Throws on any other failure, so an unreadable offer is never read
 * as "no offer".
 */
async function readOffer(supabase: AdminClient, deliveryId: string): Promise<OfferSnapshot | null> {
  if (columnKnownMissing(DISPATCH_COLUMNS)) return null;

  const { data, error } = await supabase
    .from("deliveries")
    .select("offered_driver_id, offered_at")
    .eq("id", deliveryId)
    .maybeSingle()
    .overrideTypes<{ offered_driver_id: string | null; offered_at: string | null }>();

  if (error) {
    if (isMissingColumn(error)) {
      rememberColumn(DISPATCH_COLUMNS, false);
      return null;
    }
    throw error;
  }
  rememberColumn(DISPATCH_COLUMNS, true);

  return {
    offeredDriverId: data?.offered_driver_id ?? null,
    offeredAt: data?.offered_at ?? null,
  };
}

/**
 * What this rider's own history with this order says: `rejected` (they turned
 * it down) and/or `lapsed` (their window ran out). Empty when it cannot be read
 * or the table does not exist (no 0081): then neither rule applies.
 */
async function ownHistory(
  supabase: AdminClient,
  orderId: string,
  driverId: string
): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("delivery_events")
    .select("kind")
    .eq("order_id", orderId)
    .eq("driver_id", driverId)
    .in("kind", ["rejected", "lapsed"])
    .overrideTypes<{ kind: string }[]>();
  if (error) return new Set();
  return new Set((data ?? []).map((e) => e.kind));
}

/**
 * Turn a standing offer row into this rider's delivery.
 *
 * `.eq("status", "unassigned")` is the optimistic lock that replaces the unique
 * constraint the insert path relies on: two riders racing on an open offer both
 * reach here, and only the first update matches a row. `offered_driver_id` is
 * deliberately left as it was — it is the record of who dispatch asked, which
 * stays true whether or not that is who came.
 */
async function claimOffer(
  supabase: AdminClient,
  deliveryId: string,
  driverId: string,
  ctx: AcceptContext
): Promise<AcceptResult> {
  const claim = (columns: AcceptColumns) =>
    supabase
      .from("deliveries")
      .update({
        driver_id: driverId,
        status: "assigned",
        assigned_at: new Date().toISOString(),
        ...acceptFields(ctx, columns),
      })
      .eq("id", deliveryId)
      .eq("status", "unassigned")
      .select("id")
      .overrideTypes<{ id: string }[]>();

  const { data, error } = await writeAcceptRow(claim);

  if (error) throw error;
  if ((data ?? []).length === 0) return { ok: false, error: "already_taken" };
  return { ok: true };
}

export type LocationReport =
  | { ok: true; active: boolean }
  | { ok: false; error: "invalid_position" };

/**
 * Record where the rider's device says it is, on that rider's own in-flight
 * delivery.
 *
 * The row is chosen by driver_id and delivery status, never by an id supplied
 * by the caller: there is no parameter here with which a rider could name
 * somebody else's delivery, so "a driver writing another driver's location" is
 * not a check that can be forgotten — it is unrepresentable.
 *
 * Called from POST /api/driver/location, which authenticates, checks the role
 * and rate-limits before reaching this (createAdminClient bypasses RLS).
 */
export async function reportDriverLocation(
  driverId: string,
  lat: number,
  lng: number
): Promise<LocationReport> {
  // Re-validated here rather than trusted from the route: this is the function
  // that writes, so this is where the position has to be defensible.
  if (!isPlausibleFix(lat, lng)) {
    return { ok: false, error: "invalid_position" };
  }

  const supabase = createAdminClient();

  const update = (withSource: boolean) =>
    supabase
      .from("deliveries")
      .update({
        driver_lat: lat,
        driver_lng: lng,
        driver_location_at: new Date().toISOString(),
        ...(withSource ? { driver_location_source: "gps" } : {}),
      })
      .eq("driver_id", driverId)
      .in("status", ["assigned", "picked_up"])
      .select("id, order_id, status")
      .overrideTypes<ReportedRow[]>();

  // 0026 not applied: the fix is stored anyway, without the column. A recent
  // driver_location_at with real coordinates is still better than the
  // interpolation, and the customer UI degrades to treating an unlabelled
  // position as unverified. A write answers PGRST204, not 42703, for an unknown
  // column; `writeWithColumnFallback` checks both.
  const { data, error } = await writeWithColumnFallback(
    latchFor(LOCATION_SOURCE_COLUMN),
    update
  );

  if (error) throw error;

  const rows = data ?? [];

  // Awaited, not fired and forgotten: this runs inside a POST the rider's phone
  // makes every ten seconds, and an un-awaited promise in a serverless request
  // is one the runtime is free to kill mid-flight. It swallows its own failures,
  // so awaiting it cannot cost the position write that already succeeded.
  await maybeAnnounceArrival(supabase, rows[0], driverId, { lat, lng });
  await maybeArriveAtShop(supabase, rows, driverId, { lat, lng });

  // Nothing matched: this rider has no delivery in flight (finished on another
  // device, or reassigned by an operator). Not an error — but the caller should
  // stop reporting rather than keep asking.
  return { ok: true, active: rows.length > 0 };
}

interface ReportedRow {
  id: string;
  order_id: string;
  status: string;
}

/**
 * How close the rider gets before the customer is told they have arrived.
 *
 * 500 m, straight-line. Chosen to be the distance at which "come down" is
 * useful rather than the distance at which it is literally true: a courier
 * 500 m out is a minute or two away on a bike, which is roughly how long it
 * takes somebody to find their shoes and get to a gate. Measuring it as the
 * crow flies makes it generous in a lane and about right on a main road, and
 * being early here is the harmless direction.
 */
const ARRIVAL_RADIUS_M = 500;

/**
 * Tell the customer their rider is here — once, on the delivery leg only.
 *
 * The latch is `deliveries.arrival_notified_at` (0042) and it is what makes
 * this feature possible at all: the position that triggers it arrives every ten
 * seconds for the rest of the delivery, so without somewhere to record that we
 * have already said it, a customer whose courier is parking outside would be
 * notified every ten seconds until they were handed their food.
 *
 * Only `picked_up`. A rider on the way TO the shop passes within 500 m of
 * plenty of addresses, including sometimes the customer's own, and none of that
 * means their dinner has arrived.
 *
 * Best-effort throughout. A database without 0042 has no latch, so it gets no
 * notification rather than an unbounded stream of them — silence is the correct
 * failure here, and it clears itself the moment the migration is applied.
 */
async function maybeAnnounceArrival(
  supabase: AdminClient,
  row: ReportedRow | undefined,
  driverId: string,
  at: { lat: number; lng: number }
): Promise<void> {
  if (row?.status !== "picked_up") return;
  if (columnKnownMissing(DISPATCH_COLUMNS)) return;

  try {
    const { data: delivery, error } = await supabase
      .from("deliveries")
      .select("arrival_notified_at")
      .eq("id", row.id)
      .maybeSingle()
      .overrideTypes<{ arrival_notified_at: string | null }>();

    if (error) {
      if (isMissingColumn(error)) rememberColumn(DISPATCH_COLUMNS, false);
      return;
    }
    rememberColumn(DISPATCH_COLUMNS, true);
    if (delivery?.arrival_notified_at) return;

    const { data: order } = await supabase
      .from("orders")
      .select("address")
      .eq("id", row.order_id)
      .maybeSingle()
      .overrideTypes<{ address: { lat?: number; lng?: number } | null }>();

    const drop = pointOf(order?.address?.lat, order?.address?.lng);
    // An address with no pin cannot be arrived at. The rider still has the
    // street line on their screen; there is simply nothing to measure.
    if (!drop) return;
    if (haversineKm(at, drop) * 1000 > ARRIVAL_RADIUS_M) return;

    // Stamp BEFORE notifying, and only act on a row that was still unstamped:
    // two location posts can overlap (the phone retries after a tunnel), and
    // this is what stops both of them sending. A push we then fail to deliver
    // costs one message; a latch we set after sending can cost dozens.
    const { data: latched } = await supabase
      .from("deliveries")
      .update({ arrival_notified_at: new Date().toISOString() })
      .eq("id", row.id)
      .is("arrival_notified_at", null)
      .select("id")
      .overrideTypes<{ id: string }[]>();
    if ((latched ?? []).length === 0) return;

    const { data: rider } = await supabase
      .from("profiles")
      .select("full_name")
      .eq("id", driverId)
      .maybeSingle();

    await notifyRiderArriving(row.order_id, rider?.full_name ?? null);
  } catch {
    // Fire-and-forget by contract: a rider's position must still be recorded
    // when the notification path fails.
  }
}

/** Inside this distance of the shop the rider has arrived (owner's rule, 2026-12-23). */
const SHOP_ARRIVAL_RADIUS_M = 100;

/**
 * Mark the rider as arrived at the shop from their own position, so they do not
 * have to tap "I've arrived at the shop". The button stays, for a phone with a
 * poor signal and for a shop with no pin.
 *
 * It is the same step as the tap (`performDeliveryAction`), so the stamp is
 * set once, the shop is told once, and every rule about when a rider may
 * arrive is the one in the state machine. It runs on the server because the
 * phone keeps sending its position with the screen locked.
 *
 * Every order the rider is still to collect is checked: staff can give them two
 * from one shop. Best-effort: a failure here must not lose the position.
 */
async function maybeArriveAtShop(
  supabase: AdminClient,
  rows: ReportedRow[],
  driverId: string,
  at: { lat: number; lng: number }
): Promise<void> {
  const heading = rows.filter((r) => r.status === "assigned").map((r) => r.order_id);
  if (heading.length === 0) return;

  try {
    const { data: waiting, error } = await supabase
      .from("deliveries")
      .select("order_id")
      .in("order_id", heading)
      .eq("driver_id", driverId)
      .is("arrived_pickup_at", null)
      .overrideTypes<{ order_id: string }[]>();
    if (error) {
      if (isMissingColumn(error)) return; // no 0081: nowhere to record it
      throw error;
    }
    if ((waiting ?? []).length === 0) return;

    type Pin = { lat: number | null; lng: number | null };
    const { data: orders, error: orderError } = await supabase
      .from("orders")
      .select("id, restaurants(lat, lng)")
      .in("id", (waiting ?? []).map((w) => w.order_id))
      .overrideTypes<{ id: string; restaurants: Pin | Pin[] | null }[], { merge: false }>();
    if (orderError) throw orderError;

    for (const order of orders ?? []) {
      const shop = Array.isArray(order.restaurants) ? order.restaurants[0] : order.restaurants;
      const pin = pointOf(shop?.lat, shop?.lng);
      if (!pin || haversineKm(at, pin) * 1000 > SHOP_ARRIVAL_RADIUS_M) continue;
      await performDeliveryAction(driverId, order.id, {
        action: "arrive_pickup",
        actionId: crypto.randomUUID(),
        ...at,
      });
    }
  } catch (e) {
    captureError(e, { source: "driver-orders/shop-arrival", driverId, attrs: { event: "auto_arrival" } });
  }
}

/**
 * One status write to a delivery row, with the 0081 columns that say how it was
 * proved (`migrated`) sent only on a database that has them.
 *
 * Probed the same way as `driver_location_source` in acceptDelivery: asking
 * PostgREST to write a column that does not exist is a hard 400 (PGRST204),
 * which here would fail every pickup and every delivery on an environment that
 * has not run 0081 yet — and fail it AFTER the order row has moved, so the
 * rider's retry meets the order's optimistic lock and the job is stuck. So the
 * first write tries with the columns, and a missing-column answer latches the
 * key and retries without them. Only a missing column triggers that retry: on
 * a migrated database the columns are not optional in spirit, because
 * guard_delivery_transition refuses the staff path's `assigned -> delivered`
 * without its `correction_reason`.
 *
 * The opposite case: an instance that wrote before 0081 was applied stays
 * latched "missing" for its life, so its staff write would carry no reason and
 * be refused by the guard (23514). The guard only exists once 0081 has run, so
 * a check violation while latched missing means the latch is stale: the write
 * is tried once more with the columns, and the latch follows the answer.
 *
 * `fromStatuses`, when given, is the optimistic lock: the row moves only if it
 * is still in one of them. Returns the error rather than throwing, so each
 * caller keeps its own policy (the rider path throws; the staff path logs).
 */
async function updateDeliveryRow(
  supabase: AdminClient,
  deliveryId: string,
  fields: Record<string, unknown>,
  migrated: Record<string, unknown>,
  fromStatuses?: string[]
): Promise<{ code?: string; message?: string } | null> {
  const write = (withMigrated: boolean) => {
    const query = supabase
      .from("deliveries")
      .update(withMigrated ? { ...fields, ...migrated } : fields)
      .eq("id", deliveryId);
    return fromStatuses ? query.in("status", fromStatuses) : query;
  };

  const { error } = await writeWithColumnFallback(
    latchFor(HANDOVER_COLUMNS),
    write,
    (e) => e.code === CHECK_VIOLATION
  );
  return error;
}

/**
 * The web portal's one button: pick up (from `assigned`, with the kitchen's
 * code) or deliver (from `picked_up`, with the customer's code).
 *
 * A thin adapter over `performDeliveryAction`, the one implementation of the
 * rider's steps shared with the rider app — so the two doors cannot disagree
 * about what a pickup or a delivery requires. The portal has no action queue,
 * so each call is its own tap with a fresh action id. Error codes are the ones
 * the board already words (`not_found`, `bad_state`, `order_not_active`), plus
 * `photo_required` where the platform's proof-photo rule asks for a photo the
 * web portal cannot take. No handover code is involved (retired 2026-10-27).
 */
export async function advanceDelivery(
  driverId: string,
  orderId: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = createAdminClient();

  const { data: delivery, error: readErr } = await supabase
    .from("deliveries")
    .select("status")
    .eq("order_id", orderId)
    .eq("driver_id", driverId)
    .maybeSingle();
  if (readErr) throw readErr;
  if (!delivery) return { ok: false, error: "not_found" };

  const action =
    delivery.status === "assigned" ? "pickup" : delivery.status === "picked_up" ? "deliver" : null;
  if (!action) return { ok: false, error: "bad_state" };

  const result = await performDeliveryAction(driverId, orderId, {
    action,
    actionId: crypto.randomUUID(),
    method: "code",
  });
  if (result.ok) return { ok: true };
  return { ok: false, error: result.error === "not_yours" ? "not_found" : result.error };
}

/**
 * Close the cash loop for an order a manager or admin moved to `delivered`.
 *
 * The rider flow (`completeDelivery` in rider-delivery-actions.ts) is the only place that writes
 * `cod_collected_amount`. A staff member who marks `on_the_way → delivered`
 * straight on the order skips it, so the cash the rider took at the door never
 * reached the ledger: "outstanding with rider" stayed short, and the rider's
 * later handover pushed their balance negative.
 *
 * This runs after the order write has already succeeded and is best-effort for
 * the same reason `recordCodCollection` is. It only touches a delivery that has
 * a rider on it and has not already recorded a collection, so it can never
 * overwrite what the rider flow wrote.
 *
 * Review B minor 5 (the admin's "Override to delivered" from `assigned`):
 *   * COD cash is booked to the rider only when the delivery had reached
 *     `picked_up` — the rider had the food, so they took the cash at the door.
 *     From `assigned` the rider never picked up and never held the cash, so
 *     NOTHING is booked to them (no staff-collected record is invented either:
 *     the ledger has no such leg). The skip is logged
 *     (`cod_not_booked_never_picked_up`) so finance can see the order.
 *
 */
export async function recordCodForStaffDelivery(
  orderId: string
): Promise<void> {
  try {
    const supabase = createAdminClient();

    const { data: order } = await supabase
      .from("orders")
      .select("total, payment_method, payment_status")
      .eq("id", orderId)
      .maybeSingle()
      .overrideTypes<{
        total: number | null;
        payment_method: PaymentMethod | null;
        payment_status: PaymentStatus | null;
      } | null>();
    const pointsUsed = (await readOrderPoints(supabase, [orderId])).get(orderId) ?? 0;

    const { data: delivery } = await supabase
      .from("deliveries")
      .select("id, status, driver_id, cod_collected_at")
      .eq("order_id", orderId)
      .maybeSingle()
      .overrideTypes<{
        id: string;
        status: string;
        driver_id: string | null;
        cod_collected_at: string | null;
      } | null>();

    // No rider on it: no one is holding cash against the ledger to record.
    if (!delivery?.driver_id) return;
    // Already closed by the rider. A row still `picked_up` with its cash recorded is a
    // rider who added change to the wallet (0198) and never tapped Delivered: the cash
    // stays as they recorded it, and the row is closed below.
    if (delivery.cod_collected_at && delivery.status !== "picked_up") return;

    if (delivery.status === "picked_up") {
      if (!delivery.cod_collected_at) {
        await recordCodCollection(supabase, delivery.id, order ? { ...order, wallet_points_used: pointsUsed } : null);
      }
    } else if (delivery.status === "assigned" && isCashOrder(order) && cashDue(order?.total, pointsUsed) > 0) {
      captureError(new Error("cod_not_booked_never_picked_up"), {
        source: "driver-orders/staff-delivered",
        orderId,
        attrs: { event: "cod_not_booked_never_picked_up", deliveryId: delivery.id },
      });
    }

    // Leave the rider's own record consistent with the order: it was left
    // `picked_up`, so the rider's app kept showing a finished job as live.
    //
    // A staff member's word, not a handover code, is what proves this one —
    // and from `assigned` there was never a pickup at all. Since 0081,
    // guard_delivery_transition refuses `delivered` without `picked_up_at`
    // unless the write is a correction, so this says so: the reason makes it
    // one, and the delivery_events row it produces shows ops, not the rider,
    // closed the job. The error used to be dropped unread; it is now thrown
    // into the catch below, so a refused write is at least logged.
    if (delivery.status === "picked_up" || delivery.status === "assigned") {
      const error = await updateDeliveryRow(
        supabase,
        delivery.id,
        { status: "delivered", delivered_at: new Date().toISOString() },
        { correction_reason: "staff_marked_delivered", delivery_method: "staff" },
        ["picked_up", "assigned"]
      );
      if (error) throw error;
    }
  } catch (err) {
    console.error("[driver-orders] could not record COD for staff delivery", orderId, err);
  }
}

// ---------------------------------------------------------------------------
// Delivery history
// ---------------------------------------------------------------------------

/** One finished delivery, as the rider's History tab lists it. */
interface DriverHistoryItem {
  /** `deliveries.order_id` — what the rider knows the job by. */
  orderId: string;
  /** ISO. Never null: the query only asks for rows that have one. */
  deliveredAt: string;
  restaurantName: string;
  /** The drop's short label — "Home", an area — or null when none was kept. */
  dropArea: string | null;
  /** Grand total of the order, in rupees. */
  total: number;
  itemCount: number;
}

export interface DriverHistoryPage {
  items: DriverHistoryItem[];
  /**
   * Pass back as `cursor` for the next page, or null at the end.
   *
   * Keyset, not an offset. A rider's history grows underneath them while they
   * scroll — every delivery they finish prepends a row — and offset paging
   * responds to that by repeating rows across page boundaries. The cursor is
   * the last `delivered_at` seen, so a new row at the top cannot shift it.
   */
  nextCursor: string | null;
}

const HISTORY_PAGE_SIZE = 20;

/** The drop's name on a history row: the saved label, else the area, else nothing. */
export function dropLabel(address: { label?: unknown; area?: unknown }): string | null {
  if (typeof address.label === "string" && address.label.trim()) {
    return address.label.trim();
  }
  if (typeof address.area === "string" && address.area.trim()) {
    return address.area.trim();
  }
  return null;
}

/**
 * What this rider has actually delivered, newest first.
 *
 * `driverId` comes from `requireRole("driver")` at the call site and is NEVER
 * read from a URL param. This runs through `createAdminClient()` like the rest
 * of this module — `deliveries` has no policy letting a rider read the table
 * broadly — so the `.eq("driver_id", ...)` below is the whole authorization,
 * and a driver id taken from a query string would be an IDOR onto every
 * rider's delivery history (AGENTS.md rule 5).
 *
 * Delivered only. Cancelled jobs are a separate screen with separate questions
 * ("who cancelled, and was I paid for it") and are already their own planned
 * task — folding them in here as grey rows would answer neither.
 */
export async function getDriverHistory(
  driverId: string,
  { cursor, limit = HISTORY_PAGE_SIZE }: { cursor?: string | null; limit?: number } = {}
): Promise<DriverHistoryPage> {
  const supabase = createAdminClient();

  // One extra row, discarded before returning: it answers "is there another
  // page" without a second COUNT over a table that only grows.
  const take = Math.min(Math.max(limit, 1), 50) + 1;

  let query = supabase
    .from("deliveries")
    .select("order_id, delivered_at, orders(total, address, restaurants(name), order_items(qty))")
    .eq("driver_id", driverId)
    .eq("status", "delivered")
    .not("delivered_at", "is", null)
    .order("delivered_at", { ascending: false })
    .limit(take);

  // Strictly less-than, so the row the cursor points at is not served twice.
  if (cursor) query = query.lt("delivered_at", cursor);

  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as unknown as {
    order_id: string;
    delivered_at: string;
    orders: {
      total: number | string | null;
      address: unknown;
      restaurants: { name?: string | null } | { name?: string | null }[] | null;
      order_items: { qty: number | null }[] | null;
    } | null;
  }[];

  const hasMore = rows.length === take;
  const page = hasMore ? rows.slice(0, -1) : rows;

  const items: DriverHistoryItem[] = page.map((row) => {
    const order = row.orders;
    const shop = one(order?.restaurants ?? null);
    const address = (order?.address ?? {}) as { label?: unknown; area?: unknown };
    const label = dropLabel(address);

    return {
      orderId: row.order_id,
      deliveredAt: row.delivered_at,
      // A shop deleted since the delivery leaves the join empty. The delivery
      // still happened and the rider still did it, so the row stays and says
      // what it can rather than being filtered out of their own history.
      restaurantName: shop?.name?.trim() || "Former shop",
      dropArea: label,
      total: Number(order?.total ?? 0),
      itemCount: (order?.order_items ?? []).reduce(
        (n, i) => n + Number(i?.qty ?? 0),
        0
      ),
    };
  });

  return {
    items,
    nextCursor: hasMore ? (page.at(-1)?.delivered_at ?? null) : null,
  };
}
