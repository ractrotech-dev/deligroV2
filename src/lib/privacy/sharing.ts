import { permissionsFor } from "./permissions";
import { RECIPIENTS } from "./recipients";
import type { PrivacyRole, Recipient, RecipientId } from "./types";

/** The sentence shown to customers beside an order and on the privacy pages. */
export const ORDER_SHARING =
  "To complete your order, Deligro shares necessary order information with the restaurant and delivery partner.";

/** What Deligro says about itself, wherever it introduces its privacy pages. */
export const PRIVACY_PROMISE =
  "Deligro respects your information. We only access what is needed to provide your food delivery experience, and we explain how your information is used and shared.";

/** True because no form of ours asks for them: Razorpay's own page does (payments.ts). */
export const PAYMENT_PRIVACY =
  "Deligro never sees or stores your card number, CVV, UPI PIN or bank password. When online payment is on, you enter those on Razorpay's own page. Deligro keeps the amount, the method and the payment reference.";

/** Who takes part, beyond what a phone permission covers. */
const TAKES_PART: Readonly<Record<PrivacyRole, readonly RecipientId[]>> = {
  customer: ["restaurant", "rider", "deligro_staff", "supabase", "vercel", "onesignal", "google_maps", "openstreetmap", "osrm", "sms_provider", "razorpay"],
  vendor: ["customer", "rider", "deligro_staff", "supabase", "vercel", "onesignal", "google_maps", "openstreetmap", "sms_provider"],
  rider: ["customer", "restaurant", "deligro_staff", "supabase", "vercel", "onesignal", "google_maps", "openstreetmap", "osrm", "sms_provider"],
  manager: ["deligro_staff", "supabase", "vercel", "onesignal", "openstreetmap"],
  admin: ["deligro_staff", "supabase", "vercel", "onesignal", "google_maps", "openstreetmap"],
};

export function dataSharingFor(role: PrivacyRole): { people: Recipient[]; companies: Recipient[] } {
  const ids = new Set<RecipientId>(TAKES_PART[role]);
  for (const p of permissionsFor(role)) for (const id of p.disclosure.recipients) ids.add(id);
  // "Deligro" itself and the reader's own role are not somebody it is shared with.
  ids.delete("deligro");
  const all = [...ids].map((id) => RECIPIENTS[id]);
  return { people: all.filter((r) => !r.thirdParty), companies: all.filter((r) => r.thirdParty) };
}
