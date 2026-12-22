import { isDayKey } from "@/lib/metrics/ist";

/**
 * Checks shared by the Manager app's query parsers, for values that are well
 * formed but that Postgres refuses: those must answer 400, not a failed read.
 */

/** A real calendar day whose IST bounds Postgres can read (not year 0, not past 9999). */
export function isQueryDay(value: string): boolean {
  return isDayKey(value) && value >= "2000-01-01" && value <= "2100-12-31";
}

/** Postgres text cannot hold a NUL character. */
export function hasNul(value: string): boolean {
  return value.includes("\u0000");
}
