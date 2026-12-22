/**
 * Format checks for a shop's contact, payout and licence numbers: only when filled
 * in. Used by the server actions (the gate) and by both forms (an early answer).
 *
 * The bank and UPI patterns match the rider's (lib/rider/profile-rules.ts), so one
 * IFSC is not good for a rider and bad for a shop.
 */
export interface VendorFormatFields {
  mobile?: string | null;
  altMobile?: string | null;
  pincode?: string | null;
  upiId?: string | null;
  bankAccountNumber?: string | null;
  bankIfsc?: string | null;
  fssaiNumber?: string | null;
  gstNumber?: string | null;
  panNumber?: string | null;
}

type Key = keyof VendorFormatFields;

const CODES: readonly Key[] = ["pincode", "bankAccountNumber", "bankIfsc", "fssaiNumber", "gstNumber", "panNumber"];

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** A code as it is stored: no spaces, capitals. Blank stays blank. */
const code = (v: unknown): string => text(v).replace(/\s+/g, "").toUpperCase();

const mobileOk = (v: string) => /^(?:\+?91|0)?[6-9]\d{9}$/.test(v.replace(/[\s()-]+/g, ""));

const RULES: readonly { key: Key; ok: (v: string) => boolean; message: string }[] = [
  { key: "mobile", ok: mobileOk, message: "That mobile number doesn't look right. Enter 10 digits." },
  { key: "altMobile", ok: mobileOk, message: "That alternate mobile number doesn't look right. Enter 10 digits." },
  { key: "pincode", ok: (v) => /^[1-9]\d{5}$/.test(v), message: "The pincode should be 6 digits." },
  {
    key: "upiId",
    ok: (v) => /^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,63}$/i.test(v),
    message: "That UPI ID doesn't look right. It should be like name@bank.",
  },
  {
    key: "bankIfsc",
    ok: (v) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v),
    message: "That IFSC doesn't look right. It has 11 characters, like HDFC0001234.",
  },
  { key: "bankAccountNumber", ok: (v) => /^\d{9,18}$/.test(v), message: "The account number should be 9 to 18 digits." },
  { key: "fssaiNumber", ok: (v) => /^\d{14}$/.test(v), message: "The FSSAI number should be 14 digits." },
  {
    key: "gstNumber",
    ok: (v) => /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(v),
    message: "That GST number doesn't look right. It has 15 characters, like 24ABCDE1234F1Z5.",
  },
  {
    key: "panNumber",
    ok: (v) => /^[A-Z]{5}\d{4}[A-Z]$/.test(v),
    message: "That PAN doesn't look right. It has 10 characters, like ABCDE1234F.",
  },
];

const tidy = (key: Key, v: unknown): string => (CODES.includes(key) ? code(v) : text(v));

/** The codes among `fields`, tidied for storage. Fields left blank or absent are untouched. */
export function tidyVendorCodes<T extends VendorFormatFields>(fields: T): T {
  const out: T = { ...fields };
  for (const key of CODES) if (text(out[key])) out[key] = code(out[key]) as T[typeof key];
  return out;
}

/**
 * The first field that is filled in and wrong, as a sentence; null when all are fine.
 *
 * `stored` is what the shop has now: a value left as it was is not checked again, so
 * an old odd number does not stop somebody changing the opening hours.
 */
export function vendorFormatProblem(fields: VendorFormatFields, stored?: VendorFormatFields | null): string | null {
  for (const { key, ok, message } of RULES) {
    const v = tidy(key, fields[key]);
    if (!v || ok(v)) continue;
    if (stored && tidy(key, stored[key]) === v) continue;
    return message;
  }
  return null;
}
