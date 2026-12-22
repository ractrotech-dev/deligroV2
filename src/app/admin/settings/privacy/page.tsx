import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { Empty, PageHeader, Section, StatusText } from "@/components/admin/console";
import { DataTable, type Column } from "@/components/admin/data-table";
import {
  listDeletionRequests, listRetentionPolicies, PrivacyNotReadyError,
  type AdminDeletionRequest, type RetentionPolicy,
} from "@/lib/data-access/privacy";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { DeletionDecision, RetentionEditor } from "./privacy-controls";

/**
 * Settings → Privacy. WEB. Requests to close an account, and how long each kind of
 * information is kept (0208). A customer's request runs by itself after the waiting time;
 * the ones that need a person come first.
 */
export const dynamic = "force-dynamic";

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "–";

const ROLE_LABEL: Record<string, string> = { customer: "Customer", restaurant: "Shop", driver: "Rider", manager: "Manager" };

/** Where the open money, cash and access of each kind of account is settled. */
const WORK: Record<string, { href: string; label: string }> = {
  customer: { href: "/admin/customer-wallets", label: "Customer wallets" },
  restaurant: { href: "/admin/vendors", label: "Shops" },
  driver: { href: "/admin/riders", label: "Riders" },
  manager: { href: "/admin/settings/employees", label: "Team" },
};

const requestColumns: Column<AdminDeletionRequest>[] = [
  {
    key: "who",
    header: "Person",
    cell: (r) => (
      <div>
        <span className="block text-[13.5px] font-semibold text-ink">{r.name ?? "Account removed"}</span>
        <span className="block text-[12px] text-muted">{[ROLE_LABEL[r.role] ?? r.role, r.phone].filter(Boolean).join(" · ")}</span>
      </div>
    ),
  },
  { key: "asked", header: "Asked", width: "w-[110px]", cell: (r) => <span className="text-[12.5px]">{day(r.requestedAt)}</span> },
  {
    key: "status",
    header: "Status",
    width: "w-[190px]",
    cell: (r) =>
      r.status === "in_review" ? <StatusText tone="amber">Needs you</StatusText>
      : r.status === "scheduled" ? <StatusText tone="blue">{`Erased on ${day(r.dueAt)}`}</StatusText>
      : r.status === "completed" ? <StatusText tone="green">{`Done ${day(r.finishedAt)}`}</StatusText>
      : <StatusText tone="neutral">{r.status === "refused" ? "Refused" : "Called off"}</StatusText>,
  },
  {
    key: "action",
    header: "",
    width: "w-[460px]",
    cell: (r) =>
      r.status === "in_review" ? (
        <div className="space-y-1">
          <p className="text-[12px] text-muted">
            {r.role === "customer" ? "Has wallet points or a shop. Settle that first in " : "Settle money and access first in "}
            <Link href={(WORK[r.role] ?? WORK.manager).href} className="font-semibold text-accent hover:underline">
              {(WORK[r.role] ?? WORK.manager).label}
            </Link>
            .
          </p>
          <DeletionDecision id={r.id} customer={r.role === "customer"} />
        </div>
      ) : (
        <span className="text-[12.5px] text-muted">{r.adminNote ?? r.reason ?? ""}</span>
      ),
  },
];

const retentionColumns: Column<RetentionPolicy>[] = [
  {
    key: "what",
    header: "What",
    cell: (p) => (
      <div>
        <span className="block text-[13.5px] font-semibold text-ink">{p.label}</span>
        <span className="block text-[12px] leading-relaxed text-muted">{p.basis}</span>
      </div>
    ),
  },
  {
    key: "days",
    header: "Kept for",
    width: "w-[190px]",
    cell: (p) => (
      <div className="text-[12.5px]">
        <span className="block">{p.days === null ? "Not decided, nothing is erased" : `${p.days} days`}</span>
        {p.legalReview ? <StatusText tone="amber">Needs legal advice</StatusText> : null}
      </div>
    ),
  },
  {
    key: "change",
    header: "",
    width: "w-[420px]",
    cell: (p) =>
      p.enforcedBy === "job" ? (
        <RetentionEditor policyKey={p.key} days={p.days} label={p.label} />
      ) : (
        <span className="text-[12.5px] text-muted">{p.enforcedBy === "record" ? "A record. Not erased by itself." : "Fixed in the software."}</span>
      ),
  },
];

export default async function AdminPrivacyPage() {
  await requireRole("admin");
  const header = (
    <PageHeader
      title="Privacy"
      description="Requests to close an account, and how long Deligro keeps things."
      back={{ href: "/admin/settings", label: "Settings" }}
    />
  );
  if (!isSupabaseConfigured) {
    return (
      <>
        {header}
        <Empty>Connect Supabase to manage privacy.</Empty>
      </>
    );
  }

  let requests: AdminDeletionRequest[];
  let policies: RetentionPolicy[];
  try {
    [requests, policies] = await Promise.all([listDeletionRequests(), listRetentionPolicies()]);
  } catch (e) {
    return (
      <>
        {header}
        <Empty>{e instanceof PrivacyNotReadyError ? "Apply migration 0208 to use this page." : "Couldn't load this page. Try again."}</Empty>
      </>
    );
  }
  const waiting = requests.filter((r) => r.status === "in_review").length;

  return (
    <>
      {header}
      <Section title="Accounts to close" meta={waiting ? `${waiting} need you` : undefined} flush>
        <DataTable
          columns={requestColumns}
          rows={[...requests].sort((a, b) => Number(b.status === "in_review") - Number(a.status === "in_review"))}
          rowKey={(r) => r.id}
          caption="Requests to close an account"
          empty={<Empty>Nobody has asked to close their account.</Empty>}
        />
      </Section>
      <Section title="How long things are kept" description="Everyone sees these times in their app under Privacy & security.">
        <DataTable columns={retentionColumns} rows={policies} rowKey={(p) => p.key} caption="How long information is kept" />
      </Section>
    </>
  );
}
