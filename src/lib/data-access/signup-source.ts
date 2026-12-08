import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingFunction } from "@/lib/data-access/rpc-fallback";
import { isMissingColumnOnWrite } from "@/lib/data-access/column-fallback";
import { normaliseSource } from "@/lib/marketing/signup-source";
import { captureError } from "@/lib/obs/emit";

/**
 * profiles.signup_source (0205): the promotion tag a new customer arrived with.
 * See lib/marketing/signup-source.ts for how the tag is captured.
 */

/**
 * Store the tag on a just-created account. Called only from the OTP verify
 * route, after the code is proven and only for the account that code resolved
 * to — that proof is the authorization for the service-role write (AGENTS.md
 * rule 5). Write-once (`signup_source is null`, and the 0205 trigger).
 *
 * Never throws and never blocks the sign-in: before 0205 is applied the column
 * is missing and this does nothing.
 */
export async function recordSignupSource(userId: string, raw: string): Promise<void> {
  const source = normaliseSource(raw);
  if (!source) return;
  try {
    const { error } = await createAdminClient()
      .from("profiles")
      .update({ signup_source: source } as never)
      .eq("id", userId)
      .is("signup_source", null);
    // 0205 not applied yet — expected during rollout, not an incident.
    if (error && !isMissingColumnOnWrite(error)) {
      captureError(error, { source: "signup-source", attrs: { op: "record" } });
    }
  } catch (err) {
    captureError(err, { source: "signup-source", attrs: { op: "record" } });
  }
}

export type SourceRow = {
  /** null = signed up from an untagged link. */
  source: string | null;
  signups: number;
  /** Of those sign-ups, how many have at least one delivered order. */
  ordered: number;
  deliveredOrders: number;
  firstSignup: string | null;
  lastSignup: string | null;
};

export type SourceReport =
  | { state: "ok"; rows: SourceRow[] }
  | { state: "pending" }
  | { state: "error" };

/** Admin → Sign-up sources. Callers must have passed requireRole("admin"). */
export async function signupSourceReport(days: number): Promise<SourceReport> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  try {
    const { data, error } = await createAdminClient().rpc("signup_source_report" as never, {
      p_since: since.toISOString(),
    } as never);
    if (error) {
      if (isMissingFunction(error)) return { state: "pending" };
      captureError(error, { source: "signup-source", attrs: { op: "report" } });
      return { state: "error" };
    }
    const rows = ((data ?? []) as {
      source: string | null;
      signups: number | string;
      ordered: number | string;
      delivered_orders: number | string;
      first_signup: string | null;
      last_signup: string | null;
    }[]).map((r) => ({
      source: r.source,
      signups: Number(r.signups) || 0,
      ordered: Number(r.ordered) || 0,
      deliveredOrders: Number(r.delivered_orders) || 0,
      firstSignup: r.first_signup,
      lastSignup: r.last_signup,
    }));
    return { state: "ok", rows };
  } catch (err) {
    captureError(err, { source: "signup-source", attrs: { op: "report" } });
    return { state: "error" };
  }
}
