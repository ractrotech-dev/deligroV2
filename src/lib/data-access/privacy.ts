import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingColumn, isMissingTable } from "@/lib/data-access/schema-probe";
import { readAllRows } from "@/lib/data-access/read-all";
import { consentHolds, type ConsentRow } from "@/lib/privacy/consent";
import type { ConsentPurpose, PrivacyPlatform } from "@/lib/privacy/types";

/**
 * Privacy choices, permission answers, account closing and the "my information" file
 * (migration 0208). Every function takes the id of someone the caller has already signed
 * in: the routes pass the session's own id, never one from the request.
 *
 * The tables are read-only even to the service role. Writes go through the database's own
 * functions, which read the person's role themselves and keep the receipts.
 */

/** 0208 isn't on this database yet. Routes answer 503 `not_ready`; nothing pretends to have worked. */
export class PrivacyNotReadyError extends Error {
  constructor() {
    super("not_ready");
  }
}

type DbError = { code?: string; message?: string } | null;

function missing(error: DbError): boolean {
  return isMissingTable(error) || error?.code === "PGRST202" || error?.code === "42883";
}

/** The database's own refusals, as codes a route can send back. */
const REFUSALS = [
  "order_in_progress", "admin_account", "note_required", "reason_required",
  "wallet_not_empty", "owns_shop", "not_adjustable", "invalid_decision",
] as const;
export type PrivacyRefusal = (typeof REFUSALS)[number];

export class PrivacyRefusedError extends Error {
  constructor(readonly refusal: PrivacyRefusal) {
    super(refusal);
  }
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await createAdminClient().rpc(fn, args);
  if (error) {
    if (missing(error)) throw new PrivacyNotReadyError();
    const refusal = REFUSALS.find((r) => error.message === r);
    if (refusal) throw new PrivacyRefusedError(refusal);
    throw error;
  }
  return data as T;
}

// ── Choices ─────────────────────────────────────────────────────────────────

export async function readConsents(userId: string): Promise<ConsentRow[]> {
  const { data, error } = await createAdminClient()
    .from("privacy_consents")
    .select("purpose, granted, disclosure_version")
    .eq("user_id", userId)
    .overrideTypes<{ purpose: ConsentPurpose; granted: boolean; disclosure_version: number }[]>();
  if (error) {
    if (missing(error)) throw new PrivacyNotReadyError();
    throw error;
  }
  return (data ?? []).map((r) => ({ purpose: r.purpose, granted: r.granted, version: r.disclosure_version }));
}

/** Has this person said yes to this use? Any failure to find out is a no. */
export async function hasConsent(userId: string, purpose: ConsentPurpose): Promise<boolean> {
  try {
    return consentHolds(purpose, (await readConsents(userId)).find((r) => r.purpose === purpose));
  } catch {
    return false;
  }
}

export function setConsent(
  userId: string,
  input: { purpose: ConsentPurpose; granted: boolean; version: number; platform: PrivacyPlatform; source: "settings" | "prompt" }
): Promise<void> {
  return call("set_privacy_consent", {
    p_user: userId, p_purpose: input.purpose, p_granted: input.granted,
    p_version: input.version, p_platform: input.platform, p_source: input.source,
  });
}

// ── Permission answers ──────────────────────────────────────────────────────

export const PERMISSION_EVENTS = ["explained", "not_now", "granted", "denied", "blocked", "revoked"] as const;
export type PermissionEvent = (typeof PERMISSION_EVENTS)[number];

export function recordPermissionEvent(
  userId: string,
  input: { permission: string; event: PermissionEvent; platform: PrivacyPlatform; version: number }
): Promise<void> {
  return call("log_permission_event", {
    p_user: userId, p_permission: input.permission, p_event: input.event,
    p_platform: input.platform, p_version: input.version,
  });
}

// ── Closing an account ──────────────────────────────────────────────────────

export interface DeletionRequest {
  id: string;
  status: "scheduled" | "in_review" | "completed" | "cancelled" | "refused";
  requestedAt: string;
  /** When the erasure runs. Null while an admin is looking at it. */
  dueAt: string | null;
  /** Why it was refused. */
  note: string | null;
}

interface DeletionRow {
  id: string;
  status: DeletionRequest["status"];
  requested_at: string;
  due_at: string | null;
  note: string | null;
}

function toDeletion(row: DeletionRow): DeletionRequest {
  return {
    id: row.id, status: row.status, requestedAt: row.requested_at, dueAt: row.due_at,
    note: row.status === "refused" ? row.note : null,
  };
}

export async function latestDeletionRequest(userId: string): Promise<DeletionRequest | null> {
  const { data, error } = await createAdminClient()
    .from("account_deletion_requests")
    .select("id, status, requested_at, due_at, note")
    .eq("user_id", userId)
    .order("requested_at", { ascending: false })
    .limit(1)
    .maybeSingle()
    .overrideTypes<DeletionRow>();
  if (error) {
    if (missing(error)) throw new PrivacyNotReadyError();
    throw error;
  }
  return data ? toDeletion(data) : null;
}

export async function requestDeletion(userId: string, reason: string | null, via: PrivacyPlatform): Promise<DeletionRequest> {
  const row = await call<DeletionRow | DeletionRow[]>("request_account_deletion", { p_user: userId, p_reason: reason, p_via: via });
  return toDeletion(Array.isArray(row) ? row[0] : row);
}

export function cancelDeletion(userId: string): Promise<boolean> {
  return call("cancel_account_deletion", { p_user: userId });
}

// ── My information ──────────────────────────────────────────────────────────

interface ExportSection {
  key: string;
  table: string;
  columns: string;
  /** The column holding the person's id. */
  owner: string;
  /** A unique column to page by. */
  order: string;
  filter?: { column: string; value: string | boolean };
}

const ORDER_COLUMNS =
  "id, status, created_at, address, delivery_instructions, payment_method, payment_status, total, delivery_fee, tax_amount, discount, coupon_code, restaurants(name), order_items(name, qty, price)";

const COMMON: readonly ExportSection[] = [
  { key: "profile", table: "profiles", owner: "id", order: "id", columns: "full_name, phone, role, avatar_url, account_status, created_at" },
  { key: "saved_addresses", table: "addresses", owner: "user_id", order: "id", columns: "label, line, lat, lng, is_default, created_at" },
  { key: "orders", table: "orders", owner: "customer_id", order: "id", columns: ORDER_COLUMNS },
  { key: "reviews", table: "reviews", owner: "user_id", order: "id", columns: "restaurant_id, rating, comment, photos, created_at" },
  { key: "favourite_restaurants", table: "favorites", owner: "user_id", order: "restaurant_id", columns: "restaurant_id, created_at" },
  { key: "wallet", table: "wallet_transactions", owner: "user_id", order: "id", columns: "amount, reason, kind, balance_after, order_id, created_at" },
  { key: "messages_from_deligro", table: "user_notifications", owner: "user_id", order: "id", columns: "category, title, body, read_at, created_at" },
  { key: "support_tickets", table: "support_tickets", owner: "requester_id", order: "id", columns: "number, category, subject, status, lat, lng, created_at, resolved_at" },
  // Staff-only notes are not the person's own messages and are left out.
  { key: "support_messages", table: "support_messages", owner: "author_id", order: "id", columns: "ticket_id, body, created_at", filter: { column: "internal", value: false } },
  { key: "privacy_choices", table: "privacy_consent_receipts", owner: "user_id", order: "id", columns: "purpose, granted, disclosure_version, platform, source, created_at" },
  { key: "permission_answers", table: "privacy_permission_events", owner: "user_id", order: "id", columns: "permission, event, platform, disclosure_version, created_at" },
  { key: "account_closing", table: "account_deletion_requests", owner: "user_id", order: "id", columns: "status, requested_at, due_at, finished_at" },
];

const RIDER: readonly ExportSection[] = [
  { key: "online_times", table: "rider_shifts", owner: "driver_id", order: "id", columns: "started_at, ended_at, ended_by" },
  // The masked number only: the file may end up somewhere less safe than the app.
  { key: "documents", table: "rider_documents", owner: "driver_id", order: "id", columns: "doc_type, number_masked, expires_on, status, created_at" },
  { key: "delivery_steps", table: "delivery_events", owner: "driver_id", order: "id", columns: "order_id, kind, method, reason, lat, lng, created_at" },
];

const VENDOR: readonly ExportSection[] = [
  { key: "restaurants", table: "restaurants", owner: "owner_id", order: "id", columns: "id, name, owner_name, owner_mobile, owner_email, shop_phone, address, lat, lng, created_at" },
];

export interface PersonalExport {
  generatedAt: string;
  note: string;
  /** Parts this database doesn't have. Named, so an absent part never reads as "nothing held". */
  notIncluded: string[];
  data: Record<string, unknown[]>;
}

/** Everything held about one person, as rows. Throws rather than hand out a part that failed to read. */
export async function exportPersonalData(userId: string, dbRole: string): Promise<PersonalExport> {
  const db = createAdminClient();
  const sections = [...COMMON, ...(dbRole === "driver" ? RIDER : []), ...(dbRole === "restaurant" ? VENDOR : [])];
  const read = await Promise.all(
    sections.map(async (s) => {
      const { data, error } = await readAllRows<unknown>((from, to) => {
        let q = db.from(s.table).select(s.columns).eq(s.owner, userId);
        if (s.filter) q = q.eq(s.filter.column, s.filter.value);
        return q.order(s.order).range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: unknown }>;
      });
      if (error) {
        if (missing(error as DbError) || isMissingColumn(error as DbError)) return { key: s.key, rows: null };
        throw error;
      }
      return { key: s.key, rows: data };
    })
  );
  return {
    generatedAt: new Date().toISOString(),
    note: "Everything Deligro holds in your account. Photos and documents you uploaded can be opened in the app or asked for through support.",
    notIncluded: read.filter((r) => r.rows === null).map((r) => r.key),
    data: Object.fromEntries(read.filter((r) => r.rows !== null).map((r) => [r.key, r.rows as unknown[]])),
  };
}

// ── Admin ───────────────────────────────────────────────────────────────────

export interface AdminDeletionRequest extends DeletionRequest {
  role: string;
  name: string | null;
  phone: string | null;
  via: string;
  reason: string | null;
  finishedAt: string | null;
  adminNote: string | null;
}

/** The open requests first, then the latest finished ones. The caller checks for an admin. */
export async function listDeletionRequests(limit = 100): Promise<AdminDeletionRequest[]> {
  type Row = DeletionRow & {
    user_id: string | null; role: string; via: string; reason: string | null; finished_at: string | null;
  };
  const db = createAdminClient();
  const columns = "id, user_id, role, status, requested_at, due_at, note, via, reason, finished_at";
  const read = (open: boolean) => {
    const q = db.from("account_deletion_requests").select(columns);
    return (open ? q.in("status", ["scheduled", "in_review"]) : q.not("status", "in", "(scheduled,in_review)"))
      .order("requested_at", { ascending: open })
      .limit(limit)
      .overrideTypes<Row[]>();
  };
  const [open, done] = await Promise.all([read(true), read(false)]);
  const error = open.error ?? done.error;
  if (error) {
    if (missing(error)) throw new PrivacyNotReadyError();
    throw error;
  }
  const rows = [...(open.data ?? []), ...(done.data ?? [])];
  const ids = [...new Set(rows.map((r) => r.user_id).filter((id): id is string => !!id))];
  const people = new Map<string, { full_name: string | null; phone: string | null }>();
  if (ids.length) {
    const { data, error: peopleError } = await db.from("profiles").select("id, full_name, phone").in("id", ids)
      .overrideTypes<{ id: string; full_name: string | null; phone: string | null }[]>();
    if (peopleError) throw peopleError;
    for (const p of data ?? []) people.set(p.id, p);
  }
  return rows.map((r) => ({
    ...toDeletion(r),
    role: r.role, via: r.via, reason: r.reason, finishedAt: r.finished_at, adminNote: r.note,
    name: (r.user_id && people.get(r.user_id)?.full_name) || null,
    phone: (r.user_id && people.get(r.user_id)?.phone) || null,
  }));
}

export function decideDeletion(actorId: string, requestId: string, decision: "completed" | "refused", note: string): Promise<boolean> {
  return call("decide_account_deletion", { p_actor: actorId, p_request: requestId, p_decision: decision, p_note: note });
}

export interface RetentionPolicy {
  key: string;
  label: string;
  /** Null: not decided, nothing is erased. */
  days: number | null;
  basis: string;
  enforcedBy: "job" | "code" | "record";
  legalReview: boolean;
}

export async function listRetentionPolicies(): Promise<RetentionPolicy[]> {
  const { data, error } = await createAdminClient()
    .from("data_retention_policies")
    .select("key, label, days, basis, enforced_by, legal_review")
    .order("label")
    .overrideTypes<{ key: string; label: string; days: number | null; basis: string; enforced_by: RetentionPolicy["enforcedBy"]; legal_review: boolean }[]>();
  if (error) {
    if (missing(error)) throw new PrivacyNotReadyError();
    throw error;
  }
  return (data ?? []).map((r) => ({
    key: r.key, label: r.label, days: r.days, basis: r.basis, enforcedBy: r.enforced_by, legalReview: r.legal_review,
  }));
}

export function setRetentionDays(actorId: string, key: string, days: number | null, reason: string): Promise<boolean> {
  return call("set_retention_policy", { p_actor: actorId, p_key: key, p_days: days, p_reason: reason });
}
