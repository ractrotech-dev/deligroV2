/**
 * A festival's colours, turned into what the website draws with. Pure.
 */
import type { FestivalMotion, FestivalPalette, PublicFestival } from "./catalog";
import type { ThemeName } from "./rules";

/**
 * The custom properties a festival replaces: the accent family from globals.css
 * and three of its own for the greeting. Success, error, warning, veg and deal
 * colours are not here, so they cannot change.
 */
export function paletteVars(p: FestivalPalette): Record<`--${string}`, string> {
  return {
    "--accent": p.accent,
    "--accent-soft": p.accentSoft,
    "--accent-ink": p.accentInk,
    "--on-accent": p.onAccent,
    "--glow-accent": `0 8px 22px -10px ${p.accent}80`,
    "--fest-from": p.bannerFrom,
    "--fest-to": p.bannerTo,
    "--fest-ink": p.onBanner,
  };
}

/**
 * The stylesheet that puts a festival on the customer shell and nowhere else.
 * It is sent inside the page, and dark follows the `data-theme` the root layout
 * sets before first paint, so there is no flash in either theme. The colours
 * are `#rrggbb` by the time they get here (toPublicFestival), so nothing typed
 * in the panel can break out of the rule.
 */
export function festivalCss(festival: Pick<PublicFestival, "light" | "dark">): string {
  const block = (p: FestivalPalette) =>
    Object.entries(paletteVars(p))
      .map(([name, value]) => `${name}:${value}`)
      .join(";");
  return `.app-shell.customer-app{${block(festival.light)}}[data-theme="dark"] .app-shell.customer-app{${block(festival.dark)}}`;
}

/**
 * The customer app's own ground colours, for the preview in the Developer panel,
 * where the console's palette is on. Equal to globals.css (npm run test:festival).
 */
export const APP_GROUND: Record<ThemeName, Record<`--${string}`, string>> = {
  light: { "--bg": "#f4f3f0", "--surface": "#fcfcfb", "--surface-2": "#edece8", "--ink": "#0e1417", "--muted": "#52585e", "--line": "#dedcd6", "--green": "#0f7a48" },
  dark: { "--bg": "#0f1215", "--surface": "#171b1f", "--surface-2": "#21262b", "--ink": "#f2f5f4", "--muted": "#97a0a6", "--line": "#2a3036", "--green": "#2ed47f" },
};

/** The colours the moving pieces are drawn in. Snow and rain stay cool whatever the festival. */
export function particleColours(motion: FestivalMotion, p: FestivalPalette, theme: ThemeName): string[] {
  const light = theme === "light";
  switch (motion) {
    case "snow":
      return light ? ["#8fa9c4", "#a9bfd6"] : ["#ffffff", "#d6e4f2"];
    case "rain":
      return light ? ["#5b87ab", "#7ea3c2"] : ["#9cc3e4", "#c3dcf0"];
    case "sparkle":
      return light ? ["#c98a12", "#e0aa3a", p.accent] : ["#ffd978", "#ffeab5", p.accent];
    case "lanterns":
      return ["#f2a33a", "#f5bd5c", "#e9853a"];
    case "colours":
      return ["#e2388f", "#f2b01e", "#2f8fd8", "#8a4fd0", p.accent];
    default:
      return [p.accent, p.bannerFrom, p.bannerTo, light ? "#d99a1c" : "#ffd56b"];
  }
}
