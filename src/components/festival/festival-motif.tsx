import { Droplet, Flower2, Leaf, Moon, Snowflake, Star } from "lucide-react";
import type { FestivalMotif } from "@/lib/festival/catalog";

interface MarkProps {
  "aria-hidden"?: "true";
  className?: string;
}

/** An oil lamp: a bowl and a flame. In lucide's own line style, which has none. */
function Lamp({ className }: Readonly<MarkProps>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 3c2 2.4 2.7 3.8 2.7 5.1a2.7 2.7 0 0 1-5.4 0C9.3 6.8 10 5.4 12 3Z" />
      <path d="M3 14h18c-.8 3.8-4.3 6-9 6s-8.2-2.2-9-6Z" />
    </svg>
  );
}

function Kite({ className }: Readonly<MarkProps>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M14 2.5 20.5 9 13 15.5 7.5 8.5Z" />
      <path d="M14 2.5 13 15.5M7.5 8.5 20.5 9" />
      <path d="M13 15.5c-1.5 1-1 3-3 3.5s-2.5 2-5.5 2.5" />
    </svg>
  );
}

const MARKS: Record<Exclude<FestivalMotif, "none">, React.ComponentType<MarkProps>> = {
  star: Star,
  snowflake: Snowflake,
  flower: Flower2,
  drop: Droplet,
  lamp: Lamp,
  leaf: Leaf,
  kite: Kite,
  moon: Moon,
};

/** The festival's small pattern mark. Decorative: the greeting says the words. */
export function FestivalMotifMark({ motif, className }: Readonly<{ motif: FestivalMotif; className?: string }>) {
  if (motif === "none") return null;
  const Mark = MARKS[motif];
  return <Mark className={className} aria-hidden="true" />;
}
