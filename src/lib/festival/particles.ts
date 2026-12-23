/**
 * The festival animation, as arithmetic on a 2D canvas: no DOM, no timers, so
 * the Home layer and the Developer preview draw the same thing.
 */
import type { FestivalIntensity, FestivalMotion } from "./catalog";

/** Most pieces ever on screen, so an entry-level phone keeps up. */
export const MAX_PARTICLES = 30;

export function particleCount(motion: FestivalMotion, intensity: FestivalIntensity): number {
  if (motion === "none") return 0;
  const full = motion === "lanterns" || motion === "colours" ? 16 : MAX_PARTICLES;
  return intensity === "full" ? full : Math.round(full * 0.55);
}

interface Particle {
  x: number;
  y: number;
  size: number;
  /** Pixels a second; negative rises. */
  speed: number;
  sway: number;
  phase: number;
  spin: number;
  colour: string;
}

export interface ParticleScene {
  /** Moves everything on by `dt` seconds and draws it. `fade` is 0 to 1. */
  draw: (ctx: CanvasRenderingContext2D, dt: number, fade: number) => void;
}

const between = (min: number, max: number) => min + Math.random() * (max - min);

const SHAPE: Record<Exclude<FestivalMotion, "none">, { size: [number, number]; speed: [number, number]; sway: number; alpha: number }> = {
  snow: { size: [1.6, 3.8], speed: [26, 58], sway: 14, alpha: 0.85 },
  petals: { size: [4, 7], speed: [34, 62], sway: 26, alpha: 0.75 },
  confetti: { size: [3.5, 6], speed: [55, 105], sway: 12, alpha: 0.85 },
  rain: { size: [9, 16], speed: [380, 560], sway: 0, alpha: 0.45 },
  lanterns: { size: [6, 11], speed: [-40, -20], sway: 10, alpha: 0.9 },
  sparkle: { size: [3, 7], speed: [0, 0], sway: 0, alpha: 0.9 },
  colours: { size: [16, 38], speed: [-10, 14], sway: 8, alpha: 0.2 },
};

export function createScene(
  motion: FestivalMotion,
  intensity: FestivalIntensity,
  colours: readonly string[],
  width: number,
  height: number
): ParticleScene {
  if (motion === "none" || !colours.length) return { draw: () => {} };
  const shape = SHAPE[motion];
  const pieces: Particle[] = Array.from({ length: particleCount(motion, intensity) }, (_, i) => ({
    x: Math.random() * width,
    // Falling pieces arrive from above and lanterns from below, a few at a time.
    y: shape.speed[0] > 0 ? between(-height * 0.8, height * 0.35) : shape.speed[1] < 0 ? between(height * 0.6, height * 1.7) : Math.random() * height,
    size: between(...shape.size),
    speed: between(...shape.speed),
    sway: shape.sway * between(0.5, 1),
    phase: Math.random() * Math.PI * 2,
    spin: between(1, 3) * (i % 2 ? 1 : -1),
    colour: colours[i % colours.length],
  }));
  let clock = 0;

  return {
    draw(ctx, dt, fade) {
      clock += dt;
      ctx.clearRect(0, 0, width, height);
      for (const p of pieces) {
        p.y += p.speed * dt;
        if (p.speed > 0 && p.y > height + 40) {
          p.y = -40;
          p.x = Math.random() * width;
        } else if (p.speed < 0 && p.y < -40) {
          p.y = height + 40;
          p.x = Math.random() * width;
        }
        const x = p.x + Math.sin(clock * 0.9 + p.phase) * p.sway;
        ctx.globalAlpha = fade * shape.alpha;
        ctx.fillStyle = p.colour;
        ctx.strokeStyle = p.colour;
        PAINT[motion](ctx, p, x, clock);
      }
      ctx.globalAlpha = 1;
    },
  };
}

type Paint = (ctx: CanvasRenderingContext2D, p: Particle, x: number, clock: number) => void;

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

const PAINT: Record<Exclude<FestivalMotion, "none">, Paint> = {
  snow: (ctx, p, x) => dot(ctx, x, p.y, p.size),
  petals: (ctx, p, x, clock) => {
    ctx.beginPath();
    ctx.ellipse(x, p.y, p.size, p.size * 0.5, p.phase + clock * p.spin * 0.5, 0, Math.PI * 2);
    ctx.fill();
  },
  confetti: (ctx, p, x, clock) => {
    ctx.save();
    ctx.translate(x, p.y);
    ctx.rotate(p.phase + clock * p.spin);
    // Turning over in the air: the short side opens and closes.
    ctx.scale(1, Math.cos(clock * 3 + p.phase));
    ctx.fillRect(-p.size, -p.size * 0.6, p.size * 2, p.size * 1.2);
    ctx.restore();
  },
  rain: (ctx, p, x) => {
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, p.y);
    ctx.lineTo(x - p.size * 0.18, p.y + p.size);
    ctx.stroke();
  },
  lanterns: (ctx, p, x) => {
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * 0.18;
    dot(ctx, x, p.y, p.size * 2.4);
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    // Wider at the top than at the bottom, like a paper sky lantern.
    ctx.moveTo(x - p.size, p.y - p.size);
    ctx.quadraticCurveTo(x, p.y - p.size * 1.6, x + p.size, p.y - p.size);
    ctx.lineTo(x + p.size * 0.65, p.y + p.size * 1.1);
    ctx.lineTo(x - p.size * 0.65, p.y + p.size * 1.1);
    ctx.closePath();
    ctx.fill();
  },
  sparkle: (ctx, p, x, clock) => {
    // Each one blinks on its own beat and is dark half the time.
    const shine = Math.max(0, Math.sin(clock * 1.7 * Math.abs(p.spin) * 0.6 + p.phase));
    if (shine === 0) return;
    ctx.globalAlpha *= shine;
    const r = p.size * (0.6 + shine * 0.6);
    ctx.beginPath();
    ctx.moveTo(x, p.y - r);
    ctx.quadraticCurveTo(x, p.y, x + r, p.y);
    ctx.quadraticCurveTo(x, p.y, x, p.y + r);
    ctx.quadraticCurveTo(x, p.y, x - r, p.y);
    ctx.quadraticCurveTo(x, p.y, x, p.y - r);
    ctx.fill();
  },
  colours: (ctx, p, x, clock) => {
    // A puff of powder: it swells and thins out.
    const life = (clock * 0.28 + p.phase / (Math.PI * 2)) % 1;
    ctx.globalAlpha *= Math.sin(life * Math.PI);
    dot(ctx, x, p.y, p.size * (0.5 + life));
  },
};
