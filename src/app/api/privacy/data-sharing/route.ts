import { privacyApiContext, privacyJson } from "@/lib/auth/privacy-api.server";
import { dataSharingFor } from "@/lib/privacy/sharing";

/** GET /api/privacy/data-sharing: who receives this person's information, what and why. */
export async function GET() {
  const ctx = await privacyApiContext("sharing", 60);
  if (ctx instanceof Response) return ctx;
  return privacyJson(dataSharingFor(ctx.role));
}
