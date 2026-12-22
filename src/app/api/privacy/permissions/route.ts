import { privacyApiContext, privacyJson } from "@/lib/auth/privacy-api.server";
import { NOT_REQUESTED, permissionsFor } from "@/lib/privacy/permissions";
import { recipientNames } from "@/lib/privacy/recipients";

/** GET /api/privacy/permissions: every permission Deligro may ask this person's role for, explained. */
export async function GET() {
  const ctx = await privacyApiContext("permissions", 60);
  if (ctx instanceof Response) return ctx;
  return privacyJson({
    permissions: permissionsFor(ctx.role).map((p) => ({
      ...p, android: undefined, disclosure: { ...p.disclosure, recipients: recipientNames(p.disclosure.recipients) },
    })),
    neverRequested: NOT_REQUESTED.map(({ id, label, why }) => ({ id, label, why })),
  });
}
