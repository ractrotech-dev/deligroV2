import { showShopDelay } from "@/lib/orders/shop-delay";
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEFAULT_CENTER } from "@/lib/maps/config";
import {
  computeRiderPosition,
  riderPositionShared,
  type TrackPoint,
} from "@/lib/tracking/rider-position";
import { computeOrderEta, type OrderEta } from "@/lib/orders/eta";
import { roadLegBetween } from "@/lib/orders/road-leg";
import { roadRoute, type RoadRoute } from "@/lib/rider/road-distance";
import { kitchenPace } from "@/lib/orders/kitchen-pace";
import { getSettings } from "@/lib/settings";
import { dbStatusToUi, shortOrderId } from "@/lib/utils/order-map";
import {
  columnKnownMissing,
  isMissingColumn,
  rememberColumn,
} from "@/lib/data-access/schema-probe";
import type { OrderStatus, Rider } from "@/types";
import { weatherLineForShop, weatherMinutesForShops } from "@/lib/data-access/zone-weather";
import { customerFeatureOn } from "@/lib/features/guards.server";

/**
 * Where the courier pin on the customer's map actually came from.
 *
 * `gps` is the only value that means "this is where the rider is". Anything else
 * means the dot was drawn from the route and the clock — which, for the entire
 * life of this feature, was every dot: `driver_lat/lng` were written once at
 * accept with a hardcoded offset from the centre of Bemetara and never touched
 * again, and the customer was shown the result as a live position.
 */
export type RiderPositionSource = "gps" | "estimated" | "none";

export interface OrderTrackingSnapshot {
  status: OrderStatus;
  /**
   * The live estimate, and whether it has slipped. Replaces the flat
   * `etaMinutes: restaurant.eta_min ?? 25` that never moved between checkout
   * and the doorstep.
   */
  eta: OrderEta;
  rider: Rider | null;
  /** The shop's pin, or null when the vendor has never set one. */
  restaurant: TrackPoint | null;
  destination: TrackPoint;
  riderPosition: TrackPoint | null;
  riderPositionSource: RiderPositionSource;
  deliveryStatus: string | null;
  /**
   * The rider tapped "Arrived" at the customer's door (`deliveries.arrived_drop_at`,
   * 0081) and is still holding the order. False before that, and on a database
   * without the column.
   */
  riderArrived: boolean;
  /**
   * The rider reported the shop is running late (a `vendor_delay` pickup
   * report) and the food is still at the shop. The customer is shown only the
   * fixed sentence `SHOP_RUNNING_LATE` — never the report's text (ruling
   * P7-R1). False on a database without `delivery_exceptions` (0082).
   */
  shopRunningLate: boolean;
  /**
   * Rain or a storm in the shop's zone (0178): the sentence that explains why
   * the time went up (customerWeatherText), or null.
   */
  weather: string | null;
  /**
   * Whole seconds the customer can still cancel, from the database's clock
   * (customer_cancel_seconds_left, 0191). 0 when they can't, and on any read failure:
   * the server decides on the tap anyway, this only says whether to offer it.
   */
  cancelSecondsLeft: number;
  /** Fields for client-side smooth rider animation between polls. */
  interp: {
    orderStatus: string;
    deliveryStatus: string | null;
    assignedAt: string | null;
    pickedUpAt: string | null;
    storedRider: (TrackPoint & { at: string | null }) | null;
    /** The road leg only — the trip time the interpolation should span. */
    rideMinutes: number;
  };
}

interface AddressJson {
  label?: string;
  line?: string;
  lat?: number;
  lng?: number;
}

/**
 * Matches the freshness window inside `computeRiderPosition`, which stops
 * trusting a stored fix at the same age. If the two drift apart, this label
 * starts describing a dot the map is no longer drawing.
 */
const GPS_FIX_MAX_AGE_MS = 45_000;

/** 0026's lifecycle timestamps arrive together, so one probe covers them. */
const LIFECYCLE_COLUMNS = "orders.accepted_at";
/** Also 0026, but a different table and a different query. */
const LOCATION_SOURCE_COLUMN = "deliveries.driver_location_source";

interface RestaurantRef {
  eta_min?: number | null;
  eta_max?: number | null;
  lat?: number | null;
  lng?: number | null;
  /** 0036 — this kitchen's own prep leg. Absent before the migration. */
  prep_minutes?: number | null;
  /** 0036 — the "we're slammed" bump. Same grant as prep_minutes. */
  busy_until?: string | null;
  busy_extra_minutes?: number | null;
}

interface TrackedOrderRow {
  id: string;
  customer_id: string | null;
  status: string;
  created_at: string;
  /** 0026. Absent, not merely null, on a database that predates the migration. */
  accepted_at?: string | null;
  ready_at?: string | null;
  address: unknown;
  restaurant_id: string;
  restaurants: RestaurantRef | RestaurantRef[] | null;
}

interface DeliveryRow {
  status: string | null;
  assigned_at: string | null;
  picked_up_at: string | null;
  driver_lat: number | null;
  driver_lng: number | null;
  driver_location_at: string | null;
  /** 0026. */
  driver_location_source?: string | null;
  driver_id: string | null;
}

interface QueryResult<T> {
  data: T | null;
  error: { code?: string } | null;
}

/** `deliveries.arrived_drop_at` arrives with 0081. */
const ARRIVED_DROP_COLUMN = "deliveries.arrived_drop_at";

/**
 * Whether the rider has tapped "Arrived" at the door. Its own small read so the
 * 0026-probed delivery query above does not also depend on 0081; any failure
 * is "not arrived", which only leaves the tracker on "On the way".
 */
async function readRiderArrived(
  admin: ReturnType<typeof createAdminClient>,
  orderId: string
): Promise<boolean> {
  if (columnKnownMissing(ARRIVED_DROP_COLUMN)) return false;
  const { data, error } = await admin
    .from("deliveries")
    .select("arrived_drop_at")
    .eq("order_id", orderId)
    .maybeSingle()
    .overrideTypes<{ arrived_drop_at: string | null }>();
  if (error) {
    if (isMissingColumn(error)) rememberColumn(ARRIVED_DROP_COLUMN, false);
    return false;
  }
  rememberColumn(ARRIVED_DROP_COLUMN, true);
  return Boolean(data?.arrived_drop_at);
}

/** `restaurants.prep_minutes` arrives with 0036, independently of 0026. */
const PREP_MINUTES_COLUMN = "restaurants.prep_minutes";

function orderColumns(withLifecycle: boolean, withPrep: boolean): string {
  return [
    "id, customer_id, status, created_at, address, restaurant_id",
    withLifecycle ? ", accepted_at, ready_at" : "",
    // busy_until/busy_extra_minutes are the same 0036 migration and the same
    // grant statement as prep_minutes, so they ride the same probe flag.
    `, restaurants ( eta_min, eta_max, lat, lng${withPrep ? ", prep_minutes, busy_until, busy_extra_minutes" : ""} )`,
  ].join("");
}

function deliveryColumns(withSource: boolean): string {
  return [
    "status, assigned_at, picked_up_at",
    ", driver_lat, driver_lng, driver_location_at",
    withSource ? ", driver_location_source" : "",
    ", driver_id",
  ].join("");
}

/**
 * Run a query that wants a column migration 0026 may not have added yet.
 *
 * Asking PostgREST for a column that doesn't exist is a hard 400, not a null, so
 * without this the tracking screen goes dark in any environment running one
 * migration behind. Same shape as `selectOrders` in `orders.ts`: try optimistic,
 * remember the answer, and degrade to a narrower select rather than to nothing.
 * See `schema-probe.ts` — every entry here is a promise to delete once the
 * migration is everywhere.
 */
async function selectProbed<T>(
  key: string,
  columns: (withColumn: boolean) => string,
  run: (columns: string) => PromiseLike<QueryResult<T>>
): Promise<{ data: T | null; present: boolean }> {
  let present = !columnKnownMissing(key);

  let { data, error } = await run(columns(present));

  if (error && present && isMissingColumn(error)) {
    rememberColumn(key, false);
    present = false;
    ({ data, error } = await run(columns(false)));
  }

  if (error) throw error;
  if (present) rememberColumn(key, true);

  return { data: data ?? null, present };
}

/**
 * The order row, tolerating a database missing 0026, 0036, or both.
 *
 * Two independent optional groups, so one `selectProbed` key cannot cover it:
 * an environment can have the lifecycle timestamps and not the per-kitchen prep
 * leg, or the reverse. The newer group is dropped first — losing a prep override
 * costs one input to an estimate, whereas losing `accepted_at` costs the whole
 * "in kitchen" stage.
 */
async function selectOrderRow(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orderId: string
): Promise<Record<string, unknown> | null> {
  const run = (columns: string) =>
    supabase
      .from("orders")
      .select(columns)
      .eq("id", orderId)
      .maybeSingle()
      .overrideTypes<Record<string, unknown>>();

  if (!columnKnownMissing(PREP_MINUTES_COLUMN)) {
    const withLifecycle = !columnKnownMissing(LIFECYCLE_COLUMNS);
    const { data, error } = await run(orderColumns(withLifecycle, true));
    if (!error) {
      rememberColumn(PREP_MINUTES_COLUMN, true);
      if (withLifecycle) rememberColumn(LIFECYCLE_COLUMNS, true);
      return data ?? null;
    }
    if (!isMissingColumn(error)) throw error;
    rememberColumn(PREP_MINUTES_COLUMN, false);
  }

  const { data } = await selectProbed<Record<string, unknown>>(
    LIFECYCLE_COLUMNS,
    (withLifecycle) => orderColumns(withLifecycle, false),
    run
  );
  return data;
}

function parseDestination(address: unknown): TrackPoint {
  return destinationPin(address) ?? DEFAULT_CENTER;
}

/**
 * The address's own coordinates, or null when it has none.
 *
 * The difference from `parseDestination` is the whole point: that one falls back
 * to the centre of Bemetara so the map always has somewhere to draw, and the
 * distance model must never see that fallback. Measuring from a shop to a
 * city-centre stand-in produces a real number describing a delivery nobody is
 * making — which is exactly the class of invention this module has been pulling
 * out of the tracking screen.
 */
function destinationPin(address: unknown): TrackPoint | null {
  const a = (address ?? {}) as AddressJson;
  if (typeof a.lat === "number" && typeof a.lng === "number") {
    return { lat: a.lat, lng: a.lng };
  }
  return null;
}

function one<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
}

/**
 * Can we honestly call this dot the rider's position?
 *
 * Only when three things hold: 0026 is applied so the question is answerable at
 * all, the delivery row says a device reported it (`gps`), and that fix is still
 * young enough that `computeRiderPosition` is using it rather than quietly
 * interpolating past it. Every other combination — a database without the
 * column, a `null` source, which is what every pre-existing row has, a stale
 * fix — is `estimated`. The default has to fall that way round: claiming a live
 * position we do not have is the exact failure this column was added to end.
 */
function riderPositionSourceFor({
  riderPosition,
  hasSourceColumn,
  reportedSource,
  fixAt,
  now,
}: {
  riderPosition: TrackPoint | null;
  hasSourceColumn: boolean;
  reportedSource: string | null | undefined;
  fixAt: string | null;
  now: number;
}): RiderPositionSource {
  if (!riderPosition) return "none";
  if (!hasSourceColumn || reportedSource !== "gps") return "estimated";

  const at = fixAt ? Date.parse(fixAt) : Number.NaN;
  if (!Number.isFinite(at)) return "estimated";

  return now - at < GPS_FIX_MAX_AGE_MS ? "gps" : "estimated";
}

/** Is there a `vendor_delay` pickup report on this order? False on any failure or before 0082. */
async function readVendorDelayReported(
  admin: ReturnType<typeof createAdminClient>,
  orderId: string
): Promise<boolean> {
  try {
    const { data, error } = await admin
      .from("delivery_exceptions")
      .select("id")
      .eq("order_id", orderId)
      .eq("kind", "vendor_delay")
      .limit(1);
    if (error) return false;
    return (data ?? []).length > 0;
  } catch {
    return false;
  }
}

/** Live tracking payload for the customer order screen (RLS-scoped). */
/**
 * Only a `placed` order can have any left, so the common poll costs no round trip.
 * On the caller's own session: the function answers 0 for anyone but the customer.
 */
async function readCancelSecondsLeft(
  supabase: Awaited<ReturnType<typeof createClient>>,
  status: string,
  orderId: string
): Promise<number> {
  if (status !== "placed") return 0;
  const { data, error } = await supabase.rpc("customer_cancel_seconds_left", { p_order: orderId });
  if (error) return 0;
  const seconds = Number(data);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

export async function getOrderTrackingSnapshot(
  orderId: string
): Promise<OrderTrackingSnapshot | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // Anon key, so RLS decides: a row comes back only for the customer who placed
  // this order, the restaurant cooking it, the driver carrying it, or an admin.
  // Getting past the null check below IS the authorization for everything after.
  const orderRow = await selectOrderRow(supabase, orderId);

  if (!orderRow) return null;
  const order = orderRow as unknown as TrackedOrderRow;

  const restaurant = one(order.restaurants);
  const destination = parseDestination(order.address);

  // The shop's actual position, now that vendors pin it (migration 0009). This
  // query used not to select lat/lng at all, so the restaurant marker was always
  // Bemetara's centre plus a made-up offset — and if that landed near the
  // customer, it was re-placed 0.8 km away at an angle hashed from the
  // restaurant's UUID. The pin the customer watched their food leave from was
  // fiction. The synthetic point remains only as a fallback for a shop that
  // hasn't pinned itself yet.
  const pinned =
    typeof restaurant?.lat === "number" && typeof restaurant?.lng === "number"
      ? { lat: restaurant.lat, lng: restaurant.lng }
      : null;

  // `pinned` straight through, null and all. The synthetic fallback that used
  // to sit here is deleted (see rider-position.ts): it drew a route line to the
  // customer from a coordinate hashed out of the restaurant's UUID. A shop with
  // no pin now has no point, the map draws the destination alone, and pinning
  // the shop is what brings the route back.
  const restaurantPoint = pinned;

  // Service role, and therefore past RLS. Permitted only because the read above
  // already established that this caller may see this order: `deliveries` has no
  // policy that would let a customer read their courier's row directly.
  const admin = createAdminClient();

  let delivery: DeliveryRow | null = null;
  let hasSourceColumn = !columnKnownMissing(LOCATION_SOURCE_COLUMN);
  try {
    const probed = await selectProbed<Record<string, unknown>>(
      LOCATION_SOURCE_COLUMN,
      deliveryColumns,
      (columns) =>
        admin
          .from("deliveries")
          .select(columns)
          .eq("order_id", orderId)
          .maybeSingle()
          .overrideTypes<Record<string, unknown>>()
    );
    delivery = (probed.data as unknown as DeliveryRow | null) ?? null;
    hasSourceColumn = probed.present;
  } catch {
    // No courier assigned yet is the common case and returns null, not an error.
    // A genuine failure degrades the map to restaurant-and-destination rather
    // than taking the screen down — and leaves `hasSourceColumn` where it was,
    // so nothing gets promoted to "live" on the strength of a failed read.
    delivery = null;
  }

  const riderArrived =
    delivery?.status === "picked_up" ? await readRiderArrived(admin, orderId) : false;

  // Same authorization as the delivery read above: the RLS-scoped order read
  // already established the caller may see this order. Only whether a report
  // exists is read — its text never leaves the server.
  const shopRunningLate = showShopDelay({
    orderStatus: order.status,
    deliveryStatus: delivery?.status ?? null,
    vendorDelayReported: true,
  })
    ? await readVendorDelayReported(admin, orderId)
    : false;

  const shareRider = riderPositionShared({
    viewerIsCustomer: order.customer_id === user.id,
    orderStatus: order.status,
    deliveryStatus: delivery?.status ?? null,
  });

  let rider: Rider | null = null;
  if (delivery?.driver_id) {
    const { data: driver } = await admin
      .from("profiles")
      .select("full_name, phone")
      .eq("id", delivery.driver_id)
      .maybeSingle();
    if (driver) {
      // Name and phone are real. The rating is not shown to the customer (they
      // give one, after delivery; the average is the rider's and ops') and we do
      // not record what they drive, so neither is filled in with a flattering
      // "4.9 ★ · Bike".
      rider = {
        name: driver.full_name?.trim() || "Your courier",
        // The same short form order codes use. It is what the ID card shows and
        // what a customer would read out to support — a UUID is not something
        // anybody says down a phone.
        id: shortOrderId(delivery.driver_id),
        // The rider's personal number only while the order is still moving:
        // once it is delivered or cancelled the customer has no reason to ring
        // them, and the number would otherwise stay on every past order.
        phone:
          shareRider ? driver.phone?.trim() || "" : "",
      };
    }
  }

  const status = dbStatusToUi(order.status);
  const [settings, weather, weatherLine] = await Promise.all([
    getSettings(),
    weatherMinutesForShops([order.restaurant_id]),
    weatherLineForShop(order.restaurant_id),
  ]);

  // Bumped by any live "we're slammed" band, the same way the storefront card
  // this customer ordered from was — otherwise an order running exactly on the
  // schedule it was actually promised reads as late here.
  const pace = kitchenPace({
    etaMin: restaurant?.eta_min ?? null,
    etaMax: restaurant?.eta_max ?? null,
    busyUntil: restaurant?.busy_until ?? null,
    busyExtraMinutes: restaurant?.busy_extra_minutes ?? null,
    // Rain or a storm in the shop's zone (0178) slows the road leg too.
    weatherExtraMinutes: weather.get(order.restaurant_id) ?? 0,
  });

  // `pinned`, not `restaurantPoint`: the latter falls back to a marker hashed
  // from the restaurant's UUID so the map has something to draw, and a distance
  // measured to a fabricated pin is a fabrication carrying a number.
  const roadLeg = roadLegBetween(pinned, destinationPin(order.address));

  const eta = computeOrderEta({
    status,
    createdAt: order.created_at,
    acceptedAt: order.accepted_at ?? null,
    readyAt: order.ready_at ?? null,
    pickedUpAt: delivery?.picked_up_at ?? null,
    restaurantPrepMinutes: restaurant?.prep_minutes ?? null,
    etaMin: pace.etaMin,
    etaMax: pace.etaMax,
    defaultPrepMinutes: settings.defaultPrepMinutes,
    straightLineKm: roadLeg?.straightLineKm ?? null,
  });

  const storedRider =
    shareRider && delivery?.driver_lat != null && delivery?.driver_lng != null
      ? {
          lat: delivery.driver_lat,
          lng: delivery.driver_lng,
          at: delivery.driver_location_at,
        }
      : null;

  const riderPosition = !shareRider ? null : computeRiderPosition({
    orderStatus: order.status,
    deliveryStatus: delivery?.status ?? null,
    assignedAt: delivery?.assigned_at ?? null,
    pickedUpAt: delivery?.picked_up_at ?? null,
    restaurant: restaurantPoint,
    destination,
    storedRider,
    // The road leg, not the door-to-door promise. Handing the interpolation the
    // whole band is why the pin used to crawl: it spread a ten-minute ride over
    // twenty-five minutes of animation.
    etaMinutes: eta.rideMinutes,
  });

  return {
    status,
    eta,
    rider,
    restaurant: restaurantPoint,
    destination,
    riderPosition,
    riderPositionSource: riderPositionSourceFor({
      riderPosition,
      hasSourceColumn,
      reportedSource: delivery?.driver_location_source,
      fixAt: delivery?.driver_location_at ?? null,
      now: Date.now(),
    }),
    deliveryStatus: delivery?.status ?? null,
    riderArrived,
    shopRunningLate,
    weather: weatherLine,
    // Off means no Cancel button on every app version. 0201 answers 0 as well; this
    // covers a database without it.
    cancelSecondsLeft: (await customerFeatureOn("customer.cancel"))
      ? await readCancelSecondsLeft(supabase, order.status, orderId)
      : 0,
    interp: {
      orderStatus: order.status,
      deliveryStatus: delivery?.status ?? null,
      assignedAt: delivery?.assigned_at ?? null,
      pickedUpAt: delivery?.picked_up_at ?? null,
      storedRider,
      rideMinutes: eta.rideMinutes,
    },
  };
}

/**
 * The estimate alone, for the tracking page's first server render.
 *
 * Much cheaper than a whole snapshot, and it answers the only question the
 * initial paint asks: what number goes in the big text. It has no delivery row,
 * so an `on_the_way` order is anchored on `ready_at` rather than
 * `picked_up_at`; the first poll lands within a frame and corrects it.
 *
 * Returns null for an order the caller may not see — RLS decides, exactly as
 * above — which is indistinguishable from an order that does not exist.
 */
export async function getOrderEta(orderId: string): Promise<OrderEta | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const orderRow = await selectOrderRow(supabase, orderId);

  if (!orderRow) return null;
  const order = orderRow as unknown as TrackedOrderRow;

  const restaurant = one(order.restaurants);
  const [settings, weather] = await Promise.all([getSettings(), weatherMinutesForShops([order.restaurant_id])]);

  const pace = kitchenPace({
    etaMin: restaurant?.eta_min ?? null,
    etaMax: restaurant?.eta_max ?? null,
    busyUntil: restaurant?.busy_until ?? null,
    busyExtraMinutes: restaurant?.busy_extra_minutes ?? null,
    weatherExtraMinutes: weather.get(order.restaurant_id) ?? 0,
  });

  // Same distance input as the full snapshot above. If only one of the two
  // knew about distance, the server-rendered first paint and the poll that
  // lands a frame later would show different numbers for the same order.
  const pinnedShop =
    typeof restaurant?.lat === "number" && typeof restaurant?.lng === "number"
      ? { lat: restaurant.lat, lng: restaurant.lng }
      : null;

  return computeOrderEta({
    status: dbStatusToUi(order.status),
    createdAt: order.created_at,
    acceptedAt: order.accepted_at ?? null,
    readyAt: order.ready_at ?? null,
    restaurantPrepMinutes: restaurant?.prep_minutes ?? null,
    etaMin: pace.etaMin,
    etaMax: pace.etaMax,
    defaultPrepMinutes: settings.defaultPrepMinutes,
    straightLineKm:
      roadLegBetween(pinnedShop, destinationPin(order.address))
        ?.straightLineKm ?? null,
  });
}

/** The road does not move: a day for an answer, a minute before asking again after none. */
const ROUTE_TTL_MS = 24 * 60 * 60 * 1000;
const ROUTE_RETRY_MS = 60 * 1000;
const ROUTE_CACHE_MAX = 500;
/** The customer is waiting for a line on a map, not for a button: longer than the rider's 2 s. */
const ROUTE_TIMEOUT_MS = 6000;
const routeCache = new Map<string, { until: number; route: RoadRoute | null }>();

/**
 * The road from the shop to the door for one order, from the routing server in
 * Admin → Settings (`routingBaseUrl`, the one riders' apps and distances use).
 *
 * Null: no such order for this caller (RLS decides). `route: null`: nothing honest
 * to draw — either end has no pin, or the server had no answer — and the map then
 * shows the pins without a line, never a straight one passed off as the way.
 */
export async function getOrderRoadRoute(orderId: string): Promise<{ route: RoadRoute | null } | null> {
  const supabase = await createClient();
  const row = await selectOrderRow(supabase, orderId);
  if (!row) return null;
  const order = row as unknown as TrackedOrderRow;
  const shop = one(order.restaurants);
  const door = destinationPin(order.address);
  if (typeof shop?.lat !== "number" || typeof shop?.lng !== "number" || !door) return { route: null };

  const key = [shop.lat, shop.lng, door.lat, door.lng].map((n) => n.toFixed(4)).join(",");
  const hit = routeCache.get(key);
  if (hit && hit.until > Date.now()) return { route: hit.route };

  const { routingBaseUrl } = await getSettings();
  const route = await roadRoute(routingBaseUrl, { lat: shop.lat, lng: shop.lng }, door, {
    timeoutMs: ROUTE_TIMEOUT_MS,
  });
  if (routeCache.size >= ROUTE_CACHE_MAX) routeCache.delete(routeCache.keys().next().value as string);
  routeCache.set(key, { until: Date.now() + (route ? ROUTE_TTL_MS : ROUTE_RETRY_MS), route });
  return { route };
}
