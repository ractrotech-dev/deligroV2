import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { Empty, Figure, FigureRow, PageHeader, Section } from "@/components/admin/console";
import { DataTable, type Column } from "@/components/admin/data-table";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { signupSourceReport, type SourceReport, type SourceRow } from "@/lib/data-access/signup-source";
import { SITE_URL } from "@/lib/site";

/**
 * Admin → Sign-up sources. Which promotion brought customers, and whether they
 * ordered: per link tag, sign-ups in the window and how many of them have a
 * delivered order (signup_source_report, 0205).
 *
 * Desktop only, like every admin screen. Read-only. The tag itself is set by
 * the proxy from ?src= / utm_source and saved at OTP sign-up
 * (lib/marketing/signup-source.ts); this page also shows how to make a link.
 */
export const dynamic = "force-dynamic";

const WINDOWS = [
  { id: "30", label: "Last 30 days", days: 30 },
  { id: "90", label: "Last 90 days", days: 90 },
  { id: "365", label: "Last 12 months", days: 365 },
] as const;

const nf = new Intl.NumberFormat("en-IN");
const day = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(iso))
    : "—";
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");

const columns: Column<SourceRow>[] = [
  {
    key: "source",
    header: "Tag",
    cell: (r) =>
      r.source ? (
        <span className="text-data text-[13px] font-semibold">{r.source}</span>
      ) : (
        <span className="text-[13px] text-muted">No tag</span>
      ),
  },
  {
    key: "signups",
    header: "Sign-ups",
    align: "right",
    width: "w-[110px]",
    cell: (r) => <span className="text-data text-[13px] tabular-nums">{nf.format(r.signups)}</span>,
  },
  {
    key: "ordered",
    header: "Ordered",
    align: "right",
    width: "w-[110px]",
    cell: (r) => <span className="text-data text-[13px] font-semibold tabular-nums">{nf.format(r.ordered)}</span>,
  },
  {
    key: "rate",
    header: "Ordered %",
    align: "right",
    width: "w-[110px]",
    cell: (r) => <span className="text-data text-[13px] tabular-nums">{pct(r.ordered, r.signups)}</span>,
  },
  {
    key: "orders",
    header: "Delivered orders",
    align: "right",
    width: "w-[150px]",
    cell: (r) => <span className="text-data text-[13px] tabular-nums">{nf.format(r.deliveredOrders)}</span>,
  },
  {
    key: "span",
    header: "Sign-ups between",
    width: "w-[230px]",
    cell: (r) => (
      <span className="text-data whitespace-nowrap text-[11.5px] text-muted">
        {day(r.firstSignup)} – {day(r.lastSignup)}
      </span>
    ),
  },
];

export default async function SignupSourcesPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ window?: string }> }>) {
  await requireRole("admin");
  const { window: w } = await searchParams;
  const win = WINDOWS.find((x) => x.id === w) ?? WINDOWS[1];
  const report: SourceReport = isSupabaseConfigured ? await signupSourceReport(win.days) : { state: "ok", rows: [] };

  const rows = report.state === "ok" ? report.rows : [];
  const total = rows.reduce((n, r) => n + r.signups, 0);
  const tagged = rows.filter((r) => r.source).reduce((n, r) => n + r.signups, 0);
  const ordered = rows.reduce((n, r) => n + r.ordered, 0);
  const example = `${SITE_URL}/welcome?src=poster-dec`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sign-up sources"
        description="Which promotion brought each new customer, and whether they went on to order."
        actions={
          <nav className="flex gap-2" aria-label="Window">
            {WINDOWS.map((x) => (
              <Link
                key={x.id}
                href={`/admin/sources?window=${x.id}`}
                className={x.id === win.id ? "c-btn c-btn-dark" : "c-btn c-btn-outline"}
                aria-current={x.id === win.id ? "page" : undefined}
              >
                {x.label}
              </Link>
            ))}
          </nav>
        }
      />

      <Section flush>
        <FigureRow>
          <Figure label="New customers" value={nf.format(total)} note={win.label} />
          <Figure label="From a tagged link" value={nf.format(tagged)} note={pct(tagged, total)} />
          <Figure label="Have ordered" value={nf.format(ordered)} note={pct(ordered, total)} />
        </FigureRow>
      </Section>

      <Section title="By tag" meta={win.label}>
        {report.state === "pending" ? (
          <Empty>Migration 0205 has not been applied to this database yet, so no sources are recorded.</Empty>
        ) : report.state === "error" ? (
          <Empty>The report could not be read just now. Try again in a minute.</Empty>
        ) : rows.length === 0 ? (
          <Empty action={{ href: "/admin/sources?window=365", label: "Last 12 months" }}>
            No new customers in this window.
          </Empty>
        ) : (
          <DataTable columns={columns} rows={rows} rowKey={(r) => r.source ?? "(none)"} />
        )}
      </Section>

      <Section title="How to tag a link" className="admin-measure">
        <p className="text-[13px] leading-relaxed text-muted">
          Give each place you promote Deligro its own tag, and add it to the link:{" "}
          <code className="text-data text-ink">?src=</code> followed by the tag. Use small letters, numbers and dashes,
          for example <code className="text-data text-ink">poster-dec</code>,{" "}
          <code className="text-data text-ink">wa-bemetara</code> or{" "}
          <code className="text-data text-ink">shop-sharma-counter</code>. Links with{" "}
          <code className="text-data text-ink">utm_source</code> work too.
        </p>
        <p className="mt-3 text-[13px]">
          <code className="text-data">{example}</code>
        </p>
        <p className="mt-3 text-[12px] leading-relaxed text-muted">
          The first tag a visitor arrives with is kept for 30 days and saved when they sign up. Customers who were
          already signed up are not counted again, and sign-ups from before this was switched on show as No tag.
        </p>
      </Section>
    </div>
  );
}
