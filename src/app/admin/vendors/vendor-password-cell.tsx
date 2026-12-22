"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { useVendorPassword } from "./use-vendor-password";
import { VendorPasswordDialog } from "./vendor-password-dialog";

/**
 * The login password column on the admin vendor table.
 *
 * Hidden by default and revealed per row on purpose. The admin desk needs to
 * read a password back to an owner who has lost theirs, but a list of forty
 * shops with forty live credentials printed down one column is a screenshot, a
 * shoulder-surf and a support-call recording waiting to happen. One row at a
 * time is the whole difference.
 *
 * Copy only appears once the password is showing. Resetting goes through the one
 * dialog that the shop's Access tab uses too.
 */
export function VendorPasswordCell({
  id,
  name,
  hasPassword,
}: Readonly<{
  id: string;
  name: string;
  /** One has been issued. The value itself is fetched on "Show". */
  hasPassword: boolean;
}>) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const pw = useVendorPassword(id, hasPassword);
  const shown = pw.value !== null;

  const chip =
    "grid size-7 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-ink disabled:opacity-40";

  return (
    <div className="flex items-center gap-1">
      <code
        className={cn(
          "text-data min-w-0 flex-1 truncate text-[12.5px] font-semibold",
          pw.exists ? "text-ink" : "text-muted"
        )}
        title={pw.error ?? pw.value ?? undefined}
      >
        {pw.value ?? (pw.error ? "Couldn't show" : pw.exists ? "••••••••••" : "Not issued")}
      </code>

      {pw.exists ? (
        <RevealAndCopy shown={shown} copied={pw.copied} chip={chip} pending={pw.pending} onToggle={pw.toggle} onCopy={() => void pw.copy()} />
      ) : null}

      <button
        type="button"
        onClick={() => setEditing(true)}
        className="c-btn c-btn-outline shrink-0"
      >
        Reset password
      </button>

      <VendorPasswordDialog
        id={id}
        name={name}
        open={editing}
        onClose={() => setEditing(false)}
        onDone={(next) => {
          pw.show(next);
          router.refresh();
        }}
      />
    </div>
  );
}

/** Show / hide and copy, for a row that has a password to act on. */
function RevealAndCopy({
  shown,
  copied,
  chip,
  pending,
  onToggle,
  onCopy,
}: Readonly<{
  shown: boolean;
  copied: boolean;
  chip: string;
  pending: boolean;
  onToggle: () => void;
  onCopy: () => void;
}>) {
  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        disabled={pending}
        className={chip}
        title={shown ? "Hide password" : "Show password"}
        aria-label={shown ? "Hide password" : "Show password"}
      >
        {shown ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
      </button>
      {shown ? (
        <button
          type="button"
          onClick={onCopy}
          className={chip}
          title="Copy password"
          aria-label="Copy password"
        >
          {copied ? (
            <Check className="size-3.5 text-green" />
          ) : (
            <Copy className="size-3.5" />
          )}
        </button>
      ) : null}
    </>
  );
}
