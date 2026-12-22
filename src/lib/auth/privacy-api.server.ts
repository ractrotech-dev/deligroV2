import "server-only";
import { NextResponse } from "next/server";
import { getProfile, type Profile, type Role } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { PrivacyNotReadyError, PrivacyRefusedError } from "@/lib/data-access/privacy";
import { captureError } from "@/lib/obs/emit";
import type { PrivacyPlatform, PrivacyRole } from "@/lib/privacy/types";

/** The database's role names, in the words the registry uses. */
const ROLES: Partial<Record<Role, PrivacyRole>> = {
  customer: "customer", restaurant: "vendor", driver: "rider", manager: "manager", admin: "admin",
};

export function privacyRoleOf(role: Role): PrivacyRole | null {
  return ROLES[role] ?? null;
}

export interface PrivacyApiContext {
  profile: Profile;
  role: PrivacyRole;
}

/**
 * Who is asking, for every /api/privacy route: signed in, with the role read from their
 * own profile, and rate-limited per person. A suspended or restricted account passes on
 * purpose, since it keeps the right to see, export and delete its information.
 */
export async function privacyApiContext(
  bucket: string,
  limit: number,
  windowMs = 60_000
): Promise<PrivacyApiContext | Response> {
  if (!isSupabaseConfigured) return NextResponse.json({ error: "backend_not_configured" }, { status: 503 });
  const profile = await getProfile();
  if (!profile) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const role = privacyRoleOf(profile.role);
  if (!role) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const result = await rateLimit(`privacy-${bucket}:${profile.id}`, limit, windowMs);
  if (!result.ok) return tooManyRequests(result);
  return { profile, role };
}

/** Personal answers are never cached by a browser or a proxy. */
export function privacyJson(body: unknown, status = 200): Response {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function privacyError(e: unknown, source: string): Response {
  if (e instanceof PrivacyNotReadyError) return privacyJson({ error: "not_ready" }, 503);
  if (e instanceof PrivacyRefusedError) return privacyJson({ error: e.refusal }, 409);
  captureError(e, { source });
  return privacyJson({ error: "server_error" }, 500);
}

export function platformFrom(v: unknown): PrivacyPlatform | null {
  return v === "web" || v === "android" || v === "ios" ? v : null;
}
