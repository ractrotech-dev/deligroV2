import type { ConsentDefinition, ConsentPurpose, PrivacyRole } from "./types";

/**
 * The choices a person makes about their own information, apart from phone
 * permissions. Everything here is off until they turn it on, and off when the
 * answer can't be read.
 *
 * `inUse: false` is a promise: Deligro does not do it, no switch is shown and the
 * server refuses to record a yes. Turning one on is a product and legal decision,
 * then code, then this flag.
 */
export const CONSENTS: readonly ConsentDefinition[] = [
  {
    purpose: "marketing_messages", inUse: true, roles: ["customer"], version: 1,
    title: "Offers and news",
    summary: "Let Deligro send you offers and news.",
    detail: "Order updates are separate and do not depend on this.",
    whenOff: "You get no marketing messages.",
  },
  {
    purpose: "advertising_measurement", inUse: true, roles: ["customer"], version: 1,
    title: "Link offers I tap to my orders",
    summary: "Helps Deligro and restaurants see which offers lead to orders.",
    detail: "When on, tapping an offer is saved with your account and matched to an order you place within 24 hours. Restaurants see totals, never names.",
    whenOff: "Taps are counted without your account, and taps already saved are unlinked from you.",
  },
  {
    purpose: "product_analytics", inUse: false, roles: ["customer"], version: 1,
    title: "Usage analytics",
    summary: "Deligro does not use an analytics service.",
    detail: "Errors and page speed are recorded to keep the app working, without what you type.",
    whenOff: "Nothing to switch off.",
  },
  {
    purpose: "personalized_advertising", inUse: false, roles: ["customer"], version: 1,
    title: "Personalised advertising",
    summary: "Deligro does not show ads chosen from your personal information, and shares nothing with advertisers.",
    detail: "Offers and sponsored places depend on the area and the restaurants there, the same for everyone.",
    whenOff: "Nothing to switch off.",
  },
];

const BY_PURPOSE: ReadonlyMap<string, ConsentDefinition> = new Map(CONSENTS.map((c) => [c.purpose, c]));

export function consentDefinition(purpose: unknown): ConsentDefinition | null {
  return typeof purpose === "string" ? (BY_PURPOSE.get(purpose) ?? null) : null;
}

export function consentsFor(role: PrivacyRole): ConsentDefinition[] {
  return CONSENTS.filter((c) => c.roles.includes(role));
}

export interface ConsentRow {
  purpose: ConsentPurpose;
  granted: boolean;
  /** The wording version the answer was given to. */
  version: number;
}

/** A yes counts only for a purpose in use and for the wording now shown. Anything else is no. */
export function consentHolds(purpose: ConsentPurpose, row: ConsentRow | null | undefined): boolean {
  const def = BY_PURPOSE.get(purpose);
  return !!def && def.inUse && !!row && row.granted === true && row.version === def.version;
}
