"use client";

import { useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";

/** A refresh with no answer after this long is given up on, and the next tick asks again. */
const REFRESH_GIVE_UP_MS = 30_000;

/**
 * Keeps a server-rendered board live without a manual reload: re-runs the
 * server component (router.refresh) on an interval, so fresh DB data flows back
 * into props. Pauses while the tab is hidden and refreshes immediately when it
 * regains focus — near-realtime for the ops boards, no WebSocket wiring needed.
 *
 * `interval={0}` drops the timer and keeps only the catch-up: for a screen
 * with nothing in flight to poll for, where the cost of a poll buys nothing but
 * coming back to a stale page still reads as a bug.
 *
 * `whenHidden` opts out of the pause. Set it where nobody is looking at the tab
 * and that is exactly the problem: the kitchen display is a tablet that spends
 * its day on another tab or asleep, and pausing there meant new orders were not
 * merely un-announced but undiscovered until someone touched the device.
 *
 * One refresh at a time. A new `router.refresh()` replaces the one still loading,
 * so when the server took longer than `interval` to answer, every refresh was
 * thrown away by the next: the board never updated, and any button waiting on its
 * own refresh (a rider's "Confirm delivery") stayed locked for as long as the
 * connection was slow.
 */
export function AutoRefresh({
  interval = 4000,
  whenHidden = false,
}: {
  interval?: number;
  whenHidden?: boolean;
}) {
  const router = useRouter();
  // Pending until the refreshed board is on screen.
  const [refreshing, startRefresh] = useTransition();
  const refreshingRef = useRef(false);
  useEffect(() => {
    refreshingRef.current = refreshing;
  }, [refreshing]);

  useEffect(() => {
    // Returning to a tab fires `visibilitychange` and `focus` together, and a
    // slow server would otherwise stack a second refresh on the first.
    let last = 0;
    const tick = () => {
      if (!whenHidden && document.hidden) return;
      const now = Date.now();
      if (now - last < 1000) return;
      if (refreshingRef.current && now - last < REFRESH_GIVE_UP_MS) return;
      last = now;
      startRefresh(() => router.refresh());
    };

    const id = interval > 0 ? setInterval(tick, interval) : undefined;
    // Catch up the moment the operator returns to the tab.
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);

    return () => {
      if (id !== undefined) clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [router, interval, whenHidden]);

  return null;
}
