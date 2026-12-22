"use client";

import { useState, useTransition } from "react";
import { revealVendorPasswordAction } from "./actions";

/**
 * A shop's stored password on screen: nothing until "Show" fetches that one (the server
 * records who looked), gone again on "Hide". Used by the shop list and the Access tab.
 */
export function useVendorPassword(id: string, stored: boolean) {
  const [value, setValue] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return {
    exists: stored || value !== null,
    value, copied, error, pending,
    toggle: () => {
      setCopied(false);
      setError(null);
      if (value !== null) return setValue(null);
      start(async () => {
        const res = await revealVendorPasswordAction(id);
        if (res.ok && res.tempPassword) setValue(res.tempPassword);
        else setError(res.error ?? "Couldn't show the password.");
      });
    },
    /** A password that was just issued or typed: shown without asking again. */
    show: (next: string) => {
      setValue(next);
      setCopied(false);
      setError(null);
    },
    copy: async () => {
      if (value === null) return;
      try {
        await navigator.clipboard.writeText(value);
        setCopied(true);
      } catch {
        // Clipboard blocked: the value can still be read and typed.
      }
    },
  };
}
