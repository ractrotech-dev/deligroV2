import { readJsonObject } from "@/lib/auth/manager-api.server";
import { platformFrom, privacyApiContext, privacyError, privacyJson } from "@/lib/auth/privacy-api.server";
import { PERMISSION_EVENTS, recordPermissionEvent, type PermissionEvent } from "@/lib/data-access/privacy";
import { isPermissionId, permission, permissionsFor } from "@/lib/privacy/permissions";

/**
 * POST /api/privacy/permissions/events: { permission, event, platform, version }
 *
 * What was explained and what the person answered. Only an id from the registry that
 * belongs to their own role is accepted, and nothing else in the body is kept: no
 * position, photo or device token can end up here.
 */
export async function POST(request: Request) {
  const ctx = await privacyApiContext("permission-event", 60);
  if (ctx instanceof Response) return ctx;
  const body = await readJsonObject(request);
  const platform = platformFrom(body?.platform);
  const event = PERMISSION_EVENTS.find((e) => e === body?.event) as PermissionEvent | undefined;
  if (!body || !isPermissionId(body.permission) || !event || !platform) return privacyJson({ error: "invalid_body" }, 400);
  const def = permission(body.permission);
  const version = body.version;
  // A customer or an admin can also run a shop, and then meets the shop's explanations.
  const mine = permissionsFor(ctx.role).some((p) => p.id === def.id) || (def.role === "vendor" && ctx.role !== "rider");
  if (!mine) return privacyJson({ error: "forbidden" }, 403);
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1 || version > def.disclosure.version) {
    return privacyJson({ error: "invalid_version" }, 400);
  }
  try {
    await recordPermissionEvent(ctx.profile.id, { permission: def.id, event, platform, version });
    return privacyJson({ ok: true });
  } catch (e) {
    return privacyError(e, "api/privacy/permissions/events");
  }
}
