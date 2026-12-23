"use client";

import { useState, useTransition } from "react";
import { SectionCol, SectionRow, StatusText } from "@/components/admin/console";
import { FestivalPhone } from "@/components/developer/festival-phone";
import { Field, fieldCls } from "@/components/ui/field";
import {
  CUSTOM_FESTIVAL_KEY,
  CUSTOM_START,
  FESTIVALS,
  FESTIVAL_APPS,
  FESTIVAL_INTENSITIES,
  FESTIVAL_MOTIFS,
  FESTIVAL_MOTIONS,
  PALETTE_KEYS,
  catalogFestival,
  suggestedDays,
  type FestivalApp,
  type FestivalPalette,
  type PaletteKey,
} from "@/lib/festival/catalog";
import {
  MAX_DAYS,
  MIN_CONTRAST,
  NAME_MAX,
  SUBTITLE_MAX,
  TITLE_MAX,
  contrastPairs,
  formatRatio,
  istDay,
  parsePalette,
  validateFestival,
  type FestivalInput,
  type FestivalRow,
  type ThemeName,
} from "@/lib/festival/rules";

export const APP_LABEL: Record<FestivalApp, string> = {
  customer: "Customer app and website",
  partner: "Partner app",
  rider: "Rider app",
  manager: "Manager app",
};

const COLOUR_LABEL: Record<PaletteKey, string> = {
  accent: "Accent (buttons)",
  accentSoft: "Soft accent (tags)",
  accentInk: "Accent text",
  onAccent: "Text on buttons",
  bannerFrom: "Greeting, start",
  bannerTo: "Greeting, end",
  onBanner: "Greeting text",
};

const THEMES: readonly ThemeName[] = ["light", "dark"];

function capitalise(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** The form filled in from a ready festival, or the blank custom one. */
function fromCatalog(key: string, today: string, apps: FestivalApp[]): FestivalInput {
  const ready = catalogFestival(key);
  const days = ready ? suggestedDays(ready, today) : null;
  return {
    key: ready ? key : CUSTOM_FESTIVAL_KEY,
    name: ready?.name ?? "",
    title: ready?.greeting.title ?? "",
    subtitle: ready?.greeting.subtitle ?? "",
    firstDay: days?.firstDay ?? "",
    lastDay: days?.lastDay ?? "",
    apps,
    motion: ready?.motion ?? "none",
    motif: ready?.motif ?? "none",
    intensity: ready?.intensity ?? "calm",
    light: ready?.light ?? CUSTOM_START.light,
    dark: ready?.dark ?? CUSTOM_START.dark,
  };
}

/** The next fixed-date festival, which is usually what the page was opened for. */
export function newFestival(today: string): FestivalInput {
  const next = FESTIVALS.flatMap((f) => {
    const days = suggestedDays(f, today);
    return days ? [{ key: f.key, lastDay: days.lastDay }] : [];
  }).sort((a, b) => (a.lastDay < b.lastDay ? -1 : 1))[0];
  return fromCatalog(next?.key ?? CUSTOM_FESTIVAL_KEY, today, ["customer"]);
}

export function fromRow(row: FestivalRow): FestivalInput {
  const base = fromCatalog(row.key, istDay(new Date(row.starts_at)), []);
  return {
    ...base,
    name: row.name,
    title: row.title,
    subtitle: row.subtitle,
    firstDay: istDay(new Date(row.starts_at)),
    lastDay: istDay(new Date(row.ends_at)),
    apps: FESTIVAL_APPS.filter((a) => row.apps.includes(a)),
    motion: FESTIVAL_MOTIONS.find((m) => m === row.motion) ?? "none",
    motif: FESTIVAL_MOTIFS.find((m) => m === row.motif) ?? "none",
    intensity: FESTIVAL_INTENSITIES.find((i) => i === row.intensity) ?? "calm",
    light: parsePalette(row.light) ?? base.light,
    dark: parsePalette(row.dark) ?? base.dark,
  };
}

export function FestivalForm({
  initial,
  today,
  canSave,
  submitLabel,
  onSave,
  onCancel,
}: Readonly<{
  initial: FestivalInput;
  today: string;
  canSave: boolean;
  submitLabel: string;
  /** Answers what went wrong, empty when it was saved. */
  onSave: (input: FestivalInput) => Promise<string[]>;
  onCancel?: () => void;
}>) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<string[]>([]);
  // The last colours that could be drawn, so half-typed hex does not blank the preview.
  const [drawn, setDrawn] = useState<Record<ThemeName, FestivalPalette>>({ light: initial.light, dark: initial.dark });
  const [saving, startSaving] = useTransition();

  const set = <K extends keyof FestivalInput>(key: K, value: FestivalInput[K]) => setForm((f) => ({ ...f, [key]: value }));

  function choose(key: string) {
    const next = fromCatalog(key, today, form.apps);
    setForm(next);
    setDrawn({ light: next.light, dark: next.dark });
    setErrors([]);
  }

  function setColour(theme: ThemeName, key: PaletteKey, value: string) {
    const next = { ...form[theme], [key]: value };
    set(theme, next);
    const valid = parsePalette(next);
    if (valid) setDrawn((d) => ({ ...d, [theme]: valid }));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const checked = validateFestival(form, new Date());
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    startSaving(async () => {
      setErrors(await onSave(checked.value));
    });
  }

  const ready = catalogFestival(form.key);
  const dateHint = ready && !ready.days ? "The date changes every year. Check the calendar." : undefined;

  return (
    <SectionRow>
      <SectionCol grow={3} basis={520}>
        <form onSubmit={submit} className="c-form flex max-w-[820px] flex-col gap-4" noValidate>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Festival" hint="Fills in everything below. You can change any of it.">
              <select className={fieldCls} value={form.key} onChange={(e) => choose(e.target.value)}>
                {FESTIVALS.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.name}
                  </option>
                ))}
                <option value={CUSTOM_FESTIVAL_KEY}>Custom</option>
              </select>
            </Field>
            <Field label="Name" hint="Only seen here.">
              <input className={fieldCls} value={form.name} maxLength={NAME_MAX} onChange={(e) => set("name", e.target.value)} />
            </Field>
            <Field label="Greeting title" hint={`${form.title.length} of ${TITLE_MAX}`}>
              <input className={fieldCls} value={form.title} maxLength={TITLE_MAX} onChange={(e) => set("title", e.target.value)} />
            </Field>
            <Field label="Greeting subtitle" hint={`${form.subtitle.length} of ${SUBTITLE_MAX}`}>
              <input className={fieldCls} value={form.subtitle} maxLength={SUBTITLE_MAX} onChange={(e) => set("subtitle", e.target.value)} />
            </Field>
            <Field label="First day" hint={dateHint ?? "Starts at 12:00 am, India time."}>
              <input type="date" className={fieldCls} value={form.firstDay} onChange={(e) => set("firstDay", e.target.value)} />
            </Field>
            <Field label="Last day" hint={`Ends at 11:59 pm, India time. ${MAX_DAYS} days at most.`}>
              <input type="date" className={fieldCls} value={form.lastDay} min={form.firstDay || undefined} onChange={(e) => set("lastDay", e.target.value)} />
            </Field>
          </div>

          <fieldset>
            <legend className="ui-label text-ink">Where it shows</legend>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {FESTIVAL_APPS.map((app) => (
                <label key={app} className="c-option justify-start!">
                  <input
                    type="checkbox"
                    checked={form.apps.includes(app)}
                    onChange={(e) => set("apps", FESTIVAL_APPS.filter((a) => (a === app ? e.target.checked : form.apps.includes(a))))}
                  />
                  {APP_LABEL[app]}
                </label>
              ))}
            </div>
            <p className="ui-hint mt-1.5 text-muted">The partner, rider and manager apps show the colours and greeting, never the animation.</p>
          </fieldset>

          <div className="grid grid-cols-3 gap-3">
            <Field label="Animation">
              <select className={fieldCls} value={form.motion} onChange={(e) => set("motion", e.target.value as FestivalInput["motion"])}>
                {FESTIVAL_MOTIONS.map((m) => (
                  <option key={m} value={m}>
                    {capitalise(m)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Amount">
              <select className={fieldCls} value={form.intensity} onChange={(e) => set("intensity", e.target.value as FestivalInput["intensity"])}>
                {FESTIVAL_INTENSITIES.map((i) => (
                  <option key={i} value={i}>
                    {capitalise(i)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Pattern">
              <select className={fieldCls} value={form.motif} onChange={(e) => set("motif", e.target.value as FestivalInput["motif"])}>
                {FESTIVAL_MOTIFS.map((m) => (
                  <option key={m} value={m}>
                    {capitalise(m)}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-x-6 gap-y-3">
            {THEMES.map((theme) => (
              <Colours key={theme} theme={theme} palette={form[theme]} onChange={(key, value) => setColour(theme, key, value)} />
            ))}
          </div>

          {errors.length ? (
            <div role="alert" className="rounded-[var(--c-r)] border border-deal/30 bg-deal-soft px-3 py-2 text-[12.5px] text-deal">
              <p className="font-semibold">Not saved.</p>
              <ul className="mt-1 list-disc pl-4">
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="flex items-center gap-2">
            <button type="submit" className="c-btn c-btn-dark disabled:opacity-50" disabled={!canSave || saving}>
              {saving ? "Saving…" : submitLabel}
            </button>
            {onCancel ? (
              <button type="button" className="c-btn c-btn-outline" onClick={onCancel} disabled={saving}>
                Cancel
              </button>
            ) : null}
          </div>
        </form>
      </SectionCol>
      <SectionCol grow={1} basis={280}>
        <div className="flex flex-wrap gap-4">
          {THEMES.map((theme) => (
            <FestivalPhone
              key={theme}
              theme={theme}
              palette={drawn[theme]}
              title={form.title}
              subtitle={form.subtitle}
              motif={form.motif}
              motion={form.motion}
              intensity={form.intensity}
            />
          ))}
        </div>
      </SectionCol>
    </SectionRow>
  );
}

function Colours({
  theme,
  palette,
  onChange,
}: Readonly<{
  theme: ThemeName;
  palette: FestivalPalette;
  onChange: (key: PaletteKey, value: string) => void;
}>) {
  const valid = parsePalette(palette);
  const poor = valid ? contrastPairs(valid, theme).filter((p) => !p.ok) : [];
  return (
    <fieldset className="min-w-0">
      <legend className="ui-label text-ink">{theme === "light" ? "Colours, light" : "Colours, dark"}</legend>
      <div className="mt-1.5 flex flex-col gap-1.5">
        {PALETTE_KEYS.map((key) => {
          const label = `${COLOUR_LABEL[key]}, ${theme}`;
          return (
            <div key={key} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-[12.5px]">{COLOUR_LABEL[key]}</span>
              <input
                type="color"
                aria-label={`${label}: picker`}
                className="h-[26px] w-9 shrink-0 cursor-pointer rounded-md border border-line bg-surface p-0.5"
                value={/^#[0-9a-f]{6}$/i.test(palette[key]) ? palette[key] : "#000000"}
                onChange={(e) => onChange(key, e.target.value)}
              />
              <input
                aria-label={label}
                className="c-field text-data"
                spellCheck={false}
                maxLength={7}
                value={palette[key]}
                onChange={(e) => onChange(key, e.target.value.trim())}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex flex-col gap-0.5" aria-live="polite">
        {!valid ? (
          <StatusText tone="red">Every colour must look like #1a2b3c</StatusText>
        ) : poor.length ? (
          poor.map((p) => (
            <StatusText key={p.label} tone="red">
              {`${p.label}: ${formatRatio(p.ratio)}, needs ${MIN_CONTRAST}`}
            </StatusText>
          ))
        ) : (
          <StatusText tone="green">All text is easy to read</StatusText>
        )}
      </div>
    </fieldset>
  );
}
