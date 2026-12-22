/**
 * What a rider may know about the drop before taking the job.
 *
 * Every offer goes to riders who may turn it down, so it carries the locality and a pin
 * rounded to about a kilometre: enough to decide. The door, the name and the
 * instructions come with the job once it is theirs.
 */

interface OfferAddress {
  area?: unknown;
  line?: unknown;
}

/** Address parts that say nothing about which side of town it is. */
const TOO_WIDE = /^(india|bharat|chhattisgarh|cg|c\.g\.)$/i;

/**
 * The locality of an address, or null when it can't be told apart from the door.
 *
 * Addresses are typed as one line, house first: "402, Ashirwad Residency, 5th Block,
 * Koramangala". The last part without a number is the locality. A line with no comma is
 * the door itself, so it is never sent.
 */
export function offerArea(address: OfferAddress | null | undefined): string | null {
  if (typeof address?.area === "string" && address.area.trim()) return address.area.trim();
  if (typeof address?.line !== "string") return null;
  const parts = address.line.split(",").map((p) => p.trim());
  for (let i = parts.length - 1; i > 0; i--) {
    const part = parts[i];
    if (part && !/\p{Nd}/u.test(part) && !TOO_WIDE.test(part)) return part;
  }
  return null;
}

/** A pin good to about a kilometre: two decimal places. */
export function roughPoint(point: { lat: number; lng: number } | null | undefined) {
  if (!point) return null;
  const round = (n: number) => Math.round(n * 100) / 100;
  return { lat: round(point.lat), lng: round(point.lng) };
}
