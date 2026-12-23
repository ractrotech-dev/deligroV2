"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { PortalToShell } from "@/components/shared/portal-to-shell";
import type { PublicFestival } from "@/lib/festival/catalog";
import { istDay, type ThemeName } from "@/lib/festival/rules";
import { FestivalCanvas } from "./festival-canvas";
import { FestivalGreeting } from "./festival-greeting";
import { useFestivalOver } from "./use-festival-over";

/** One arrival at Home. */
const PLAY_SECONDS = 8;
/** The cold-start splash is up for about this long; playing under it would be wasted. */
const SPLASH_MS = 1500;
const SETTLE_MS = 200;

const HIDDEN_KEY = "deligro-festival-hidden";
const listeners = new Set<() => void>();
/** Holds for this visit even where storage is blocked. */
let hiddenNow: string | null = null;

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

function readHidden(): string | null {
  if (hiddenNow) return hiddenNow;
  try {
    return localStorage.getItem(HIDDEN_KEY);
  } catch {
    return null;
  }
}

function hide(token: string) {
  hiddenNow = token;
  try {
    localStorage.setItem(HIDDEN_KEY, token);
  } catch {}
  listeners.forEach((l) => l());
}

function hiddenToken(festival: PublicFestival): string {
  return `${festival.id}:${istDay(new Date())}`;
}

/** The greeting at the top of the feed. Hiding it lasts for the day (India time). */
export function HomeGreeting({ festival }: Readonly<{ festival: PublicFestival }>) {
  const over = useFestivalOver(festival.endsAt);
  const hidden = useSyncExternalStore(subscribe, readHidden, () => null);
  if (over || (hidden !== null && hidden === hiddenToken(festival))) return null;
  return (
    <div className="px-4">
      <FestivalGreeting
        title={festival.greeting.title}
        subtitle={festival.greeting.subtitle}
        motif={festival.motif}
        onDismiss={() => hide(hiddenToken(festival))}
      />
    </div>
  );
}

/** The animation over Home, once each time the customer arrives there. */
export function HomeArrivalAnimation({ festival }: Readonly<{ festival: PublicFestival }>) {
  const [theme, setTheme] = useState<ThemeName | null>(null);
  const [done, setDone] = useState(false);
  const finish = useCallback(() => setDone(true), []);

  useEffect(() => {
    const start = setTimeout(
      () => setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light"),
      document.querySelector(".splash") ? SPLASH_MS : SETTLE_MS
    );
    return () => clearTimeout(start);
  }, []);

  if (!theme || done || festival.motion === "none") return null;
  return (
    <PortalToShell>
      {/* Over the feed, under the header, the tab bar and every sheet. */}
      <div className="pointer-events-none absolute inset-0 z-[15]" aria-hidden="true">
        <FestivalCanvas
          motion={festival.motion}
          intensity={festival.intensity}
          palette={festival[theme]}
          theme={theme}
          seconds={PLAY_SECONDS}
          onDone={finish}
        />
      </div>
    </PortalToShell>
  );
}
