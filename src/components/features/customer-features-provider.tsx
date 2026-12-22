"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { defaults, type FeatureMap } from "@/lib/features/catalog";
import { FeaturesProvider } from "@/components/features/features-provider";

type Setter = (features: Record<string, boolean>) => void;

const SetFeaturesContext = createContext<Setter>(() => {});

/**
 * The customer website's switches. Starts with the "for everyone" values, which the
 * layout already has, and takes this person's own answer when `CustomerFeatureSync`
 * streams in behind its Suspense boundary: the layout must not wait on the profile
 * read before sending a byte (scripts/qa/customer-layout.ts). Components read it
 * with `useFeature`, as in the portals.
 *
 * Hiding is only half of "off": the API routes refuse as well.
 */
export function CustomerFeaturesProvider({
  everyone,
  children,
}: Readonly<{ everyone: Record<string, boolean>; children: React.ReactNode }>) {
  const [own, setOwn] = useState<Record<string, boolean> | null>(null);
  const features = useMemo(() => ({ ...defaults(), ...everyone, ...own }) as FeatureMap, [everyone, own]);
  return (
    <SetFeaturesContext.Provider value={setOwn}>
      <FeaturesProvider features={features}>{children}</FeaturesProvider>
    </SetFeaturesContext.Provider>
  );
}

/**
 * Hands this person's switches, read on the server, to the provider above.
 *
 * The layout does not render again while someone moves around the app, so a page
 * left open would keep the old answer. They are read again on opening checkout and
 * on coming back to the tab, as the customer app does. A failed read keeps what we have.
 */
export function CustomerFeatureSync({ features }: Readonly<{ features: Record<string, boolean> }>) {
  const set = useContext(SetFeaturesContext);
  const atCheckout = usePathname() === "/checkout";
  useEffect(() => set(features), [set, features]);
  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const res = await fetch("/api/me", { cache: "no-store" });
        if (!res.ok) return;
        const me = (await res.json()) as { features?: Record<string, boolean> };
        if (live && me.features) set(me.features);
      } catch {
        // Keep what we have.
      }
    };
    const onShow = () => {
      if (document.visibilityState === "visible") void read();
    };
    if (atCheckout) void read();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [set, atCheckout]);
  return null;
}
