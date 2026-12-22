"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/confirm-dialog";
import { DisclosurePoints } from "@/components/privacy/disclosure-points";
import { locationSettingsSteps } from "@/lib/location/permission-help";
import { permission, type PermissionId } from "@/lib/privacy/permissions";
import { usePermissionSheet } from "@/lib/privacy/permission-service";

/**
 * Deligro's own explanation, shown before the phone or browser asks. One for the whole
 * website, mounted in the root layout; `askPermission` opens it.
 */
export function PermissionSheet() {
  const request = usePermissionSheet((s) => s.request);
  if (!request) return null;
  // Keyed, so "Learn more" starts closed for the next permission.
  return <Sheet key={`${request.id}:${request.mode}`} id={request.id} blocked={request.mode === "blocked"} answer={request.answer} />;
}

function Sheet({ id, blocked, answer }: Readonly<{ id: PermissionId; blocked: boolean; answer: (enable: boolean) => void }>) {
  const [more, setMore] = useState(false);
  const item = permission(id);

  if (blocked) {
    return (
      <Modal open onClose={() => answer(false)} title={item.capability === "location" ? "Location is off for Deligro" : "Notifications are off for Deligro"}>
        <div className="space-y-3">
          <p className="text-sm leading-relaxed text-muted">
            Your device won&apos;t ask again until you change it. {item.disclosure.alternative}
          </p>
          {item.capability === "location" ? (
            <ol className="list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-muted">
              {locationSettingsSteps().map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          ) : (
            <p className="text-[13px] leading-relaxed text-muted">To turn it on: {item.disclosure.revoke}</p>
          )}
          <Button className="w-full" onClick={() => answer(false)}>
            OK
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={() => answer(false)} title={item.disclosure.title}>
      <div className="space-y-3">
        <p className="text-sm leading-relaxed text-ink">{item.disclosure.summary}</p>
        {more ? (
          <div className="max-h-[45dvh] overflow-y-auto rounded-xl bg-surface-2 p-3">
            <DisclosurePoints item={item} />
          </div>
        ) : (
          <button type="button" className="min-h-11 text-sm font-semibold text-accent" onClick={() => setMore(true)}>
            Learn more
          </button>
        )}
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => answer(false)}>
            Not now
          </Button>
          <Button className="flex-1" onClick={() => answer(true)}>
            Enable
          </Button>
        </div>
      </div>
    </Modal>
  );
}
