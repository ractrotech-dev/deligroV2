# Festival themes and app motion: design

Asked for by the owner on 2026-12-23, five days before launch: "if we have any festival, rather
than changing the whole UI, just add theme related to that season", controlled from the Developer
panel, plus motion and polish in the four apps. The owner asked for it to be built without
stopping for approvals, so the choices below are the developer's calls.

## What it does

Developer → Festival themes. The developer picks a ready festival (or makes one), sets the first
and last day, and saves. It starts and ends by itself. While it runs, the customer website and
app show the festival's accent colour, a greeting on Home and a light animation. Layout, prices,
statuses and wording of everything else do not change.

## Rules

- Whole palette, greeting and motion come from the server, so a new festival needs no new APK.
- Only accent colours change. Green (success), red (error, non-veg), amber (warning), veg marks
  and maps never change. Text contrast: accentInk on accentSoft and on surface, onAccent on
  accent, onBanner on both banner ends are at least 4.5:1, checked by the server on save.
- Each entry chooses its apps: customer (website and app), partner, rider, manager. Default:
  customer only. Partner, rider and manager get colour and greeting strip, never falling
  animation: those are work screens.
- If two overlap, the one that started last wins. "Stop now" ends one at once.
- Any failure (no table, no network, bad data) means the normal look. Never a blocked screen.
- Phones set to reduce motion get no animation. English only. No religious figures: patterns only.

## Storage

Migration 0210: `festival_themes` (service_role only, RLS on, no policies) and audited functions,
following 0177. Until it is applied the panel says so and every app has the normal look.

## API

`GET /api/festival?app=customer|partner|rider|manager`, public, `Cache-Control: public, max-age=60`

```json
{ "festival": null }
{ "festival": {
    "id": "uuid", "key": "new-year", "name": "New Year",
    "startsAt": "ISO", "endsAt": "ISO",
    "greeting": { "title": "Happy New Year", "subtitle": "Good food to start 2027" },
    "motion": "none|sparkle|snow|petals|colours|confetti|rain|lanterns",
    "intensity": "calm|full",
    "motif": "none|star|snowflake|flower|drop|lamp|leaf|kite|moon",
    "light": { "accent": "#rrggbb", "accentSoft": "#rrggbb", "accentInk": "#rrggbb", "onAccent": "#rrggbb",
               "bannerFrom": "#rrggbb", "bannerTo": "#rrggbb", "onBanner": "#rrggbb" },
    "dark":  { "same seven keys": "#rrggbb" }
} }
```

An unknown motion or motif is treated as "none". `app` missing or unknown: 400.
In `next dev` only, `FESTIVAL_PREVIEW=<catalogue key>` serves that festival without the database.

## Approaches considered

1. **Server sends the palette (chosen).** Works for festivals nobody has thought of yet.
2. Themes built into each APK, server sends a name. Every new festival would need four releases.
3. Festival banners only. Already possible with banners, and does not feel like a theme.

## Motion in the apps

Shared package `apps/customer/third_party/deligro_motion`, no new pub dependencies. Entrances
(fade and 12 px rise, 220 ms, at most the first 8 items), press feedback (scale 0.97), animated
number and stepper changes, status changes cross-fade. Nothing loops except the festival layer.
Nothing delays a tap: content is tappable from the first frame. All of it is off when the phone
asks for reduced motion.
