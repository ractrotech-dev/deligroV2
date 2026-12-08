/**
 * A published legal or policy link (Admin → Settings), https only. Unset,
 * blank or anything else is null and the page hides the link: nothing is
 * invented, and a typo can't become a javascript: or http: link.
 * Same rule as the rider app's getRiderLegalLinks.
 */
export function httpsOnly(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  return /^https:\/\//i.test(s) ? s : null;
}
