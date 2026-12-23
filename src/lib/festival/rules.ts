/**
 * Festival themes: the rules, as plain functions. Pure and browser-safe, so the
 * Developer form, the server action, the public API and scripts/qa/festival.ts
 * all judge an entry the same way. The server action is the one that counts.
 */
import {
  CUSTOM_FESTIVAL_KEY,
  FESTIVAL_APPS,
  FESTIVAL_INTENSITIES,
  FESTIVAL_MOTIFS,
  FESTIVAL_MOTIONS,
  PALETTE_KEYS,
  catalogFestival,
  type FestivalApp,
  type FestivalIntensity,
  type FestivalMotif,
  type FestivalMotion,
  type FestivalPalette,
  type PublicFestival,
} from "./catalog";

export const TITLE_MAX = 40;
export const SUBTITLE_MAX = 80;
export const NAME_MAX = 40;
export const MAX_DAYS = 60;
/** WCAG AA for text at any size. */
export const MIN_CONTRAST = 4.5;

/** `--surface` in globals.css: what accent-coloured text is read on. test:festival holds them equal. */
export const SURFACE = { light: "#fcfcfb", dark: "#171b1f" } as const;
export type ThemeName = keyof typeof SURFACE;

/** A row of `festival_themes` (0210), as PostgREST returns it. */
export interface FestivalRow {
  id: string;
  key: string;
  name: string;
  title: string;
  subtitle: string;
  motion: string;
  motif: string;
  intensity: string;
  light: unknown;
  dark: unknown;
  apps: string[];
  starts_at: string;
  ends_at: string;
  stopped_at: string | null;
  created_at: string;
}

/** What the Developer form sends. */
export interface FestivalInput {
  key: string;
  name: string;
  title: string;
  subtitle: string;
  /** YYYY-MM-DD, India time. The theme starts at 00:00 on the first day... */
  firstDay: string;
  /** ...and ends at 23:59:59 on the last. */
  lastDay: string;
  apps: FestivalApp[];
  motion: FestivalMotion;
  motif: FestivalMotif;
  intensity: FestivalIntensity;
  light: FestivalPalette;
  dark: FestivalPalette;
}

export type FestivalValidation = { ok: true; value: FestivalInput } | { ok: false; errors: string[] };

/* ---------- Colour ---------- */

const HEX = /^#[0-9a-f]{6}$/i;

export function isHexColour(v: unknown): v is string {
  return typeof v === "string" && HEX.test(v);
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two `#rrggbb` colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export interface ContrastPair {
  label: string;
  ratio: number;
  ok: boolean;
}

/** The pairs people actually read, for one theme. Needs a palette of valid colours. */
export function contrastPairs(p: FestivalPalette, theme: ThemeName): ContrastPair[] {
  const pairs: [string, string, string][] = [
    ["Accent text on the soft colour", p.accentInk, p.accentSoft],
    ["Accent text on a card", p.accentInk, SURFACE[theme]],
    ["Button text on the accent", p.onAccent, p.accent],
    ["Greeting text on the banner start", p.onBanner, p.bannerFrom],
    ["Greeting text on the banner end", p.onBanner, p.bannerTo],
  ];
  return pairs.map(([label, a, b]) => {
    const ratio = contrastRatio(a, b);
    return { label, ratio, ok: ratio >= MIN_CONTRAST };
  });
}

/** All seven colours, lower-cased, or null if any is missing or malformed. Extra keys are dropped. */
export function parsePalette(v: unknown): FestivalPalette | null {
  if (typeof v !== "object" || v === null) return null;
  const source = v as Record<string, unknown>;
  const out = {} as FestivalPalette;
  for (const key of PALETTE_KEYS) {
    const colour = source[key];
    if (!isHexColour(colour)) return null;
    out[key] = colour.toLowerCase();
  }
  return out;
}

/* ---------- Days (India time) ---------- */

const DAY_MS = 86_400_000;

function isRealDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** The YYYY-MM-DD day in India at an instant. */
export function istDay(at: Date): string {
  return new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

export function dayStartIso(day: string): string {
  return new Date(`${day}T00:00:00+05:30`).toISOString();
}

export function dayEndIso(day: string): string {
  return new Date(`${day}T23:59:59+05:30`).toISOString();
}

/* ---------- Validation ---------- */

// English only (rule book): Latin letters, digits and ordinary punctuation.
const PLAIN_ENGLISH = /^[\u0020-\u007e\u00a0-\u024f\u2010-\u2026\u20b9]*$/;

function oneLine(v: unknown): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
}

function checkText(label: string, text: string, max: number, required: boolean, errors: string[]): void {
  if (required && !text) errors.push(`${label} is empty.`);
  if (text.length > max) errors.push(`${label} is longer than ${max} characters.`);
  if (!PLAIN_ENGLISH.test(text)) errors.push(`${label} can only use English letters, numbers and punctuation.`);
}

function oneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

/** Everything wrong with an entry, or the cleaned entry. `now` decides whether it is already over. */
export function validateFestival(input: unknown, now: Date): FestivalValidation {
  const errors: string[] = [];
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;

  const key = raw.key;
  const validKey = key === CUSTOM_FESTIVAL_KEY || (typeof key === "string" && catalogFestival(key) !== null);
  if (!validKey) errors.push("Pick a festival from the list, or Custom.");

  const name = oneLine(raw.name);
  const title = oneLine(raw.title);
  const subtitle = oneLine(raw.subtitle);
  checkText("Name", name, NAME_MAX, true, errors);
  checkText("Greeting title", title, TITLE_MAX, true, errors);
  checkText("Greeting subtitle", subtitle, SUBTITLE_MAX, false, errors);

  const { firstDay, lastDay } = raw;
  if (!isRealDay(firstDay)) errors.push("Pick the first day.");
  if (!isRealDay(lastDay)) errors.push("Pick the last day.");
  if (isRealDay(firstDay) && isRealDay(lastDay)) {
    const days = Math.round((Date.parse(lastDay) - Date.parse(firstDay)) / DAY_MS) + 1;
    if (days < 1) errors.push("The last day is before the first day.");
    else if (days > MAX_DAYS) errors.push(`A theme can run for ${MAX_DAYS} days at most. This is ${days}.`);
    else if (lastDay < istDay(now)) errors.push("The last day has already passed.");
  }

  const apps = Array.isArray(raw.apps) ? FESTIVAL_APPS.filter((a) => (raw.apps as unknown[]).includes(a)) : [];
  if (!apps.length) errors.push("Pick at least one app.");
  if (Array.isArray(raw.apps) && raw.apps.some((a) => !oneOf(FESTIVAL_APPS, a))) errors.push("One of the apps is not known.");

  if (!oneOf(FESTIVAL_MOTIONS, raw.motion)) errors.push("Pick an animation, or None.");
  if (!oneOf(FESTIVAL_MOTIFS, raw.motif)) errors.push("Pick a pattern, or None.");
  if (!oneOf(FESTIVAL_INTENSITIES, raw.intensity)) errors.push("Pick Calm or Full.");

  const light = parsePalette(raw.light);
  const dark = parsePalette(raw.dark);
  for (const [theme, colours] of [["light", light], ["dark", dark]] as const) {
    if (!colours) {
      errors.push(`Every ${theme} colour must look like #1a2b3c.`);
      continue;
    }
    for (const pair of contrastPairs(colours, theme)) {
      if (!pair.ok) errors.push(`Hard to read in ${theme}: ${pair.label.toLowerCase()} is ${formatRatio(pair.ratio)}, it needs ${MIN_CONTRAST}.`);
    }
  }

  if (errors.length || !light || !dark) return { ok: false, errors };
  return {
    ok: true,
    value: {
      key: key as string,
      name,
      title,
      subtitle,
      firstDay: firstDay as string,
      lastDay: lastDay as string,
      apps,
      motion: raw.motion as FestivalMotion,
      motif: raw.motif as FestivalMotif,
      intensity: raw.intensity as FestivalIntensity,
      light,
      dark,
    },
  };
}

/** Rounded down, so 4.49 never reads as the 4.5 it failed to reach. */
export function formatRatio(ratio: number): string {
  return (Math.floor(ratio * 10) / 10).toFixed(1);
}

/* ---------- Which one is on ---------- */

export type FestivalStatus = "live" | "scheduled" | "ended" | "stopped";

export function festivalStatus(row: Pick<FestivalRow, "starts_at" | "ends_at" | "stopped_at">, now: Date): FestivalStatus {
  if (row.stopped_at) return "stopped";
  const t = now.getTime();
  if (t < Date.parse(row.starts_at)) return "scheduled";
  // 23:59:59 is part of the last day.
  return t < Date.parse(row.ends_at) + 1000 ? "live" : "ended";
}

/** The one an app shows: live, meant for that app, and the last to have started. */
export function pickActive(rows: readonly FestivalRow[], app: FestivalApp, now: Date): FestivalRow | null {
  let best: FestivalRow | null = null;
  for (const row of rows) {
    if (!row.apps.includes(app) || festivalStatus(row, now) !== "live") continue;
    if (!best || startedAfter(row, best)) best = row;
  }
  return best;
}

/** Same first day: the one added last. */
function startedAfter(a: FestivalRow, b: FestivalRow): boolean {
  const byStart = Date.parse(a.starts_at) - Date.parse(b.starts_at);
  return byStart !== 0 ? byStart > 0 : Date.parse(a.created_at) > Date.parse(b.created_at);
}

/**
 * The public JSON for a row. Null when the row is unusable, which every app
 * reads as "normal look". The colours are re-checked because the website writes
 * them into a stylesheet.
 */
export function toPublicFestival(row: FestivalRow): PublicFestival | null {
  const light = parsePalette(row.light);
  const dark = parsePalette(row.dark);
  const startsAt = new Date(row.starts_at);
  const endsAt = new Date(row.ends_at);
  if (!light || !dark || !row.title || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) return null;
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    greeting: { title: row.title, subtitle: row.subtitle ?? "" },
    motion: oneOf(FESTIVAL_MOTIONS, row.motion) ? row.motion : "none",
    intensity: row.intensity === "full" ? "full" : "calm",
    motif: oneOf(FESTIVAL_MOTIFS, row.motif) ? row.motif : "none",
    light,
    dark,
  };
}

export function isFestivalApp(v: unknown): v is FestivalApp {
  return oneOf(FESTIVAL_APPS, v);
}
