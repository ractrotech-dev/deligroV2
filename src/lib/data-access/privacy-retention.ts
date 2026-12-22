import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { captureError } from "@/lib/obs/emit";
import { deletePushUser } from "@/lib/notifications/onesignal";
import { SUPPORT_BUCKET } from "@/lib/data-access/support-attachments";

/**
 * The part of keeping information only as long as needed that runs by itself (0208),
 * from the dispatch sweep, at most once an hour:
 *
 *   1. customers whose waiting time is over are erased in the database, in one step;
 *   2. their stored files and their notification account, which live outside the
 *      database, are removed after that and retried until it has worked;
 *   3. `privacy_retention_sweep()` clears what is past its time in data_retention_policies.
 *
 * Before 0208 every read fails as "missing" and nothing happens.
 */

const BATCH = 20;
/** Both buckets name each person's folder after their account id. */
const PERSONAL_BUCKETS = ["avatars", SUPPORT_BUCKET] as const;

type Db = ReturnType<typeof createAdminClient>;

async function removeFolder(db: Db, bucket: string, folder: string): Promise<void> {
  for (;;) {
    const { data, error } = await db.storage.from(bucket).list(folder, { limit: 100 });
    if (error) {
      // A bucket this database never had holds nothing of anybody's.
      if (/not found/i.test(error.message)) return;
      throw error;
    }
    const paths = (data ?? []).map((f) => `${folder}/${f.name}`);
    if (paths.length === 0) return;
    const removed = await db.storage.from(bucket).remove(paths);
    if (removed.error) throw removed.error;
    // Nothing went although files are listed: stop instead of going round for ever.
    if ((removed.data ?? []).length === 0) throw new Error(`could not remove files from ${bucket}`);
  }
}

export interface PrivacySweepResult {
  erased: number;
  cleared: number;
}

export async function runPrivacyRetention(now: Date): Promise<PrivacySweepResult> {
  const db = createAdminClient();
  const result: PrivacySweepResult = { erased: 0, cleared: 0 };
  const report = (e: unknown, step: string) => captureError(e, { source: "privacy-retention", attrs: { step } });

  const due = await db
    .from("account_deletion_requests")
    .select("id")
    .eq("status", "scheduled")
    .lte("due_at", now.toISOString())
    .order("due_at")
    .limit(BATCH)
    .overrideTypes<{ id: string }[]>();
  if (due.error) return result;
  for (const { id } of due.data ?? []) {
    const { data, error } = await db.rpc("erase_customer_account", { p_request: id });
    if (error) report(error, "erase");
    else if (data === "erased") result.erased++;
  }

  const files = await db
    .from("account_deletion_requests")
    .select("id, user_id")
    .eq("status", "completed")
    .eq("role", "customer")
    .is("files_removed_at", null)
    .order("requested_at")
    .limit(BATCH)
    .overrideTypes<{ id: string; user_id: string | null }[]>();
  for (const row of files.data ?? []) {
    try {
      if (row.user_id) {
        for (const bucket of PERSONAL_BUCKETS) await removeFolder(db, bucket, row.user_id);
        if (!(await deletePushUser(row.user_id))) throw new Error("notification account not removed");
      }
      const { error } = await db.rpc("account_deletion_files_removed", { p_request: row.id });
      if (error) throw error;
    } catch (e) {
      report(e, "files");
    }
  }

  const { data, error } = await db.rpc("privacy_retention_sweep");
  if (error) report(error, "sweep");
  else result.cleared = Object.values((data ?? {}) as Record<string, number>).reduce((n, v) => n + Number(v || 0), 0);
  return result;
}
