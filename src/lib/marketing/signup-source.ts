/**
 * Where a new customer came from: the tag on the link they first opened.
 *
 * Every place Deligro is promoted gets its own link — `?src=poster-dec`,
 * `?src=wa-bemetara-group`, or the standard `?utm_source=instagram&
 * utm_campaign=diwali`. The proxy keeps the first tag it sees in a cookie for
 * 30 days (first touch wins: a later untagged visit or a second tag doesn't
 * overwrite it), and the OTP sign-up stores it on the new profile
 * (`profiles.signup_source`, migration 0205). Admin → Reports → Sources then
 * counts sign-ups and first orders per tag.
 *
 * Pure and edge-safe: the proxy imports it.
 *
 * The value is a label, not data anyone trusts: it is lower-cased, cut to
 * [a-z0-9_-] and 40 characters, so it can't carry markup or a long string into
 * a report, and a visitor who invents a tag can only mislabel their own sign-up.
 */

export const SOURCE_COOKIE = "deligro-src";
export const SOURCE_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;
const MAX_LEN = 40;

/** A tag as stored: lower case, [a-z0-9_-], 1–40 characters, or null. */
export function normaliseSource(raw: string | null | undefined): string | null {
  const s = (raw ?? "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, MAX_LEN)
    .replace(/[-_]+$/g, "");
  return s ? s : null;
}

/** The tag on a URL: `src`, else `utm_source` (plus `-utm_campaign` when set). */
export function sourceFromSearch(params: URLSearchParams): string | null {
  const src = normaliseSource(params.get("src"));
  if (src) return src;
  const utm = normaliseSource(params.get("utm_source"));
  if (!utm) return null;
  const campaign = normaliseSource(params.get("utm_campaign"));
  return normaliseSource(campaign ? `${utm}-${campaign}` : utm);
}
