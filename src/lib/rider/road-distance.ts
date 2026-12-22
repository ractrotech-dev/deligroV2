/**
 * Road distance between two points from an OSRM-compatible routing server
 * (`platform_settings.routing_base_url`, 0082).
 *
 * Not `server-only` and free of the database: it takes the `fetch` to use, so
 * `scripts/qa/rider-jobs.ts` drives it with a fake. Never throws: a slow or
 * broken routing server must not be able to hurt anything it is asked for, so
 * every failure is `null` and the caller keeps its straight-line estimate.
 */

import { stripTrailingSlashes } from "@/lib/utils/text-shape";

type Point = { lat: number; lng: number };

/** Short on purpose: this runs after the rider has already been given the job. */
export const ROUTING_TIMEOUT_MS = 2000;

/**
 * `${base}/route/v1/driving/{fromLng},{fromLat};{toLng},{toLat}?overview=false`,
 * `routes[0].distance` metres -> km to two decimals. Null on a non-https base
 * (the setting is constrained to https; this does not trust that), a timeout,
 * a network error, a non-2xx answer, `code` other than "Ok", or no usable route.
 */
export async function roadDistanceKm(
  baseUrl: string,
  from: Point,
  to: Point,
  opts: { fetch?: typeof fetch; timeoutMs?: number } = {}
): Promise<number | null> {
  const metres = (await firstRoute(baseUrl, from, to, "overview=false", opts))?.distance;
  if (typeof metres !== "number" || !Number.isFinite(metres) || metres < 0) return null;
  return Math.round((metres / 1000) * 100) / 100;
}

export interface RoadRoute {
  /** Road distance, km to two decimals. */
  km: number;
  /** The routing server's drive time, whole minutes, at least 1. */
  minutes: number;
  /** `[lat, lng]` along the road, about a metre precise. */
  points: [number, number][];
}

/** The same lookup with the shape of the road, for drawing it on a map. */
export async function roadRoute(
  baseUrl: string,
  from: Point,
  to: Point,
  opts: { fetch?: typeof fetch; timeoutMs?: number } = {}
): Promise<RoadRoute | null> {
  const route = await firstRoute(baseUrl, from, to, "overview=full&geometries=geojson", opts);
  const { distance, duration } = route ?? {};
  const line = (route?.geometry as { coordinates?: unknown } | undefined)?.coordinates;
  if (typeof distance !== "number" || !Number.isFinite(distance) || distance < 0) return null;
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0) return null;
  if (!Array.isArray(line) || line.length < 2) return null;
  const round = (n: number) => Math.round(n * 1e5) / 1e5;
  const points: [number, number][] = [];
  for (const c of line as unknown[]) {
    // GeoJSON is longitude first.
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
    points.push([round(c[1] as number), round(c[0] as number)]);
  }
  return {
    km: Math.round((distance / 1000) * 100) / 100,
    minutes: Math.max(1, Math.round(duration / 60)),
    points,
  };
}

async function firstRoute(
  baseUrl: string,
  from: Point,
  to: Point,
  query: string,
  opts: { fetch?: typeof fetch; timeoutMs?: number }
): Promise<{ distance?: unknown; duration?: unknown; geometry?: unknown } | null> {
  const base = stripTrailingSlashes(baseUrl.trim());
  if (!/^https:\/\/.+/i.test(base)) return null;
  const coords = [from.lng, from.lat, to.lng, to.lat];
  if (!coords.every((n) => typeof n === "number" && Number.isFinite(n))) return null;

  const url = `${base}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?${query}`;
  try {
    const res = await (opts.fetch ?? fetch)(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(opts.timeoutMs ?? ROUTING_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      code?: unknown;
      routes?: { distance?: unknown; duration?: unknown; geometry?: unknown }[];
    };
    if (body.code !== "Ok") return null;
    return body.routes?.[0] ?? null;
  } catch {
    return null;
  }
}
