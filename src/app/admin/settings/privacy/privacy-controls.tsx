"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { fieldCls } from "@/components/ui/field";
import { cn } from "@/lib/utils/cn";
import { decideDeletionAction, setRetentionAction, type PrivacyActionResult } from "./actions";

function useSave() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const save = (work: () => Promise<PrivacyActionResult>, done?: () => void) =>
    start(async () => {
      setError(null);
      const res = await work();
      if (!res.ok) return setError(res.error ?? "Couldn't save.");
      done?.();
      router.refresh();
    });
  return { pending, error, save };
}

const input = cn(fieldCls, "h-8 text-[12.5px]");

/** Answer a request to close an account that needs a person. */
export function DeletionDecision({ id, customer }: Readonly<{ id: string; customer: boolean }>) {
  const { pending, error, save } = useSave();
  const [note, setNote] = useState("");
  const decide = (decision: "completed" | "refused") => save(() => decideDeletionAction({ id, decision, note }));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          aria-label="What was done, or why not"
          placeholder={customer ? "How the wallet was settled" : "What was settled, or why not"}
          className={cn(input, "min-w-0 flex-1")}
        />
        <button type="button" className="c-btn" disabled={pending || !note.trim()} onClick={() => decide("completed")}>
          {customer ? "Erase" : "Done"}
        </button>
        <button type="button" className="c-btn c-btn-outline" disabled={pending || !note.trim()} onClick={() => decide("refused")}>
          Refuse
        </button>
      </div>
      {error ? <p role="alert" className="text-[12px] font-semibold text-deal">{error}</p> : null}
    </div>
  );
}

/** Change how long one kind of information is kept. */
export function RetentionEditor({ policyKey, days, label }: Readonly<{ policyKey: string; days: number | null; label: string }>) {
  const { pending, error, save } = useSave();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(days === null ? "" : String(days));
  const [reason, setReason] = useState("");

  if (!open) {
    return (
      <button type="button" className="c-btn c-btn-outline" aria-label={`Change: ${label}`} onClick={() => setOpen(true)}>
        Change
      </button>
    );
  }
  const next = value.trim() === "" ? null : Number(value);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="numeric" aria-label={`Days for ${label}`} placeholder="Days" className={cn(input, "w-20")} />
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} aria-label="Why" placeholder="Why" className={cn(input, "min-w-0 flex-1")} />
        <button
          type="button"
          className="c-btn"
          disabled={pending || !reason.trim()}
          onClick={() => save(() => setRetentionAction({ key: policyKey, days: next, reason }), () => setOpen(false))}
        >
          Save
        </button>
        <button type="button" className="c-btn c-btn-outline" disabled={pending} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {next === null ? <p className="text-[12px] text-muted">Empty means nothing is erased.</p> : null}
      {error ? <p role="alert" className="text-[12px] font-semibold text-deal">{error}</p> : null}
    </div>
  );
}
