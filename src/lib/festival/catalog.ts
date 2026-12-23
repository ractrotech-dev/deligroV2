/**
 * Festival themes: the shapes shared by the server, the website and the
 * Developer panel, and the ready festivals the developer can pick from.
 *
 * Browser-safe and pure. The JSON the apps read is `PublicFestival`; its shape
 * is fixed by docs/superpowers/specs/2026-12-23-festival-themes-design.md, and
 * installed apps depend on it.
 *
 * Patterns only: no religious figures, no scripture, no emoji. English only.
 * Every palette here passes the contrast rules in rules.ts, in light and dark
 * (npm run test:festival).
 */

export const FESTIVAL_APPS = ["customer", "partner", "rider", "manager"] as const;
export type FestivalApp = (typeof FESTIVAL_APPS)[number];

export const FESTIVAL_MOTIONS = ["none", "sparkle", "snow", "petals", "colours", "confetti", "rain", "lanterns"] as const;
export type FestivalMotion = (typeof FESTIVAL_MOTIONS)[number];

export const FESTIVAL_MOTIFS = ["none", "star", "snowflake", "flower", "drop", "lamp", "leaf", "kite", "moon"] as const;
export type FestivalMotif = (typeof FESTIVAL_MOTIFS)[number];

export const FESTIVAL_INTENSITIES = ["calm", "full"] as const;
export type FestivalIntensity = (typeof FESTIVAL_INTENSITIES)[number];

export const PALETTE_KEYS = ["accent", "accentSoft", "accentInk", "onAccent", "bannerFrom", "bannerTo", "onBanner"] as const;
export type PaletteKey = (typeof PALETTE_KEYS)[number];
/** Seven `#rrggbb` colours. */
export type FestivalPalette = Record<PaletteKey, string>;

/** What an app is told while a festival runs. */
export interface PublicFestival {
  id: string;
  key: string;
  name: string;
  startsAt: string;
  endsAt: string;
  greeting: { title: string; subtitle: string };
  motion: FestivalMotion;
  intensity: FestivalIntensity;
  motif: FestivalMotif;
  light: FestivalPalette;
  dark: FestivalPalette;
}

export interface CatalogFestival {
  key: string;
  name: string;
  greeting: { title: string; subtitle: string };
  motion: FestivalMotion;
  intensity: FestivalIntensity;
  motif: FestivalMotif;
  /**
   * First and last day as MM-DD, for a festival on the same date every year.
   * `null` when it follows the moon or the weather: those are never guessed,
   * the developer checks the calendar.
   */
  days: { first: string; last: string } | null;
  light: FestivalPalette;
  dark: FestivalPalette;
}

/** Written in PALETTE_KEYS order, so one palette is one readable line. */
function palette(
  accent: string,
  accentSoft: string,
  accentInk: string,
  onAccent: string,
  bannerFrom: string,
  bannerTo: string,
  onBanner: string
): FestivalPalette {
  return { accent, accentSoft, accentInk, onAccent, bannerFrom, bannerTo, onBanner };
}

export const FESTIVALS: readonly CatalogFestival[] = [
  {
    key: "christmas",
    name: "Christmas",
    greeting: { title: "Merry Christmas", subtitle: "Cakes, treats and warm meals, delivered" },
    motion: "snow",
    intensity: "calm",
    motif: "snowflake",
    days: { first: "12-24", last: "12-26" },
    light: palette("#a3203f", "#fbe6ea", "#8c1833", "#ffffff", "#8c1833", "#1c4b3c", "#ffffff"),
    dark: palette("#f0829a", "#44161f", "#f9a3b5", "#2e060f", "#6e1329", "#143a2e", "#ffffff"),
  },
  {
    key: "new-year",
    name: "New Year",
    greeting: { title: "Happy New Year", subtitle: "Start the year with good food" },
    motion: "sparkle",
    intensity: "full",
    motif: "star",
    days: { first: "12-31", last: "01-02" },
    light: palette("#4a3fb5", "#eae8fb", "#3f35a0", "#ffffff", "#241e66", "#5b3fa8", "#ffffff"),
    dark: palette("#a79dff", "#28224f", "#bdb5ff", "#130d38", "#1f1a57", "#4a3390", "#ffffff"),
  },
  {
    key: "makar-sankranti",
    name: "Makar Sankranti",
    greeting: { title: "Happy Makar Sankranti", subtitle: "Kites up, sweets on the way" },
    motion: "confetti",
    intensity: "calm",
    motif: "kite",
    days: { first: "01-13", last: "01-15" },
    light: palette("#0b72a8", "#e0f1fa", "#085d8a", "#ffffff", "#0a6a9c", "#1b4f8f", "#ffffff"),
    dark: palette("#5cbbea", "#10324a", "#84cdf2", "#04202f", "#0b5880", "#1a4278", "#ffffff"),
  },
  {
    key: "republic-day",
    name: "Republic Day",
    greeting: { title: "Happy Republic Day", subtitle: "Celebrate with your favourite food" },
    motion: "confetti",
    intensity: "calm",
    motif: "flower",
    days: { first: "01-25", last: "01-26" },
    light: palette("#f0802a", "#fdecdc", "#97480a", "#2a1305", "#ffb066", "#a9d8ab", "#12203f"),
    dark: palette("#ff9a4d", "#4a2a12", "#ffb478", "#2a1305", "#f59a4a", "#86c08b", "#12203f"),
  },
  {
    key: "holi",
    name: "Holi",
    greeting: { title: "Happy Holi", subtitle: "Add some colour to your plate" },
    motion: "colours",
    intensity: "full",
    motif: "drop",
    days: null,
    light: palette("#c2267f", "#fce5f1", "#a31a68", "#ffffff", "#b01e72", "#6a35b0", "#ffffff"),
    dark: palette("#ff86c2", "#4a1734", "#ffa5d1", "#330720", "#931a60", "#582b94", "#ffffff"),
  },
  {
    key: "eid",
    name: "Eid",
    greeting: { title: "Eid Mubarak", subtitle: "Share a feast with family and friends" },
    motion: "sparkle",
    intensity: "calm",
    motif: "moon",
    days: null,
    light: palette("#0b6f73", "#dff3f3", "#085c5f", "#ffffff", "#0a5a62", "#123f5e", "#ffffff"),
    dark: palette("#54c6c9", "#0f3a3d", "#7fd8da", "#032325", "#0a4c53", "#10344e", "#ffffff"),
  },
  {
    key: "hareli",
    name: "Hareli",
    greeting: { title: "Happy Hareli", subtitle: "Fresh food for a green season" },
    motion: "petals",
    intensity: "calm",
    motif: "leaf",
    days: null,
    light: palette("#66740f", "#f0f3d8", "#56620b", "#ffffff", "#56640f", "#2f5a34", "#ffffff"),
    dark: palette("#bfce57", "#343a12", "#ced985", "#1b1f04", "#4a560d", "#274b2b", "#ffffff"),
  },
  {
    key: "independence-day",
    name: "Independence Day",
    greeting: { title: "Happy Independence Day", subtitle: "Celebrate with your favourite food" },
    motion: "confetti",
    intensity: "full",
    motif: "kite",
    days: { first: "08-14", last: "08-15" },
    light: palette("#ee7a1e", "#fdeadb", "#96450a", "#2a1305", "#ffb066", "#a9d8ab", "#12203f"),
    dark: palette("#ff954a", "#4a2911", "#ffb077", "#2a1305", "#f59a4a", "#86c08b", "#12203f"),
  },
  {
    key: "raksha-bandhan",
    name: "Raksha Bandhan",
    greeting: { title: "Happy Raksha Bandhan", subtitle: "Send something sweet to your family" },
    motion: "petals",
    intensity: "calm",
    motif: "flower",
    days: null,
    light: palette("#b8325c", "#fce7ed", "#9c264b", "#ffffff", "#a82a53", "#a34a12", "#ffffff"),
    dark: palette("#ff8fae", "#491a29", "#ffabc2", "#33091a", "#8a2244", "#843b0e", "#ffffff"),
  },
  {
    key: "janmashtami",
    name: "Janmashtami",
    greeting: { title: "Happy Janmashtami", subtitle: "Sweets and festive meals, delivered" },
    motion: "petals",
    intensity: "calm",
    motif: "flower",
    days: null,
    light: palette("#1f56b5", "#e4edfb", "#1a489a", "#ffffff", "#1c4a9e", "#0c6a76", "#ffffff"),
    dark: palette("#86b4ff", "#182f57", "#a4c6ff", "#071a3a", "#183f86", "#0a5560", "#ffffff"),
  },
  {
    key: "ganesh-chaturthi",
    name: "Ganesh Chaturthi",
    greeting: { title: "Happy Ganesh Chaturthi", subtitle: "Bring home something sweet today" },
    motion: "petals",
    intensity: "full",
    motif: "flower",
    days: null,
    light: palette("#dd7f00", "#fdf0d8", "#8a4b00", "#2b1700", "#ffc04d", "#f58f4a", "#3a1604"),
    dark: palette("#ffb13d", "#4a3010", "#ffc56e", "#2b1700", "#f0a92e", "#e07f3c", "#2e1103"),
  },
  {
    key: "navratri-dussehra",
    name: "Navratri and Dussehra",
    greeting: { title: "Happy Navratri", subtitle: "Festive food for nine bright nights" },
    motion: "confetti",
    intensity: "calm",
    motif: "lamp",
    days: null,
    light: palette("#9a2f8f", "#f8e6f6", "#84267a", "#ffffff", "#8a2880", "#b0322f", "#ffffff"),
    dark: palette("#eb90e1", "#421a3e", "#f1aeea", "#2c0828", "#712069", "#902927", "#ffffff"),
  },
  {
    key: "diwali",
    name: "Diwali",
    greeting: { title: "Happy Diwali", subtitle: "Light up the evening with a feast" },
    motion: "lanterns",
    intensity: "full",
    motif: "lamp",
    days: null,
    light: palette("#d98a00", "#fdf1d6", "#7e4a00", "#291600", "#3d1c5e", "#8a2f5c", "#fff3d6"),
    dark: palette("#ffc04a", "#46330f", "#ffd07a", "#291600", "#35184f", "#73274d", "#fff3d6"),
  },
  {
    key: "winter",
    name: "Winter",
    greeting: { title: "Warm food for cold days", subtitle: "Hot meals, straight to your door" },
    motion: "snow",
    intensity: "calm",
    motif: "snowflake",
    days: null,
    light: palette("#2f6690", "#e4eef6", "#27567a", "#ffffff", "#27567a", "#4a4f8c", "#ffffff"),
    dark: palette("#8cc0e8", "#1b3447", "#a7d0ef", "#071c2b", "#20475f", "#3c4073", "#ffffff"),
  },
  {
    key: "summer",
    name: "Summer",
    greeting: { title: "Beat the heat", subtitle: "Cool drinks and light meals, delivered" },
    motion: "sparkle",
    intensity: "calm",
    motif: "drop",
    days: null,
    light: palette("#d99100", "#fef3d3", "#7a5000", "#2b1d00", "#ffd257", "#7fd3d6", "#123238"),
    dark: palette("#ffc93d", "#45360d", "#ffd772", "#2b1d00", "#f0bc38", "#5fb9bd", "#0c2429"),
  },
  {
    key: "monsoon",
    name: "Monsoon",
    greeting: { title: "Rainy day cravings", subtitle: "Stay in, we will bring it to you" },
    motion: "rain",
    intensity: "calm",
    motif: "drop",
    days: null,
    light: palette("#1f6f8b", "#e0eff4", "#195c74", "#ffffff", "#1a5f78", "#35506e", "#ffffff"),
    dark: palette("#74c4de", "#153743", "#95d3e7", "#04212b", "#174e62", "#2b425b", "#ffffff"),
  },
];

/** The key an entry gets when the developer writes their own. */
export const CUSTOM_FESTIVAL_KEY = "custom";

/** What a custom entry starts from: Deligro's own orange, ready to be changed. */
export const CUSTOM_START: Pick<CatalogFestival, "light" | "dark"> = {
  light: palette("#f2660c", "#fdecdd", "#a4460b", "#2a1305", "#ffb066", "#f58a3c", "#2a1305"),
  dark: palette("#ff8534", "#4a2810", "#ffa060", "#2a1305", "#f59a4a", "#f07f30", "#2a1305"),
};

export function catalogFestival(key: string | null | undefined): CatalogFestival | null {
  return FESTIVALS.find((f) => f.key === key) ?? null;
}

/**
 * The next time a fixed-date festival comes round, as YYYY-MM-DD days, counting
 * one that is running today. Null when the date moves and must be looked up.
 */
export function suggestedDays(festival: CatalogFestival, today: string): { firstDay: string; lastDay: string } | null {
  if (!festival.days) return null;
  const { first, last } = festival.days;
  const crosses = last < first;
  // Starts a year back, so 1 January is still inside a New Year that began in December.
  for (let year = Number(today.slice(0, 4)) - 1; ; year++) {
    const lastDay = `${crosses ? year + 1 : year}-${last}`;
    if (lastDay >= today) return { firstDay: `${year}-${first}`, lastDay };
  }
}
