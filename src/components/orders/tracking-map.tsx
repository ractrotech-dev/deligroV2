"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Bike, Loader2, Store } from "lucide-react";
import { loadGoogleMaps } from "@/lib/maps/loader";
import { isMapsConfigured, DEFAULT_CENTER } from "@/lib/maps/config";
import type { TrackPoint } from "@/lib/tracking/rider-position";
import { pointAlongPath, progressAlongLine } from "@/lib/tracking/route-path";
import { cn } from "@/lib/utils/cn";
import { useT } from "@/components/providers/lang-provider";

/** What the one route lookup told us about the trip. */
export interface RoadRoute {
  /** Road distance, km. */
  km: number;
  /** The routing server's drive time for it, minutes. */
  minutes: number;
}

/** `GET /api/orders/:id/road-route`. */
type RoadRouteAnswer = RoadRoute & { points: [number, number][] };

/** A lookup that failed is tried again this often, and this many times in all. */
const ROUTE_RETRY_MS = 65_000;
const ROUTE_TRIES = 3;

/**
 * Where the order is, on a map that stands still.
 *
 * The customer watches it; they don't steer it (owner, 2026-12-22): no dragging, no
 * zooming, and it frames the shop, the door, the road and the rider by itself. The
 * line is always the road. With no road route there is no line, only the pins.
 */
export function TrackingMap({
  orderId,
  restaurant,
  destination,
  rider,
  showRider,
  snapRiderToRoute = false,
  onRoute,
  className,
  bottomInset = 0,
}: Readonly<{
  /** Whose road route to fetch, or null for a demo order that has none. */
  orderId: string | null;
  /**
   * The shop's pin, or null when the vendor has never set one. Null draws no
   * restaurant marker and no route line — see the origin note in
   * `rider-position.ts`. The map shows the destination alone rather than a
   * route out of a coordinate nobody set.
   */
  restaurant: TrackPoint | null;
  destination: TrackPoint;
  rider: TrackPoint | null;
  showRider: boolean;
  /**
   * Project the courier pin onto the road route instead of drawing it where it
   * was handed to us. True only for an ESTIMATED pin, which is interpolated
   * along a straight line and so is not a measurement of anything. A GPS fix is
   * never moved — see `route-path.ts`.
   */
  snapRiderToRoute?: boolean;
  /** Called once per route lookup, so the screen can use Google's drive time. */
  onRoute?: (route: RoadRoute | null) => void;
  /** Sizing for the map box. Defaults to the strip this used to be fixed at. */
  className?: string;
  /**
   * How much of the map's bottom edge is covered by something in front of it —
   * the tracking screen's drag sheet, in practice. The map is still that tall,
   * so everything that decides what the customer can see subtracts it: the
   * bounds fit, and the captions that have to be read to mean anything.
   */
  bottomInset?: number;
}>) {
  const t = useT();
  const mapEl = useRef<HTMLDivElement>(null);
  const mapObj = useRef<google.maps.Map | null>(null);
  const restaurantMarker = useRef<google.maps.Marker | null>(null);
  const destMarker = useRef<google.maps.Marker | null>(null);
  const riderMarker = useRef<google.maps.Marker | null>(null);
  const routeLine = useRef<google.maps.Polyline | null>(null);
  // Held in a ref, and updated in an effect rather than during render, so the
  // route lookup below does not re-run every time the parent passes a fresh
  // callback identity.
  const onRouteRef = useRef(onRoute);
  useEffect(() => {
    onRouteRef.current = onRoute;
  }, [onRoute]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    isMapsConfigured ? "loading" : "error",
  );
  /** The road geometry, once the server has answered. Null draws no line. */
  const [routePath, setRoutePath] = useState<TrackPoint[] | null>(null);
  const [routeFailed, setRouteFailed] = useState(false);

  useEffect(() => {
    if (!isMapsConfigured) return;
    let cancelled = false;

    loadGoogleMaps()
      .then(() => {
        if (cancelled || !mapEl.current) return;

        const center = rider ?? destination ?? DEFAULT_CENTER;
        const map = new google.maps.Map(mapEl.current, {
          center,
          zoom: 15,
          // Close enough for a doorstep; without it a lone pin is fitted at street-sign zoom.
          maxZoom: 17,
          disableDefaultUI: true,
          clickableIcons: false,
          gestureHandling: "none",
          keyboardShortcuts: false,
        });
        mapObj.current = map;

        // The shop marker needs a real origin. Without one the map shows where
        // the food is GOING, which is the half we actually know.
        if (restaurant) {
          restaurantMarker.current = new google.maps.Marker({
            map,
            position: restaurant,
            title: t("Restaurant", "रेस्टोरेंट"),
          });
          routeLine.current = new google.maps.Polyline({
            map,
            path: [],
            strokeColor: "#17b26a",
            strokeOpacity: 0.9,
            strokeWeight: 5,
          });
        }
        destMarker.current = new google.maps.Marker({
          map,
          position: destination,
          title: t("Your location", "आपकी लोकेशन"),
        });

        if (showRider && rider) {
          riderMarker.current = new google.maps.Marker({
            map,
            position: rider,
            title: t("Courier", "राइडर"),
            icon: {
              path: google.maps.SymbolPath.CIRCLE,
              scale: 10,
              fillColor: "#17b26a",
              fillOpacity: 1,
              strokeColor: "#ffffff",
              strokeWeight: 3,
            },
          });
        }

        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });

    return () => {
      cancelled = true;
    };
    // One-shot map init
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Where to actually draw the courier.
   *
   * An estimated pin arrives interpolated along the straight line between shop
   * and door — through fields, across the river, whatever lies between. Once
   * there is road geometry, the same fraction of the journey is resolved to a
   * point on the road instead, so the dot follows the route the customer can
   * see. A GPS fix is passed through untouched: it is a measurement, and moving
   * it onto our drawn line would be dressing our guess up as the courier's
   * position.
   */
  const riderPoint = useMemo(() => {
    if (!rider) return null;
    // Snapping measures progress along the shop→door line, so with no shop
    // there is nothing to measure against: show the raw point instead.
    if (!snapRiderToRoute || !routePath || !restaurant) return rider;
    const along = progressAlongLine(restaurant, destination, rider);
    return pointAlongPath(routePath, along) ?? rider;
  }, [rider, snapRiderToRoute, routePath, restaurant, destination]);

  /**
   * The road, asked for once per order (`/api/orders/:id/road-route`), not on the
   * 3-second poll. The customer app asks the same endpoint, so both draw the same
   * line. Its drive time goes back through `onRoute`, and the headline takes the
   * longer of that and the server's own estimate.
   */
  const hasShop = restaurant !== null;
  useEffect(() => {
    // No origin, no route to ask for.
    if (!orderId || !hasShop) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const ask = async (triesLeft: number) => {
      let route: RoadRouteAnswer | null = null;
      try {
        const res = await fetch(`/api/orders/${orderId}/road-route`, { cache: "no-store" });
        if (res.ok) route = ((await res.json()) as { route: RoadRouteAnswer | null }).route;
      } catch {
        // Handled as no route, below.
      }
      if (cancelled) return;
      if (route && route.points.length > 1) {
        setRoutePath(route.points.map(([lat, lng]) => ({ lat, lng })));
        setRouteFailed(false);
        onRouteRef.current?.({ km: route.km, minutes: route.minutes });
        return;
      }
      setRouteFailed(true);
      onRouteRef.current?.(null);
      if (triesLeft > 1) timer = setTimeout(() => void ask(triesLeft - 1), ROUTE_RETRY_MS);
    };
    void ask(ROUTE_TRIES);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [orderId, hasShop]);

  useEffect(() => {
    if (!mapObj.current || status !== "ready") return;

    // Both are created only when there is an origin, so both are absent in the
    // unpinned case and the optional calls simply do nothing.
    if (restaurant) {
      restaurantMarker.current?.setPosition(restaurant);
      routeLine.current?.setPath(routePath ?? []);
    }
    destMarker.current?.setPosition(destination);

    if (showRider && riderPoint) {
      if (!riderMarker.current) {
        riderMarker.current = new google.maps.Marker({
          map: mapObj.current,
          position: riderPoint,
          title: t("Courier", "राइडर"),
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 10,
            fillColor: "#17b26a",
            fillOpacity: 1,
            strokeColor: "#ffffff",
            strokeWeight: 3,
          },
        });
      } else {
        riderMarker.current.setPosition(riderPoint);
        riderMarker.current.setMap(mapObj.current);
      }
    } else {
      riderMarker.current?.setMap(null);
    }
  }, [
    restaurant,
    destination,
    riderPoint,
    showRider,
    status,
    routePath,
    t,
  ]);

  /**
   * Frame everything that matters, again whenever the frame would change: the road
   * landing, the sheet coming to rest somewhere new, or the rider going outside
   * what is on screen. A rider moving along the road leaves the box as it is, so the
   * map stays still.
   */
  const lastFit = useRef<string | null>(null);
  useEffect(() => {
    const map = mapObj.current;
    if (!map || status !== "ready") return;
    const points = [destination, ...(routePath ?? [])];
    if (restaurant) points.push(restaurant);
    if (showRider && riderPoint) points.push(riderPoint);
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    const key = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)]
      .map((n) => n.toFixed(4))
      .concat(String(bottomInset))
      .join();
    if (lastFit.current === key) return;
    lastFit.current = key;
    const bounds = new google.maps.LatLngBounds();
    for (const p of points) bounds.extend(p);
    // Per-edge, so the box is fitted into the part of the map that is not behind
    // the sheet.
    map.fitBounds(bounds, { top: 48, right: 48, left: 48, bottom: 48 + bottomInset });
  }, [routePath, status, restaurant, destination, showRider, riderPoint, bottomInset]);

  if (status === "error") {
    return (
      <TrackingMapFallback
        restaurant={restaurant}
        destination={destination}
        rider={rider}
        showRider={showRider}
        className={className}
        bottomInset={bottomInset}
      />
    );
  }

  return (
    <div
      className={cn(
        "relative w-full overflow-hidden bg-surface-2",
        className ?? "h-56",
      )}
    >
      <div ref={mapEl} className="h-full w-full" />
      {status === "loading" ? (
        <div className="absolute inset-0 grid place-items-center bg-surface-2/70">
          <Loader2 className="size-6 animate-spin text-muted" />
        </div>
      ) : null}
      {/* The road data is OpenStreetMap's, and its licence asks for the credit. */}
      {routePath ? (
        <p
          style={{ bottom: bottomInset }}
          className="absolute right-0 bg-surface/85 px-1.5 py-0.5 text-[10px] text-muted"
        >
          Route © OpenStreetMap
        </p>
      ) : null}
      {routeFailed ? (
        <p
          style={{ bottom: bottomInset }}
          className="absolute inset-x-0 bg-surface/85 px-3 py-1.5 text-[11px] font-medium leading-snug text-muted"
        >
          {t(
            "The road route isn't available right now.",
            "अभी सड़क का रास्ता नहीं मिल रहा।",
          )}
        </p>
      ) : null}
    </div>
  );
}

/** Where a point sits inside the padded bounding box, as CSS percentages. */
interface Placed {
  left: string;
  top: string;
}

/**
 * Project real coordinates onto the panel, so every marker keeps its true
 * position relative to the others. A degenerate span (one point, or several at
 * the same place) collapses to the centre rather than dividing by zero.
 */
function placer(points: TrackPoint[]): (p: TrackPoint) => Placed {
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const latSpan = maxLat - minLat;
  const lngSpan = maxLng - minLng;

  // Inset so a marker at an extreme isn't half outside the panel.
  const PAD = 18;
  const SPAN = 100 - PAD * 2;

  return (p) => ({
    left: `${lngSpan === 0 ? 50 : PAD + ((p.lng - minLng) / lngSpan) * SPAN}%`,
    // North is up, so the highest latitude gets the smallest `top`.
    top: `${latSpan === 0 ? 50 : PAD + ((maxLat - p.lat) / latSpan) * SPAN}%`,
  });
}

/**
 * What we can honestly draw with no Maps SDK: the restaurant, the destination
 * and — when there is one — the courier, each at its real coordinates, plus the
 * straight line between the two fixed ends.
 *
 * It used to draw a decorative grid and walk the courier marker along
 * `left = 28 + offset*42%`, `top = 18 + sin(offset·2π)*8%`, on a 400 ms timer,
 * with `rider` used only as a truthiness check and its actual coordinates
 * discarded. Since `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is unset, that was the
 * production path: for the whole delivery a customer watched a dot that moved
 * while the courier stood still and stood still nowhere near the courier — and
 * the "this is an estimate" caption in `tracking-view` is suppressed exactly
 * when the rider IS sharing GPS, so the invention was least disclosed in the
 * case where it was most wrong.
 *
 * This is a schematic, not a map: it has no roads and the line is not a route.
 * The caption says so, because a customer reading distance off it would
 * otherwise be reading a straight line as a journey.
 */
function TrackingMapFallback({
  restaurant,
  destination,
  rider,
  showRider,
  className,
  bottomInset = 0,
}: Readonly<{
  restaurant: TrackPoint | null;
  destination: TrackPoint;
  rider: TrackPoint | null;
  showRider: boolean;
  className?: string;
  bottomInset?: number;
}>) {
  const t = useT();
  const courier = showRider && rider ? rider : null;
  const place = placer([
    ...(restaurant ? [restaurant] : []),
    destination,
    ...(courier ? [courier] : []),
  ]);
  // No pin, no shop marker and no line to it — the same rule the live map
  // follows. The schematic then shows the destination and any real rider fix.
  const shop = restaurant ? place(restaurant) : null;
  const home = place(destination);
  const bike = courier ? place(courier) : null;

  return (
    <div
      className={cn(
        "relative overflow-hidden bg-[linear-gradient(135deg,#e6f4ec,#eef1f2)]",
        className ?? "h-56",
      )}
    >
      {/* The schematic is laid out in percentages, so it is confined to the
          strip that is actually on screen rather than to the box — half of
          which can be behind the tracking sheet. Without this the courier and
          the door are projected into a band nobody can see. */}
      <div className="absolute inset-x-0 top-0" style={{ bottom: bottomInset }}>
        <svg
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {/* Stroked via `style`, not a `stroke` attribute: a CSS variable is
            only valid in a style declaration, and `stroke="var(--line)"` as a
            presentation attribute simply doesn't paint. */}
          {shop ? (
            <line
              x1={Number.parseFloat(shop.left)}
              y1={Number.parseFloat(shop.top)}
              x2={Number.parseFloat(home.left)}
              y2={Number.parseFloat(home.top)}
              style={{ stroke: "var(--line)" }}
              strokeWidth="0.6"
              strokeDasharray="2 2"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
        </svg>

        {shop ? (
          <Marker at={shop} label={t("Restaurant", "रेस्टोरेंट")}>
            <span className="grid size-7 place-items-center rounded-full bg-surface text-ink ring-4 ring-white/70">
              <Store className="size-3.5" />
            </span>
          </Marker>
        ) : null}

        <Marker at={home} label={t("Your location", "आपकी लोकेशन")}>
          <span className="grid size-7 place-items-center rounded-full bg-ink text-bg ring-4 ring-white/70">
            <span className="size-2 rounded-full bg-bg" />
          </span>
        </Marker>

        {bike ? (
          <Marker at={bike} label={t("Courier", "राइडर")}>
            <span className="grid size-8 place-items-center rounded-full bg-accent text-[var(--on-accent)] ring-4 ring-white/70">
              <Bike className="size-4" />
            </span>
          </Marker>
        ) : null}
      </div>

      <p
        style={{ bottom: bottomInset }}
        className="absolute inset-x-0 bg-surface/85 px-3 py-1.5 text-[11px] font-medium leading-snug text-muted"
      >
        {t(
          "No map available — positions shown in a straight line, not along roads.",
          "मैप उपलब्ध नहीं है — जगहें सीधी लाइन में दिखाई गई हैं, सड़क के रास्ते नहीं।",
        )}
      </p>
    </div>
  );
}

/** Centres its child on a projected point. */
function Marker({
  at,
  label,
  children,
}: Readonly<{
  at: Placed;
  label: string;
  children: React.ReactNode;
}>) {
  return (
    <div
      className="absolute -translate-x-1/2 -translate-y-1/2"
      style={{ left: at.left, top: at.top }}
      title={label}
    >
      {children}
    </div>
  );
}
