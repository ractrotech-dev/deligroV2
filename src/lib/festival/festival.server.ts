import "server-only";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { isMissingTable } from "@/lib/data-access/schema-probe";
import { isRpcMissing, type RpcError } from "@/lib/manager/rpc-errors";
import { catalogFestival, type FestivalApp, type PublicFestival } from "./catalog";
import { dayEndIso, dayStartIso, pickActive, toPublicFestival, type FestivalInput, type FestivalRow } from "./rules";

/**
 * Festival themes (0210), server side.
 *
 * Reading fails to the normal look: a missing table, an outage, a slow answer or
 * a bad row is "no festival", never an error, because every customer page load
 * passes through here. Reads use the service role: the table is closed to
 * everyone else, and what leaves this file is only what an app shows publicly.
 */

const COLUMNS =
  "id, key, name, title, subtitle, motion, motif, intensity, light, dark, apps, starts_at, ends_at, stopped_at, created_at";

const CACHE_MS = 30_000;
/** After a failed read: soon enough to recover, without asking on every page. */
const RETRY_MS = 10_000;
/** Before 0210 is applied: long, but not forever, so applying it needs no restart. */
const MISSING_TABLE_MS = 5 * 60_000;
/** The page never waits longer than this for a decoration. The read itself carries on and fills the cache. */
const MAX_WAIT_MS = 1_000;

let cached: { until: number; rows: FestivalRow[] } | null = null;
let inFlight: Promise<FestivalRow[]> | null = null;
let generation = 0;

async function readRows(): Promise<FestivalRow[]> {
  const mine = generation;
  let rows: FestivalRow[] = [];
  let ttl = RETRY_MS;
  try {
    // Running or still to come; which one is on is decided against the clock on
    // every request, so a theme starts and ends on time whatever the cache holds.
    const { data, error } = await createAdminClient()
      .from("festival_themes")
      .select(COLUMNS)
      .is("stopped_at", null)
      .gt("ends_at", new Date(Date.now() - 1_000).toISOString())
      .order("starts_at", { ascending: true })
      .limit(100);
    if (!error) {
      rows = (data ?? []) as unknown as FestivalRow[];
      ttl = CACHE_MS;
    } else if (isMissingTable(error)) {
      ttl = MISSING_TABLE_MS;
    }
  } catch {
    // Normal look.
  }
  // A read that began before a save must not put the old answer back.
  if (mine === generation) cached = { until: Date.now() + ttl, rows };
  return rows;
}

async function currentRows(): Promise<FestivalRow[]> {
  if (cached && Date.now() < cached.until) return cached.rows;
  if (!inFlight) {
    const read = readRows().finally(() => {
      if (inFlight === read) inFlight = null;
    });
    inFlight = read;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const giveUp = new Promise<FestivalRow[]>((resolve) => {
    timer = setTimeout(() => resolve([]), MAX_WAIT_MS);
  });
  return Promise.race([inFlight, giveUp]).finally(() => clearTimeout(timer));
}

function forgetCachedFestivals(): void {
  cached = null;
  inFlight = null;
  generation++;
}

/** `FESTIVAL_PREVIEW=<catalogue key>` shows a festival without the database. Never in production. */
function previewFestival(): PublicFestival | null {
  if (process.env.NODE_ENV === "production") return null;
  const festival = catalogFestival(process.env.FESTIVAL_PREVIEW);
  if (!festival) return null;
  const now = Date.now();
  return {
    id: "00000000-0000-4000-8000-000000000000",
    key: festival.key,
    name: festival.name,
    startsAt: new Date(now - 86_400_000).toISOString(),
    endsAt: new Date(now + 86_400_000).toISOString(),
    greeting: festival.greeting,
    motion: festival.motion,
    intensity: festival.intensity,
    motif: festival.motif,
    light: festival.light,
    dark: festival.dark,
  };
}

/** The festival this app shows now, or null. Never throws. One answer per request. */
export const getActiveFestival = cache(async (app: FestivalApp): Promise<PublicFestival | null> => {
  try {
    const preview = previewFestival();
    if (preview) return preview;
    if (!isSupabaseConfigured) return null;
    const row = pickActive(await currentRows(), app, new Date());
    return row ? toPublicFestival(row) : null;
  } catch {
    return null;
  }
});

/* ---------- Developer panel. The caller has checked requireRole("developer"). ---------- */

export type FestivalList =
  | { state: "ready"; rows: FestivalRow[] }
  | { state: "not-applied" | "unavailable"; rows: [] };

/** Every saved entry, newest dates first. Uncached. */
export async function listFestivals(): Promise<FestivalList> {
  if (!isSupabaseConfigured) return { state: "unavailable", rows: [] };
  try {
    const { data, error } = await createAdminClient()
      .from("festival_themes")
      .select(COLUMNS)
      .order("starts_at", { ascending: false })
      .limit(200);
    if (error) return { state: isMissingTable(error) ? "not-applied" : "unavailable", rows: [] };
    return { state: "ready", rows: (data ?? []) as unknown as FestivalRow[] };
  } catch {
    return { state: "unavailable", rows: [] };
  }
}

export type FestivalWrite = { ok: true } | { ok: false; error: string };

function writeError(error: RpcError): string {
  const message = error.message ?? "";
  if (message === "forbidden") return "Only a developer account can change this.";
  if (message === "not_found") return "That theme was deleted. Refresh the page.";
  if (isRpcMissing(error)) return "Migration 0210 is not applied yet.";
  return "Could not save the change. Try again.";
}

async function write(fn: string, args: Record<string, unknown>): Promise<FestivalWrite> {
  try {
    const { error } = await createAdminClient().rpc(fn, args);
    if (error) return { ok: false, error: writeError(error) };
    forgetCachedFestivals();
    return { ok: true };
  } catch {
    return { ok: false, error: "Could not reach the database. Try again." };
  }
}

export function saveFestival(actorId: string, id: string | null, input: FestivalInput): Promise<FestivalWrite> {
  const { firstDay, lastDay, ...rest } = input;
  return write("save_festival_theme", {
    p_actor: actorId,
    p_id: id,
    p_entry: { ...rest, starts_at: dayStartIso(firstDay), ends_at: dayEndIso(lastDay) },
  });
}

export function stopFestival(actorId: string, id: string): Promise<FestivalWrite> {
  return write("stop_festival_theme", { p_actor: actorId, p_id: id });
}

export function deleteFestival(actorId: string, id: string): Promise<FestivalWrite> {
  return write("delete_festival_theme", { p_actor: actorId, p_id: id });
}
