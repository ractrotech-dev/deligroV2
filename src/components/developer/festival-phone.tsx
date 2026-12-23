"use client";

import { Search } from "lucide-react";
import { FestivalCanvas } from "@/components/festival/festival-canvas";
import { FestivalGreeting } from "@/components/festival/festival-greeting";
import type { FestivalIntensity, FestivalMotif, FestivalMotion, FestivalPalette } from "@/lib/festival/catalog";
import { APP_GROUND, paletteVars } from "@/lib/festival/look";
import type { ThemeName } from "@/lib/festival/rules";

const DISHES = ["Biryani", "Rolls", "Thali", "Sweets"];
const SHOPS = [
  { name: "Example Kitchen", detail: "North Indian · 25 min" },
  { name: "Example Sweets", detail: "Sweets · 20 min" },
];

/**
 * A small customer Home with a festival on it, for the Developer panel. The
 * greeting and the animation are the real ones; the rest is a sketch with
 * example names, in the customer app's colours rather than the console's.
 */
export function FestivalPhone({
  theme,
  palette,
  title,
  subtitle,
  motif,
  motion,
  intensity,
}: Readonly<{
  theme: ThemeName;
  palette: FestivalPalette;
  title: string;
  subtitle: string;
  motif: FestivalMotif;
  motion: FestivalMotion;
  intensity: FestivalIntensity;
}>) {
  return (
    <figure className="flex w-[268px] flex-col gap-1.5">
      <div
        className="relative h-[520px] overflow-hidden rounded-[26px] border border-line bg-bg text-ink"
        style={{ ...APP_GROUND[theme], ...paletteVars(palette) }}
      >
        <div className="flex h-full flex-col gap-3.5 pt-3.5" aria-hidden="true">
          <div className="px-3.5">
            <p className="text-[10px] font-semibold text-muted">Deliver to</p>
            <p className="text-[13px] font-extrabold">
              Home <span className="font-semibold text-muted">· Bemetara</span>
            </p>
            <div className="mt-2 flex h-9 items-center gap-2 rounded-full bg-surface-2 px-3 text-[11px] text-muted">
              <Search className="size-3.5" />
              Search for a dish
            </div>
          </div>
          <div className="px-3.5">
            <FestivalGreeting title={title || "Greeting title"} subtitle={subtitle} motif={motif} />
          </div>
          <div className="flex justify-between px-3.5">
            {DISHES.map((d) => (
              <span key={d} className="flex w-[52px] flex-col items-center gap-1 text-[10px] font-semibold">
                <span className="size-11 rounded-full bg-accent-soft" />
                {d}
              </span>
            ))}
          </div>
          <div className="flex items-baseline justify-between px-3.5">
            <p className="text-[13px] font-extrabold">Restaurants near you</p>
            <p className="text-[11px] font-bold text-accent">See all</p>
          </div>
          <div className="flex flex-col gap-2 px-3.5">
            {SHOPS.map((s) => (
              <div key={s.name} className="flex items-center gap-2.5 rounded-xl border border-line bg-surface p-2">
                <span className="size-10 shrink-0 rounded-lg bg-surface-2" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-bold">{s.name}</span>
                  <span className="block truncate text-[10.5px] text-muted">{s.detail}</span>
                </span>
                <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-bold text-accent">New</span>
              </div>
            ))}
          </div>
          <div className="mt-auto px-3.5 pb-3.5">
            <p className="grid h-10 place-items-center rounded-full bg-accent text-[13px] font-bold text-[var(--on-accent)]">
              View basket
            </p>
          </div>
        </div>
        <FestivalCanvas motion={motion} intensity={intensity} palette={palette} theme={theme} />
      </div>
      <figcaption className="text-center text-[11.5px] text-muted">{theme === "light" ? "Light" : "Dark"}</figcaption>
    </figure>
  );
}
