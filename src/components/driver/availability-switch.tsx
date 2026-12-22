"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/confirm-dialog";
import { setAvailabilityAction } from "@/app/driver/actions";
import { BREAK_MINUTES, riderPhase, type RiderAvailability } from "@/lib/rider/availability";
import { breakLabel } from "@/lib/rider/break-label";
import { cn } from "@/lib/utils/cn";

/** Same refresh cadence as the board, but only to notice a fix going stale or a break ending. */
const CLOCK_TICK_MS = 15_000;

type AvailabilityAnswer = Awaited<ReturnType<typeof setAvailabilityAction>>;
type AvailabilityError = Extract<AvailabilityAnswer, { ok: false }>["error"];

/** The sentence a rider reads when the server said no. */
function errorMessage(code: AvailabilityError, delivering: boolean): string {
  switch (code) {
    case "active_delivery":
      return delivering
        ? "Finish or hand back your current order first."
        : "An order is held for you. Accept or decline it first.";
    case "unavailable":
      return "Online status isn't available yet — Deligro is updating.";
    case "rate_limited":
      return "Too many changes — wait a minute and try again.";
    case "not_online":
      return "You're not online. Go online first.";
    case "invalid_minutes":
      return "Pick one of the break lengths listed.";
    default:
      return "Couldn't update your status. Try again.";
  }
}

const OFFLINE_NOTE = "Couldn't reach Deligro — check your internet and try again.";

/** Break lengths offered; `null` is "until I resume". The numbers are the server's (BREAK_MINUTES). */
const BREAK_CHOICES: readonly { minutes: number | null; label: string }[] = [
  ...BREAK_MINUTES.map((minutes) => ({
    minutes,
    label: minutes === 60 ? "1 hour" : `${minutes} minutes`,
  })),
  { minutes: null, label: "Until I resume" },
];

type LocationState = "off" | "starting" | "reporting" | "declined" | "denied" | "unavailable";

const PHASE_LOOK = {
  offline: { title: "Offline", dot: "bg-muted" },
  online: { title: "Online", dot: "bg-green" },
  break: { title: "On a break", dot: "bg-accent" },
  // In a shift but dispatch is skipping them: no recent position. Said in the
  // colour that means "look at this", because the rider thinks they are online.
  stale: { title: "Online", dot: "bg-deal" },
} as const;

function subtitle(
  phase: keyof typeof PHASE_LOOK,
  availability: RiderAvailability,
  location: LocationState,
  delivering: boolean
): string {
  switch (phase) {
    case "offline":
      return "You won't get job offers";
    case "break":
      return breakLabel(availability.breakUntil) ?? "You won't get job offers";
    case "stale":
      if (location === "denied" || location === "declined") return "Allow location to get job offers";
      if (location === "unavailable") return "This browser can't share your location";
      return "Waiting for your location…";
    default:
      return delivering ? "Delivering now" : "You're getting job offers";
  }
}

/**
 * The rider's Online / Offline / On a break switch, for the web portal: one slim
 * row. Riders are active by default, so opening the board switches it on
 * (`startOnline`, the server's word) and this is rarely touched.
 *
 * The server decides — every tap goes through `setAvailabilityAction`, which
 * runs the same rules as `/api/rider/status` — and this component only shows
 * what came back. The state it draws is the `availability` prop (the page
 * re-renders every few seconds and after every action), never a local guess, so
 * a status changed from the rider's phone shows here too.
 *
 * Lives in the phone frame, so: tokens only, no viewport breakpoints.
 */
export function AvailabilitySwitch({
  availability,
  startOnline,
  location,
  onAllowLocation,
  delivering,
}: Readonly<{
  availability: RiderAvailability;
  /** Offline, and not because they switched off today: opening the board puts them online. */
  startOnline: boolean;
  /** What the board's location watch is doing, to explain a rider with no position. */
  location: LocationState;
  /** Explain and ask for the location again. */
  onAllowLocation: () => void;
  /** A delivery is in flight (the server will refuse a break or go-offline). */
  delivering: boolean;
}>) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [busyAction, setBusyAction] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  const phase = riderPhase(availability, new Date(now));
  const look = PHASE_LOOK[phase];

  function run(action: "online" | "offline" | "break" | "resume", minutes?: number | null) {
    setMessage(null);
    // Closed straight away: the spinner is on the button the menu opened from.
    setMenuOpen(false);
    setBusyAction(action);
    startTransition(async () => {
      try {
        const result = await setAvailabilityAction(action, minutes);
        if (!result.ok) setMessage(errorMessage(result.error, delivering));
      } catch {
        // No signal, or the server threw. Uncaught, this would replace the whole
        // board with the route's error page.
        setMessage(OFFLINE_NOTE);
      } finally {
        setBusyAction(null);
      }
    });
  }

  // Once per visit, however often the board re-renders: a rider who switches off
  // on this screen stays off.
  const started = useRef(false);
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (started.current) return;
      started.current = true;
      if (startOnline) run("online");
    }, 0);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the visit's first render only
  }, []);

  const busy = (action: string) => pending && busyAction === action;

  const online = phase !== "offline";
  return (
    <section aria-label="Availability" className="card px-3.5 py-1.5">
      <div className="flex items-center gap-2.5">
        <span className={cn("size-2.5 shrink-0 rounded-full", look.dot)} />
        <div className="min-w-0 flex-1" aria-live="polite">
          <p className="text-sm font-extrabold leading-tight">{look.title}</p>
          <p className="text-xs text-muted">
            {subtitle(phase, availability, location, delivering)}
          </p>
        </div>
        {phase === "break" ? (
          <Button size="sm" className="min-h-11" disabled={pending} onClick={() => run("resume")}>
            {busy("resume") ? <Loader2 className="size-4 animate-spin" /> : "Resume"}
          </Button>
        ) : online ? (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            aria-label="Take a break"
            disabled={pending}
            onClick={() => setMenuOpen(true)}
          >
            {busy("break") ? <Loader2 className="size-4 animate-spin" /> : "Break"}
          </Button>
        ) : null}
        <button
          type="button"
          role="switch"
          aria-checked={online}
          aria-label={online ? "Go offline" : "Go online"}
          disabled={pending}
          onClick={() => run(online ? "offline" : "online")}
          className="grid h-11 w-12 shrink-0 place-items-center disabled:opacity-60"
        >
          <span
            className={cn(
              "flex h-6 w-11 items-center rounded-full p-0.5 transition-colors",
              online ? "justify-end bg-green" : "justify-start bg-muted/50"
            )}
          >
            <span className="size-5 rounded-full bg-white shadow" />
          </span>
        </button>
      </div>

      {online && (location === "declined" || location === "denied") ? (
        <Button variant="outline" size="sm" className="mt-1.5 min-h-11 w-full" onClick={onAllowLocation}>
          Share my location while I&apos;m online
        </Button>
      ) : null}

      {message ? (
        <p
          role="alert"
          className="mt-3 rounded-xl bg-deal-soft px-3 py-2 text-sm font-semibold text-deal"
        >
          {message}
        </p>
      ) : null}

      <Modal open={menuOpen} onClose={() => setMenuOpen(false)} title="Take a break">
        <div className="space-y-2">
          <p className="text-sm text-muted">
            You stay on shift but won&apos;t be offered new orders until the break ends.
          </p>
          {BREAK_CHOICES.map((choice) => (
            <Button
              key={choice.label}
              variant="outline"
              size="lg"
              className="w-full"
              disabled={pending}
              onClick={() => run("break", choice.minutes)}
            >
              {choice.label}
            </Button>
          ))}
        </div>
      </Modal>
    </section>
  );
}
