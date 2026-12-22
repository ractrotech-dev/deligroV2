"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DisclosurePoints } from "@/components/privacy/disclosure-points";
import { subscribeToPush } from "@/components/notifications/onesignal-init";
import { deviceState, type DeviceState } from "@/lib/privacy/device";
import { askPermission } from "@/lib/privacy/permission-service";
import { isPermissionId } from "@/lib/privacy/permissions";
import type { PermissionDefinition } from "@/lib/privacy/types";

const STATE_LABEL: Record<DeviceState, string> = {
  granted: "On", denied: "Off", prompt: "Not asked yet", unknown: "Set in your phone's settings", unsupported: "Not on this device",
};

/**
 * Every permission this person's app may use: what the device says now, the whole
 * explanation, and a way to turn it on. The state is read again whenever the page comes
 * back into view, because it is changed in the phone's settings.
 */
export function PermissionList({ items }: Readonly<{ items: PermissionDefinition[] }>) {
  const [states, setStates] = useState<Record<string, DeviceState>>({});

  useEffect(() => {
    let live = true;
    const read = async () => {
      const next = await Promise.all(items.map(async (p) => [p.id, await deviceState(p.capability)] as const));
      if (live) setStates(Object.fromEntries(next));
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void read();
    };
    void read();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [items]);

  async function enable(p: PermissionDefinition) {
    if (!isPermissionId(p.id)) return;
    const answer = await askPermission(p.id);
    if (answer === "granted" && p.capability === "notifications") subscribeToPush();
    const now = await deviceState(p.capability);
    setStates((s) => ({ ...s, [p.id]: now }));
  }

  return (
    <div className="card divide-y divide-line">
      {items.map((p) => {
        const asksTheDevice = p.capability === "location" || p.capability === "notifications";
        const state = states[p.id];
        return (
          <details key={p.id} className="group">
            <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 p-4">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold">{p.feature}</span>
                <span className="mt-0.5 block text-[13px] text-muted">
                  {asksTheDevice ? (state ? STATE_LABEL[state] : "Checking…") : "Only the files you choose"}
                  {p.optional ? " · Optional" : ""}
                </span>
              </span>
              <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="space-y-3 px-4 pb-4">
              <p className="text-[13px] leading-relaxed text-ink">{p.disclosure.summary}</p>
              <DisclosurePoints item={p} />
              {asksTheDevice && state && state !== "granted" && state !== "unsupported" ? (
                <Button size="sm" variant="outline" className="min-h-11" onClick={() => void enable(p)}>
                  Enable
                </Button>
              ) : null}
            </div>
          </details>
        );
      })}
    </div>
  );
}
