"use client";

import { useEffect, useState } from "react";

/** The longest delay setTimeout takes; anything over it would fire at once. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** True once the festival's last second has passed. */
export function useFestivalOver(endsAt: string): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const left = Date.parse(endsAt) + 1000 - Date.now();
    if (left > MAX_TIMEOUT_MS) return;
    const timer = setTimeout(() => setOver(true), Math.max(0, left));
    return () => clearTimeout(timer);
  }, [endsAt]);
  return over;
}
