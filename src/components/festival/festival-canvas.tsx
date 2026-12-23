"use client";

import { useEffect, useRef } from "react";
import type { FestivalIntensity, FestivalMotion, FestivalPalette } from "@/lib/festival/catalog";
import { particleColours } from "@/lib/festival/look";
import { createScene } from "@/lib/festival/particles";
import type { ThemeName } from "@/lib/festival/rules";
import { cn } from "@/lib/utils/cn";

const FADE_IN_S = 0.5;
const FADE_OUT_S = 1.4;

/**
 * The festival animation, filling its positioned parent. Decoration only: it
 * never takes a tap, screen readers skip it, it stands still in a hidden tab,
 * and it does not run at all for someone who asked for less motion.
 *
 * `seconds` plays it once and calls `onDone`; without it, it loops (the
 * Developer preview).
 */
export function FestivalCanvas({
  motion,
  intensity,
  palette,
  theme,
  seconds,
  onDone,
  className,
}: Readonly<{
  motion: FestivalMotion;
  intensity: FestivalIntensity;
  palette: FestivalPalette;
  theme: ThemeName;
  seconds?: number;
  onDone?: () => void;
  className?: string;
}>) {
  const ref = useRef<HTMLCanvasElement>(null);
  const colours = particleColours(motion, palette, theme).join(",");

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || motion === "none") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.scale(scale, scale);

    const scene = createScene(motion, intensity, colours.split(","), width, height);
    let frame = 0;
    let last = 0;
    let elapsed = 0;

    const step = (now: number) => {
      // A long gap (a busy phone, a tab coming back) is one normal step, not a jump.
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
      last = now;
      elapsed += dt;
      if (seconds !== undefined && elapsed >= seconds) {
        ctx.clearRect(0, 0, width, height);
        onDone?.();
        return;
      }
      const fadeOut = seconds === undefined ? 1 : Math.min(1, (seconds - elapsed) / FADE_OUT_S);
      scene.draw(ctx, dt, Math.min(1, elapsed / FADE_IN_S, fadeOut));
      frame = requestAnimationFrame(step);
    };
    const onVisibility = () => {
      cancelAnimationFrame(frame);
      last = 0;
      if (!document.hidden) frame = requestAnimationFrame(step);
    };

    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [motion, intensity, colours, seconds, onDone]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={cn("pointer-events-none absolute inset-0 size-full motion-reduce:hidden", className)}
    />
  );
}
