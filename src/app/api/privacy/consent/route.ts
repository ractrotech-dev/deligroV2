import { readJsonObject } from "@/lib/auth/manager-api.server";
import { platformFrom, privacyApiContext, privacyError, privacyJson } from "@/lib/auth/privacy-api.server";
import { readConsents, setConsent } from "@/lib/data-access/privacy";
import { consentDefinition, consentHolds, consentsFor } from "@/lib/privacy/consent";

/** GET /api/privacy/consent: the signed-in person's optional choices and what each one means. */
export async function GET() {
  const ctx = await privacyApiContext("consent-read", 60);
  if (ctx instanceof Response) return ctx;
  try {
    const rows = await readConsents(ctx.profile.id);
    return privacyJson({
      choices: consentsFor(ctx.role).map((c) => ({
        purpose: c.purpose, title: c.title, summary: c.summary, detail: c.detail, whenOff: c.whenOff,
        version: c.version, inUse: c.inUse,
        granted: consentHolds(c.purpose, rows.find((r) => r.purpose === c.purpose)),
      })),
    });
  } catch (e) {
    return privacyError(e, "api/privacy/consent");
  }
}

/**
 * POST /api/privacy/consent: { purpose, granted, version, platform, source? }
 *
 * A yes must name the wording it answers (`version`); an older one is refused with 409
 * `disclosure_changed`, so nobody agrees to a text they were not shown. A no is always taken.
 */
export async function POST(request: Request) {
  const ctx = await privacyApiContext("consent-write", 20);
  if (ctx instanceof Response) return ctx;
  const body = await readJsonObject(request);
  const def = consentDefinition(body?.purpose);
  const platform = platformFrom(body?.platform);
  if (!body || !def || typeof body.granted !== "boolean" || !platform) return privacyJson({ error: "invalid_body" }, 400);
  if (!def.inUse || !def.roles.includes(ctx.role)) return privacyJson({ error: "not_available" }, 400);
  if (body.granted && body.version !== def.version) return privacyJson({ error: "disclosure_changed", version: def.version }, 409);
  try {
    await setConsent(ctx.profile.id, {
      purpose: def.purpose, granted: body.granted, version: def.version, platform,
      source: body.source === "prompt" ? "prompt" : "settings",
    });
    return privacyJson({ ok: true, purpose: def.purpose, granted: body.granted });
  } catch (e) {
    return privacyError(e, "api/privacy/consent");
  }
}
