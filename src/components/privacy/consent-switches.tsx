"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils/cn";

export interface ConsentChoice {
  purpose: string;
  title: string;
  summary: string;
  detail: string;
  whenOff: string;
  version: number;
  granted: boolean;
}

/** Optional uses of information. Off until switched on; the switch moves only when the server has saved it. */
export function ConsentSwitches({ initial }: Readonly<{ initial: ConsentChoice[] }>) {
  const router = useRouter();
  const [choices, setChoices] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function flip(c: ConsentChoice) {
    setBusy(c.purpose);
    setError(null);
    try {
      const res = await fetch("/api/privacy/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purpose: c.purpose, granted: !c.granted, version: c.version, platform: "web", source: "settings" }),
      });
      if (res.ok) {
        setChoices((all) => all.map((x) => (x.purpose === c.purpose ? { ...x, granted: !c.granted } : x)));
        router.refresh(); // or coming back to this page would show the old switch
      } else if (res.status === 409) setError("This text has changed. Reload the page to read it again.");
      else if (res.status === 503) setError("These choices aren't available yet. They stay off.");
      else setError("Couldn't save that. Try again.");
    } catch {
      setError("Couldn't reach Deligro. Check your internet and try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <div className="card divide-y divide-line">
        {choices.map((c) => (
          <div key={c.purpose} className="flex items-start gap-3 p-4">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold">{c.title}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-muted">
                {c.summary} {c.detail}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted">When off: {c.whenOff}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={c.granted}
              aria-label={c.title}
              disabled={busy !== null}
              onClick={() => void flip(c)}
              className="grid h-11 w-12 shrink-0 place-items-center disabled:opacity-60"
            >
              <span className={cn("flex h-6 w-11 items-center rounded-full p-0.5 transition-colors", c.granted ? "justify-end bg-green" : "justify-start bg-muted/50")}>
                <span className="size-5 rounded-full bg-white shadow" />
              </span>
            </button>
          </div>
        ))}
      </div>
      {error ? (
        <p role="alert" className="mt-2 px-1 text-[13px] font-semibold text-deal">
          {error}
        </p>
      ) : null}
    </div>
  );
}
