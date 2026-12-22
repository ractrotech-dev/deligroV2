import { readJsonObject } from "@/lib/auth/manager-api.server";
import { platformFrom, privacyApiContext, privacyError, privacyJson } from "@/lib/auth/privacy-api.server";
import { cancelDeletion, latestDeletionRequest, requestDeletion } from "@/lib/data-access/privacy";

/** GET /api/privacy/deletion: the latest request to close this account, or null. */
export async function GET() {
  const ctx = await privacyApiContext("deletion-read", 60);
  if (ctx instanceof Response) return ctx;
  try {
    return privacyJson({ request: await latestDeletionRequest(ctx.profile.id) });
  } catch (e) {
    return privacyError(e, "api/privacy/deletion");
  }
}

/**
 * POST /api/privacy/deletion: { confirm: true, reason?, platform }
 *
 * Closes the signed-in person's own account; there is no way to name another one. A
 * customer's is erased after the waiting time. A shop's, rider's or manager's goes to an
 * admin first, as does a customer's with wallet money. 409 `order_in_progress` while an
 * order is open.
 */
export async function POST(request: Request) {
  const ctx = await privacyApiContext("deletion-write", 5, 60 * 60_000);
  if (ctx instanceof Response) return ctx;
  const body = await readJsonObject(request);
  const platform = platformFrom(body?.platform);
  if (body?.confirm !== true || !platform) return privacyJson({ error: "invalid_body" }, 400);
  try {
    return privacyJson({
      request: await requestDeletion(ctx.profile.id, typeof body.reason === "string" ? body.reason.slice(0, 300) : null, platform),
    });
  } catch (e) {
    return privacyError(e, "api/privacy/deletion");
  }
}

/** DELETE /api/privacy/deletion: change of mind, before it has happened. */
export async function DELETE() {
  const ctx = await privacyApiContext("deletion-cancel", 20);
  if (ctx instanceof Response) return ctx;
  try {
    const cancelled = await cancelDeletion(ctx.profile.id);
    return cancelled ? privacyJson({ ok: true }) : privacyJson({ error: "nothing_to_cancel" }, 404);
  } catch (e) {
    return privacyError(e, "api/privacy/deletion");
  }
}
