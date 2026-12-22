/** Shapes shared by the privacy registry, its pages, the apps' generated copy and the tests. Browser-safe. */

export const PRIVACY_ROLES = ["customer", "vendor", "rider", "manager", "admin"] as const;
export type PrivacyRole = (typeof PRIVACY_ROLES)[number];

export function isPrivacyRole(v: unknown): v is PrivacyRole {
  return typeof v === "string" && (PRIVACY_ROLES as readonly string[]).includes(v);
}

export type PrivacyPlatform = "web" | "android" | "ios";

/** The phone or browser capability behind a disclosure. `file` opens a picker and needs no permission. */
export type DeviceCapability = "location" | "notifications" | "camera" | "file" | "ring";

/**
 * What a person is told before Deligro asks for something. Every field is
 * required, so a permission without a full explanation does not compile, and
 * `disclosureProblems` refuses an empty one.
 */
export interface Disclosure {
  /** Bumped when the meaning changes: people who agreed to an older version are told again. */
  version: number;
  title: string;
  /** One sentence, shown first. */
  summary: string;
  /** Why the feature needs it. */
  why: string;
  /** What information is collected. */
  collected: string;
  /** When it is read. */
  when: string;
  /** Whether it leaves the phone, and how. */
  sent: string;
  /** Who receives it, by id (recipients.ts). */
  recipients: readonly RecipientId[];
  /** Where it is kept. */
  stored: string;
  /** How long it is kept. */
  kept: string;
  /** What happens when the person says no. */
  ifDenied: string;
  /** What they can do instead. */
  alternative: string;
  /** How to turn it off later. */
  revoke: string;
}

export interface PermissionDefinition {
  id: string;
  role: PrivacyRole;
  capability: DeviceCapability;
  /** The feature that uses it, in the words the app uses. */
  feature: string;
  platforms: readonly PrivacyPlatform[];
  optional: boolean;
  sensitive: boolean;
  leavesDevice: boolean;
  /** Android manifest entries this explains. The manifest test allows no others. */
  android: readonly string[];
  disclosure: Disclosure;
}

export type RecipientId =
  | "deligro"
  | "deligro_staff"
  | "restaurant"
  | "rider"
  | "customer"
  | "supabase"
  | "vercel"
  | "onesignal"
  | "google_maps"
  | "openstreetmap"
  | "osrm"
  | "sms_provider"
  | "razorpay";

export interface Recipient {
  id: RecipientId;
  name: string;
  /** A company outside Deligro, as opposed to someone taking part in the order. */
  thirdParty: boolean;
  does: string;
  receives: string;
}

/** Processing that rests on a choice, not on a phone permission. */
export type ConsentPurpose = "marketing_messages" | "advertising_measurement" | "product_analytics" | "personalized_advertising";

export interface ConsentDefinition {
  purpose: ConsentPurpose;
  /** False: Deligro does not do this at all, so there is nothing to switch on. */
  inUse: boolean;
  roles: readonly PrivacyRole[];
  title: string;
  summary: string;
  detail: string;
  /** What stops when it is switched off. */
  whenOff: string;
  version: number;
}
