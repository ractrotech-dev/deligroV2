import { PageHeader } from "@/components/admin/console";
import { FestivalManager, type FestivalItem } from "@/components/developer/festival-manager";
import { requireRole } from "@/lib/auth";
import { listFestivals } from "@/lib/festival/festival.server";
import { festivalStatus, isFestivalApp, istDay, pickActive, type FestivalRow } from "@/lib/festival/rules";
import { deleteFestivalAction, saveFestivalAction, stopFestivalAction } from "./actions";

export const dynamic = "force-dynamic";

const NOTICE = {
  "not-applied": "Migration 0210 is not applied yet, so nothing can be saved. You can still try the form and the preview. The website and apps have their normal look.",
  unavailable: "The saved themes could not be read, so nothing can be saved right now. Refresh to try again.",
} as const;

function toItems(rows: FestivalRow[], now: Date): FestivalItem[] {
  const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  return rows.map((row) => {
    const status = festivalStatus(row, now);
    const showing = status === "live" ? row.apps.filter(isFestivalApp).map((app) => pickActive(rows, app, now)) : [];
    const hidden = showing.length > 0 && showing.every((s) => s?.id !== row.id);
    const first = day.format(new Date(row.starts_at));
    const last = day.format(new Date(row.ends_at));
    return { row, status, behind: hidden ? (showing[0]?.name ?? null) : null, dates: first === last ? first : `${first} to ${last}` };
  });
}

/**
 * Developer → Festival themes (0210): a season or festival look for the website
 * and the apps, without changing the app or releasing a new one. Only colours,
 * a greeting and a short animation change; see
 * docs/superpowers/specs/2026-12-23-festival-themes-design.md.
 */
export default async function FestivalsPage() {
  await requireRole("developer");
  const list = await listFestivals();
  const now = new Date();

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Festival themes"
        description="Give the website and apps a festival's colours, a greeting on Home and a short animation. Prices, order statuses and layout stay as they are."
      />
      {list.state === "ready" ? null : (
        <p role="status" className="rounded-[var(--c-r)] border border-line bg-[var(--c-tint-amber)] px-3 py-2 text-[12.5px] font-medium text-[color:var(--c-ink-amber)]">
          {NOTICE[list.state]}
        </p>
      )}
      <FestivalManager
        items={toItems(list.rows, now)}
        today={istDay(now)}
        canSave={list.state === "ready"}
        actions={{ save: saveFestivalAction, stop: stopFestivalAction, remove: deleteFestivalAction }}
      />
    </div>
  );
}
