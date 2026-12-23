import { NextResponse } from "next/server";
import { getActiveFestival } from "@/lib/festival/festival.server";
import { isFestivalApp } from "@/lib/festival/rules";

/**
 * GET /api/festival?app=customer|partner|rider|manager — the festival look that
 * app shows right now (0210). Public on purpose: it is a greeting and colours,
 * the same for everybody, and it carries nothing about who made it. Which one is
 * on is decided from its dates. Any trouble answers null, the normal look.
 *
 * → 200 { festival: PublicFestival | null }   400 when `app` is missing or unknown
 *
 * `Cache-Control: public, max-age=60` is set in next.config.ts, beside the
 * no-store rule for the rest of /api that would otherwise win.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const app = new URL(request.url).searchParams.get("app");
  if (!isFestivalApp(app)) {
    return NextResponse.json({ error: "app must be customer, partner, rider or manager" }, { status: 400 });
  }
  return NextResponse.json({ festival: await getActiveFestival(app) });
}
