"use server";

import { parseAlertThresholds } from "@/lib/rider/alert-settings";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { updateDeliveryRadius, updateSettings } from "@/lib/data-access/settings";
import { getSettingsSnapshot } from "@/lib/settings";
import { auditedChange } from "@/lib/data-access/ops-audit";
import { DEFAULT_SETTINGS, POD_PHOTO_RULES } from "@/lib/settings-defaults";
import {
  CommissionNotMigratedError,
  clampCommissionPct,
  setCommissionGstPct,
  setVendorCommissionDefault,
} from "@/lib/data-access/admin-commission";
import { safeApkUrl, type ReleaseApp } from "@/lib/releases/app-version";
import { isRazorpayConfigured } from "@/lib/payments/razorpay";
import { parseCashLimits } from "@/lib/rider/cash-math";
import { ALERT_PRESETS, type AlertPreset } from "@/lib/alerts/tones";
import type { PlatformSettings, PodPhotoRule } from "@/types";
import { stripTrailingSlashes } from "@/lib/utils/text-shape";

const PRESET_IDS = ALERT_PRESETS.map((p) => p.id);

/** An unrecognised value (or none submitted) keeps whatever is already stored. */
function preset(raw: FormDataEntryValue | null, fallback: string): AlertPreset {
  const s = typeof raw === "string" ? raw : "";
  return (PRESET_IDS as string[]).includes(s) ? (s as AlertPreset) : (fallback as AlertPreset);
}

export interface ActionResult {
  ok: boolean;
  error?: string;
}

/**
 * Save platform settings with an audit entry holding only what changed. The entry
 * is written first, so a log that can't be written stops the save.
 */
async function auditedSettings(
  actorId: string,
  action: string,
  before: PlatformSettings,
  changes: Partial<PlatformSettings>,
  save: () => Promise<void>
): Promise<void> {
  const keys = (Object.keys(changes) as (keyof PlatformSettings)[]).filter(
    (k) => JSON.stringify(before[k]) !== JSON.stringify(changes[k])
  );
  if (keys.length === 0) return save();
  const pick = (s: Partial<PlatformSettings>) => Object.fromEntries(keys.map((k) => [k, s[k] ?? null]));
  await auditedChange(
    { action, actorId, entityType: "platform", reason: "Changed in the admin console", before: pick(before), after: pick(changes) },
    save
  );
}

/**
 * How far customers can order from the city centre. 0 removes the limit. Refused
 * rather than clamped: this decides who can order, so a typo must not become the
 * limit. An empty field arrives as 0, so the form refuses that before sending.
 */
export async function saveDeliveryRadiusAction(input: { radiusKm: number }): Promise<ActionResult> {
  const admin = await requireRole("admin");
  if (!isSupabaseConfigured) return { ok: false, error: "Demo mode: connect Supabase to save this." };
  const limit = await rateLimit(`delivery-radius:${admin.id}`, 20, 60_000);
  if (!limit.ok) return { ok: false, error: "Too many changes at once. Wait a moment." };

  const radiusKm = input?.radiusKm;
  if (typeof radiusKm !== "number" || !Number.isFinite(radiusKm) || radiusKm < 0 || radiusKm > 200) {
    return { ok: false, error: "The delivery radius must be a number from 0 to 200 km." };
  }

  try {
    const deliveryRadiusKm = Math.round(radiusKm * 10) / 10;
    const snapshot = await getSettingsSnapshot();
    // The audit entry needs the real old value, not an outage's stand-in.
    if (snapshot.source === "unavailable") return { ok: false, error: "Couldn't save. Try again." };
    await auditedSettings(admin.id, "settings.delivery_radius", snapshot.settings, { deliveryRadiusKm }, () =>
      updateDeliveryRadius(deliveryRadiusKm)
    );
  } catch {
    return { ok: false, error: "Couldn't save. Try again." };
  }

  // Checkout reads it across the app, as it does the rest of the settings.
  revalidatePath("/", "layout");
  return { ok: true };
}

function num(raw: FormDataEntryValue | null, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function int(raw: FormDataEntryValue | null, fallback: number): number {
  return Math.max(0, Math.trunc(num(raw, fallback)));
}

function str(raw: FormDataEntryValue | null): string {
  return typeof raw === "string" ? raw.trim() : "";
}

/** A checkbox is present in the FormData only when checked. */
function bool(form: FormData, name: string): boolean {
  return form.get(name) === "on";
}

/**
 * One app's release track, read off the form.
 *
 * The minimum is clamped to the latest rather than rejected. A minimum above
 * the latest is the one setting on this page with no way back: it force-updates
 * every installed app to a build that does not exist, and the APK URL it hands
 * them is the release they are already on. The 0045 CHECK constraint would
 * refuse the row, but that throws away the rest of a saved form over a typo in
 * a spinner — and on a pre-0045 database there is no constraint at all.
 *
 * Floored at 1 to match the same constraint, and to keep the fallback identity
 * that `app-version.ts` relies on: every real build is >= 1.
 */
function releaseTrack(
  form: FormData,
  app: ReleaseApp,
  current: { latest: number; min: number }
): { latest: number; min: number; url: string; notes: string } {
  const latest = Math.max(1, int(form.get(`${app}ApkVersionCode`), current.latest));
  const min = Math.max(1, int(form.get(`${app}ApkMinVersionCode`), current.min));
  return {
    latest,
    min: Math.min(min, latest),
    // https only, and dropped rather than rejected — see `safeApkUrl`. An
    // operator who pastes an http link gets an empty field back on the next
    // render, which is the visible signal; storing it would put a MITM-able
    // install URL in front of a fleet.
    url: safeApkUrl(str(form.get(`${app}ApkUrl`))),
    notes: str(form.get(`${app}ApkNotes`)),
  };
}

/**
 * Read the settings form into the domain shape. Percentages → fractions.
 *
 * `current` is what is stored right now, for fields the form no longer renders.
 */
function parse(
  form: FormData,
  current: PlatformSettings,
  cashLimits: { limit: number; maxHours: number }
): PlatformSettings {
  const taxPct = num(form.get("taxRatePct"), 5);
  const rider = releaseTrack(form, "rider", {
    latest: current.riderApkVersionCode,
    min: current.riderApkMinVersionCode,
  });
  const customer = releaseTrack(form, "customer", {
    latest: current.customerApkVersionCode,
    min: current.customerApkMinVersionCode,
  });
  const vendor = releaseTrack(form, "vendor", {
    latest: current.vendorApkVersionCode,
    min: current.vendorApkMinVersionCode,
  });
  const manager = releaseTrack(form, "manager", {
    latest: current.managerApkVersionCode,
    min: current.managerApkMinVersionCode,
  });
  return {
    deliveryFee: int(form.get("deliveryFee"), 29),
    // Stored as a fraction; the admin edits whole percent. Clamp 0–100%.
    taxRate: Math.min(1, Math.max(0, taxPct / 100)),
    // The database's rule, not a setting on this page: a save never writes it.
    taxAfterDiscount: current.taxAfterDiscount,
    freeDeliveryThreshold: int(form.get("freeDeliveryThreshold"), 0),
    minOrder: int(form.get("minOrder"), 0),

    businessName: str(form.get("businessName")) || "Deligro",
    supportPhone: str(form.get("supportPhone")),
    supportEmail: str(form.get("supportEmail")),
    supportWhatsapp: str(form.get("supportWhatsapp")),
    businessAddress: str(form.get("businessAddress")),

    acceptingOrders: bool(form, "acceptingOrders"),
    customerCancelSeconds: customerCancelSeconds(form, current),
    maintenanceMessage: str(form.get("maintenanceMessage")),
    featureGrocery: bool(form, "featureGrocery"),
    // Carried through from what is stored, not read from the form: the pharmacy
    // switch was removed because the vertical does not exist (see
    // settings-form.tsx), and `bool()` on an absent checkbox returns false — so
    // reading it would silently rewrite the column to false on every save.
    // Untouched until something actually consumes it.
    featurePharmacy: current.featurePharmacy,
    featurePickDrop: bool(form, "featurePickDrop"),
    featureOnlinePayment: bool(form, "featureOnlinePayment"),
    // 0194. Read only when the form rendered them; on a database without the
    // columns the group is not written at all.
    featureCashPayment: form.has("featureCashPaymentShown")
      ? bool(form, "featureCashPayment")
      : current.featureCashPayment,
    cashLimitPerOrder: form.has("cashLimitPerOrder")
      ? int(form.get("cashLimitPerOrder"), current.cashLimitPerOrder)
      : current.cashLimitPerOrder,
    // 0198. Read only when the form rendered them, like the cash pair above.
    featureWallet: form.has("featureWalletShown")
      ? bool(form, "featureWallet")
      : current.featureWallet,
    walletChangeMaxPerOrder: form.has("walletChangeMaxPerOrder")
      ? int(form.get("walletChangeMaxPerOrder"), current.walletChangeMaxPerOrder)
      : current.walletChangeMaxPerOrder,
    // 0086. The switch sits in the Riders card and is always posted with it;
    // on a database without 0086 the group is not written at all.
    blockDispatchOnExpiredDocs: form.has("blockDispatchOnExpiredDocsShown")
      ? bool(form, "blockDispatchOnExpiredDocs")
      : current.blockDispatchOnExpiredDocs,

    defaultPrepMinutes: int(form.get("defaultPrepMinutes"), 20),
    // Carried through, never read from the form: it is edited on Delivery radius
    // and zones (`saveDeliveryRadiusAction`), and an absent field would fall back
    // to a default and silently change where customers can order on every save.
    deliveryRadiusKm: current.deliveryRadiusKm,
    // The dormant rider rate card (0083) is carried through, never read from the
    // form: riders are salaried (P3-R11), and `updateSettings` does not write
    // that group, so a posted rate-card field changes nothing.
    riderRateCard: current.riderRateCard,

    // Rider cash limits (0085). `saveSettingsAction` refuses a bad value before
    // it gets here (`parseCashLimits`); this only carries the checked numbers.
    riderCashLimit: cashLimits.limit,
    riderCashMaxHours: cashLimits.maxHours,

    // Clamped to the same bounds as the 0033 CHECK constraints. A value outside
    // them would be rejected by the database anyway; clamping here turns that
    // into a saved form rather than a thrown error on an unrelated field.
    reviewWindowDays: Math.min(
      365,
      Math.max(1, int(form.get("reviewWindowDays"), DEFAULT_SETTINGS.reviewWindowDays))
    ),
    reviewEditWindowHours: Math.min(
      720,
      Math.max(
        0,
        int(
          form.get("reviewEditWindowHours"),
          DEFAULT_SETTINGS.reviewEditWindowHours
        )
      )
    ),

    riderApkVersionCode: rider.latest,
    riderApkMinVersionCode: rider.min,
    riderApkUrl: rider.url,
    riderApkNotes: rider.notes,
    customerApkVersionCode: customer.latest,
    customerApkMinVersionCode: customer.min,
    customerApkUrl: customer.url,
    customerApkNotes: customer.notes,
    vendorApkVersionCode: vendor.latest,
    vendorApkMinVersionCode: vendor.min,
    vendorApkUrl: vendor.url,
    vendorApkNotes: vendor.notes,
    managerApkVersionCode: manager.latest,
    managerApkMinVersionCode: manager.min,
    managerApkUrl: manager.url,
    managerApkNotes: manager.notes,
    vendorAlertSoundPreset: preset(
      form.get("vendorAlertSoundPreset"),
      current.vendorAlertSoundPreset
    ),
    // Written by the upload widget as hidden fields (mirrors the vendor-logo
    // upload flow): rendered only while a custom sound is set, so a field's
    // ABSENCE is how "Remove custom sound" clears it back to null — not an
    // empty string, which `str()` would collapse the same way anyway.
    vendorAlertSoundUrl: form.has("vendorAlertSoundUrl")
      ? str(form.get("vendorAlertSoundUrl")) || null
      : current.vendorAlertSoundUrl,
    vendorAlertSoundName: form.has("vendorAlertSoundName")
      ? str(form.get("vendorAlertSoundName")) || null
      : current.vendorAlertSoundName,
    riderAlertSoundPreset: preset(
      form.get("riderAlertSoundPreset"),
      current.riderAlertSoundPreset
    ),
    riderAlertSoundUrl: form.has("riderAlertSoundUrl")
      ? str(form.get("riderAlertSoundUrl")) || null
      : current.riderAlertSoundUrl,
    riderAlertSoundName: form.has("riderAlertSoundName")
      ? str(form.get("riderAlertSoundName")) || null
      : current.riderAlertSoundName,

    // https only, dropped rather than rejected — the same rule as the APK
    // links above. The apps open these from a sign-in screen, before anyone is
    // authenticated.
    privacyPolicyUrl: legalLink(form.get("privacyPolicyUrl")),
    termsUrl: legalLink(form.get("termsUrl")),

    // Rider jobs (0082). Each is read only when the form posted it, so a
    // client that omits a field never rewrites the stored value. On a database
    // without 0082 the group is not written at all (OPTIONAL_GROUPS in
    // data-access/settings.ts). Clamped to the 0082 CHECK bounds for the same
    // reason as the review windows above.
    riderOfferWindowSeconds: form.has("riderOfferWindowSeconds")
      ? clamp(
          int(form.get("riderOfferWindowSeconds"), current.riderOfferWindowSeconds),
          60,
          600
        )
      : current.riderOfferWindowSeconds,
    podPhotoRule: form.has("podPhotoRule")
      ? podPhotoRule(form.get("podPhotoRule"), current.podPhotoRule)
      : current.podPhotoRule,
    unreachableWaitMinutes: form.has("unreachableWaitMinutes")
      ? clamp(
          int(form.get("unreachableWaitMinutes"), current.unreachableWaitMinutes),
          3,
          30
        )
      : current.unreachableWaitMinutes,
    routingBaseUrl: form.has("routingBaseUrl")
      ? routingBaseUrl(form.get("routingBaseUrl"), current.routingBaseUrl)
      : current.routingBaseUrl,

    // Rider alert thresholds (0087): read only when posted, clamped to the
    // 0087 CHECK bounds; not written at all on a database without them
    // (OPTIONAL_GROUPS).
    ...parseAlertThresholds(form, current),
  };
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** An unrecognised rule keeps whatever is stored. */
function podPhotoRule(
  raw: FormDataEntryValue | null,
  fallback: PodPhotoRule
): PodPhotoRule {
  const s = str(raw);
  return (POD_PHOTO_RULES as readonly string[]).includes(s)
    ? (s as PodPhotoRule)
    : fallback;
}

/**
 * The routing server: https only, like every other URL this form stores, and
 * checked against the literal `https://` prefix the 0082 CHECK tests for. Unlike
 * the legal links it cannot be emptied — the column is NOT NULL and the rider
 * app needs a server — so anything else keeps the stored value, which the next
 * render shows back to the admin. Trailing slashes are dropped so callers can
 * append `/route/v1/...` without producing `//`.
 */
function routingBaseUrl(raw: FormDataEntryValue | null, fallback: string): string {
  const url = stripTrailingSlashes(safeApkUrl(str(raw)));
  return /^https:\/\/[^/]/i.test(url) ? url : fallback;
}

/**
 * A privacy or terms link: `safeApkUrl`, plus the literal `https://` prefix the
 * 0081 CHECK constraints test for. `https:example.com` parses as an https URL,
 * so without the second test it would pass here, be refused by the database,
 * and take the whole settings save down with it.
 */
function legalLink(raw: FormDataEntryValue | null): string {
  const url = safeApkUrl(str(raw));
  return /^https:\/\//i.test(url) ? url : "";
}

/** 0 to 600 (0191's CHECK), clamped. Absent or junk keeps what is stored. */
function customerCancelSeconds(form: FormData, current: PlatformSettings): number {
  const raw = form.get("customerCancelSeconds");
  const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : Number.NaN;
  if (!Number.isFinite(n)) return current.customerCancelSeconds;
  return Math.min(600, Math.max(0, Math.round(n)));
}

export async function saveSettingsAction(
  _prev: ActionResult,
  form: FormData
): Promise<ActionResult> {
  const admin = await requireRole("admin");
  const limit = await rateLimit(`admin-settings:${admin.id}`, 20, 60_000);
  if (!limit.ok) return { ok: false, error: "Too many saves in a minute. Wait a moment and try again." };
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      error:
        "Demo mode: connect Supabase and apply migration 0015 to persist settings.",
    };
  }

  // Clamped here as well as in the data layer and by a CHECK constraint: this
  // is a public HTTP endpoint, so the number in the form is whatever the caller
  // chose to post, not whatever the number input allowed.
  const vendorCommissionPct = clampCommissionPct(
    num(form.get("vendorCommissionPct"), 0)
  );
  const commissionGstPct = clampCommissionPct(
    num(form.get("commissionGstPct"), 0)
  );

  // Read before write, for the fields this form no longer renders. If the
  // settings row is currently unreadable this bails out rather than saving:
  // `getSettings()` answers with fallback defaults during an outage (see
  // lib/settings.ts), and writing those over a live configuration would turn a
  // transient read failure into permanent data loss.
  const snapshot = await getSettingsSnapshot();
  if (snapshot.source === "unavailable") {
    return {
      ok: false,
      error:
        "Settings can't be read right now, so saving would overwrite your configuration with defaults. Reload and try again.",
    };
  }

  // The cash limits are refused, not clamped: a value nobody meant (a
  // negative, 5000000) must not silently become the limit riders are held to.
  const cashLimits = parseCashLimits(
    {
      limit: form.has("riderCashLimit") ? form.get("riderCashLimit") : undefined,
      maxHours: form.has("riderCashMaxHours") ? form.get("riderCashMaxHours") : undefined,
    },
    { limit: snapshot.settings.riderCashLimit, maxHours: snapshot.settings.riderCashMaxHours }
  );
  if (!cashLimits.ok) return { ok: false, error: cashLimits.error };

  const parsed = parse(form, snapshot.settings, cashLimits);
  // Online counts only when it can really take money: the switch alone is not
  // enough without the Razorpay keys (`onlinePaymentsEnabled`).
  if (!parsed.featureCashPayment && !(parsed.featureOnlinePayment && isRazorpayConfigured)) {
    return {
      ok: false,
      error: parsed.featureOnlinePayment
        ? "Online payment can't take money yet: its keys are not set. Keep cash on."
        : "Keep at least one payment method on. With cash and online both off, no one can order.",
    };
  }
  // A typo is refused, not clamped into a limit nobody chose. The 0198 CHECK agrees.
  if (
    !Number.isInteger(parsed.walletChangeMaxPerOrder) ||
    parsed.walletChangeMaxPerOrder < 1 ||
    parsed.walletChangeMaxPerOrder > 10_000
  ) {
    return { ok: false, error: "The most a rider can add must be a whole number from 1 to 10,000." };
  }

  try {
    await auditedSettings(admin.id, "settings.update", snapshot.settings, parsed, () => updateSettings(parsed));
  } catch (err) {
    // 0177: the platform developer has paused ordering; only they can resume it.
    if (String((err as { message?: string })?.message ?? "").includes("platform_locked")) {
      return {
        ok: false,
        error: "Ordering is paused by the platform developer. Ordering and the customer message can't be changed until they lift the pause.",
      };
    }
    return { ok: false, error: "Couldn't save settings. Try again." };
  }

  // Separate write: the column is admin-only and goes through the service-role
  // client, so it cannot ride along with the RLS-scoped settings update. Kept
  // after it deliberately — if this throws, the rest of the form is already
  // saved and the admin is told which part did not land.
  try {
    await setVendorCommissionDefault(vendorCommissionPct);
    // Same column family, same client, same failure mode — and it deducts from
    // every vendor payout, so it is saved with the rate rather than in a
    // separate pass that could land while the rate did not.
    await setCommissionGstPct(commissionGstPct);
  } catch (e) {
    if (e instanceof CommissionNotMigratedError) {
      return {
        ok: false,
        error:
          "Saved everything except the vendor commission and its GST — apply migrations 0032_platform_commission.sql and 0034_vendor_payments_and_payouts.sql to store them.",
      };
    }
    return {
      ok: false,
      error: "Saved the rest, but couldn't save the vendor commission.",
    };
  }

  // Fees, availability and support text are read across the app — rebuild it.
  revalidatePath("/", "layout");
  revalidatePath("/admin/settings/platform");
  // Settlement previews quote the rate; drop their cached copies too.
  revalidatePath("/admin/settlements", "layout");
  return { ok: true };
}
