"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { DriveAccessEnded, disconnectDrive, setDriveFolder } from "@/lib/data-access/google-drive";
import { logOpsAction } from "@/lib/data-access/ops-audit";

export type DriveActionResult = { ok: true } | { ok: false; error: string };

const TOO_MANY = "Too many requests at once. Wait a moment and try again.";

/** Forgets the Google account. Photos already on dishes stay there. */
export async function disconnectDriveAction(): Promise<DriveActionResult> {
  const admin = await requireRole("admin");
  const limit = await rateLimit(`drive-change:${admin.id}`, 30, 60_000);
  if (!limit.ok) return { ok: false, error: TOO_MANY };
  try {
    await disconnectDrive();
  } catch {
    return { ok: false, error: "Couldn't disconnect. Try again." };
  }
  // Written out, not through a helper, so the audit coverage check can see the code.
  await logOpsAction({ actorId: admin.id, action: "storage.drive_disconnected", entityType: "platform", entityId: null, after: {} }).catch(() => undefined);
  revalidatePath("/admin/storage");
  return { ok: true };
}

export async function setDriveFolderAction(link: string): Promise<DriveActionResult> {
  const admin = await requireRole("admin");
  const limit = await rateLimit(`drive-change:${admin.id}`, 30, 60_000);
  if (!limit.ok) return { ok: false, error: TOO_MANY };
  try {
    const res = await setDriveFolder(String(link));
    if (!res.ok) return res;
    await logOpsAction({ actorId: admin.id, action: "storage.drive_folder", entityType: "platform", entityId: null, after: { name: res.name } }).catch(() => undefined);
  } catch (e) {
    return {
      ok: false,
      error: e instanceof DriveAccessEnded ? "Google Drive access ended. Connect it again." : "Couldn't save that folder. Try again.",
    };
  }
  revalidatePath("/admin/storage");
  return { ok: true };
}
