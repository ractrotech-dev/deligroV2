"use client";

import type { PublicFestival } from "@/lib/festival/catalog";
import { festivalCss } from "@/lib/festival/look";
import { useFestivalOver } from "./use-festival-over";

/**
 * Puts the festival's colours on the customer shell. Rendered by the customer
 * layout ahead of the shell, so the first paint already has them; a page left
 * open past the last day goes back to the normal look by itself.
 */
export function FestivalLook({ festival }: Readonly<{ festival: PublicFestival }>) {
  const over = useFestivalOver(festival.endsAt);
  if (over) return null;
  return <style dangerouslySetInnerHTML={{ __html: festivalCss(festival) }} />;
}
