import { X } from "lucide-react";
import type { FestivalMotif } from "@/lib/festival/catalog";
import { FestivalMotifMark } from "./festival-motif";

/**
 * The greeting strip, drawn from the `--fest-*` colours around it (see
 * lib/festival/look.ts). Home shows it, and the Developer preview shows the same
 * one.
 */
export function FestivalGreeting({
  title,
  subtitle,
  motif,
  onDismiss,
}: Readonly<{
  title: string;
  subtitle: string;
  motif: FestivalMotif;
  onDismiss?: () => void;
}>) {
  return (
    <div className="relative flex min-h-[60px] items-center gap-3 overflow-hidden rounded-2xl bg-[linear-gradient(100deg,var(--fest-from),var(--fest-to))] py-2.5 pl-3.5 pr-2 text-[color:var(--fest-ink)]">
      <FestivalMotifMark motif={motif} className="pointer-events-none absolute -bottom-5 right-9 size-20 rotate-12 opacity-[0.12]" />
      {motif === "none" ? null : (
        <span className="relative grid size-9 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--fest-ink)_16%,transparent)]">
          <FestivalMotifMark motif={motif} className="size-[18px]" />
        </span>
      )}
      <div className="relative min-w-0 flex-1">
        <p className="text-[15px] font-extrabold leading-tight tracking-tight">{title}</p>
        {subtitle ? <p className="mt-0.5 text-[12.5px] font-medium leading-snug">{subtitle}</p> : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Hide this greeting for today"
          className="press relative grid size-11 shrink-0 place-items-center rounded-full"
        >
          <X className="size-4" />
        </button>
      ) : null}
    </div>
  );
}
