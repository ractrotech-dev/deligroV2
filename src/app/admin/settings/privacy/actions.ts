"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { isUuid } from "@/lib/auth/manager-scope";
import { rateLimit } from "@/lib/rate-limit";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { decideDeletion, PrivacyNotReadyError, PrivacyRefusedError, setRetentionDays } from "@/lib/data-access/privacy";

/**
 * Admin → Settings → Privacy (migration 0208). Admin-only, checked again here because a
 * Server Action is a public endpoint, and once more in the database, which also writes the
 * audit entry in the same transaction as the change.
 */

export interface PrivacyActionResult {
  ok: boolean;
  error?: string;
}

const REFUSED: Record<string, string> = {
  wallet_not_empty: "This customer still has wallet points. Settle them first (Money → Customer wallets).",
  owns_shop: "This customer still owns a shop. Move or delete the shop first (Shops).",
  note_required: "Write what was done, or why it can't be.",
  reason_required: "Write why the time changes.",
  not_adjustable: "This time isn't set here.",
};

async function gate(): Promise<{ adminId: string } | PrivacyActionResult> {
  const admin = await requireRole("admin");
  if (!isSupabaseConfigured) return { ok: false, error: "Demo mode: connect Supabase to manage privacy." };
  const limit = await rateLimit(`admin-privacy:${admin.id}`, 30, 60_000);
  if (!limit.ok) return { ok: false, error: "Too many changes at once. Wait a moment." };
  return { adminId: admin.id };
}

function failure(e: unknown): PrivacyActionResult {
  if (e instanceof PrivacyNotReadyError) return { ok: false, error: "Privacy needs migration 0208 applied first." };
  if (e instanceof PrivacyRefusedError) return { ok: false, error: REFUSED[e.refusal] ?? "That isn't possible." };
  return { ok: false, error: "Couldn't save. Try again." };
}

export async function decideDeletionAction(input: { id: string; decision: "completed" | "refused"; note: string }): Promise<PrivacyActionResult> {
  const ctx = await gate();
  if (!("adminId" in ctx)) return ctx;
  const note = typeof input?.note === "string" ? input.note.trim().slice(0, 500) : "";
  if (!isUuid(input?.id) || (input.decision !== "completed" && input.decision !== "refused")) return { ok: false, error: "Couldn't read that request." };
  if (!note) return { ok: false, error: REFUSED.note_required };
  try {
    const done = await decideDeletion(ctx.adminId, input.id, input.decision, note);
    revalidatePath("/admin/settings/privacy");
    return done ? { ok: true } : { ok: false, error: "This request was already answered." };
  } catch (e) {
    return failure(e);
  }
}

export async function setRetentionAction(input: { key: string; days: number | null; reason: string }): Promise<PrivacyActionResult> {
  const ctx = await gate();
  if (!("adminId" in ctx)) return ctx;
  const days = input?.days ?? null;
  const reason = typeof input?.reason === "string" ? input.reason.trim().slice(0, 300) : "";
  if (typeof input?.key !== "string" || !/^[a-z_]{3,60}$/.test(input.key)) return { ok: false, error: "Couldn't read that change." };
  // Refused rather than clamped: a typo here would erase things.
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) return { ok: false, error: "Enter whole days from 1 to 3650, or leave it empty for no limit." };
  if (!reason) return { ok: false, error: REFUSED.reason_required };
  try {
    await setRetentionDays(ctx.adminId, input.key, days, reason);
    revalidatePath("/admin/settings/privacy");
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}
