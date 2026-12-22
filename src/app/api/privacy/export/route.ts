import { privacyApiContext, privacyError } from "@/lib/auth/privacy-api.server";
import { exportPersonalData } from "@/lib/data-access/privacy";

/** GET /api/privacy/export: the signed-in person's own information as a file. Five an hour. */
export async function GET() {
  const ctx = await privacyApiContext("export", 5, 60 * 60_000);
  if (ctx instanceof Response) return ctx;
  try {
    const file = await exportPersonalData(ctx.profile.id, ctx.profile.role);
    return new Response(JSON.stringify(file, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="my-deligro-information.json"',
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return privacyError(e, "api/privacy/export");
  }
}
