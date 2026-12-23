"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Empty, Section, StatusText, type Tone } from "@/components/admin/console";
import { DataTable, type Column } from "@/components/admin/data-table";
import { APP_LABEL, FestivalForm, fromRow, newFestival } from "@/components/developer/festival-form";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { FestivalApp } from "@/lib/festival/catalog";
import type { FestivalInput, FestivalRow, FestivalStatus } from "@/lib/festival/rules";

/** A saved entry with what the server worked out about it, so both sides print the same words. */
export interface FestivalItem {
  row: FestivalRow;
  status: FestivalStatus;
  /** Live by its dates, but another one that started later is the one showing. */
  behind: string | null;
  dates: string;
}

type Result = { ok: true } | { ok: false; errors: string[] };

export interface FestivalActions {
  save: (id: string | null, input: FestivalInput) => Promise<Result>;
  stop: (id: string) => Promise<Result>;
  remove: (id: string) => Promise<Result>;
}

const STATUS: Record<FestivalStatus, { tone: Tone; label: string }> = {
  live: { tone: "green", label: "Live now" },
  scheduled: { tone: "blue", label: "Scheduled" },
  ended: { tone: "neutral", label: "Ended" },
  stopped: { tone: "amber", label: "Stopped" },
};

/** Developer → Festival themes: the saved entries, and one form that adds or edits. */
export function FestivalManager({
  items,
  today,
  canSave,
  actions,
}: Readonly<{
  items: FestivalItem[];
  /** Today in India, YYYY-MM-DD, from the server. */
  today: string;
  canSave: boolean;
  actions: FestivalActions;
}>) {
  const router = useRouter();
  const formRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<FestivalRow | null>(null);
  const [deleting, setDeleting] = useState<FestivalRow | null>(null);
  // A new number gives a fresh form after a save, without keeping the old text.
  const [formKey, setFormKey] = useState(0);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, startBusy] = useTransition();

  function openForm(row: FestivalRow | null) {
    setEditing(row);
    setFormKey((k) => k + 1);
    setNotice(null);
    if (row) formRef.current?.scrollIntoView({ block: "start" });
  }

  function run(action: () => Promise<Result>, done: string) {
    startBusy(async () => {
      const result = await action();
      setDeleting(null);
      setNotice(result.ok ? { ok: true, text: done } : { ok: false, text: result.errors.join(" ") });
      router.refresh();
    });
  }

  async function save(input: FestivalInput): Promise<string[]> {
    const result = await actions.save(editing?.id ?? null, input);
    if (!result.ok) return result.errors;
    openForm(null);
    setNotice({ ok: true, text: `${input.name} is saved. The website and apps pick up changes within about 2 minutes.` });
    router.refresh();
    return [];
  }

  const columns: Column<FestivalItem>[] = [
    {
      key: "name",
      header: "Theme",
      cell: ({ row }) => (
        <span className="block">
          <span className="block font-semibold">{row.name}</span>
          <span className="block text-[12px] text-muted">{row.title}</span>
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: ({ status, behind }) => (
        <span className="block">
          <StatusText tone={behind ? "amber" : STATUS[status].tone}>{STATUS[status].label}</StatusText>
          {behind ? <span className="block text-[12px] text-muted">{`${behind} started later and shows instead`}</span> : null}
        </span>
      ),
    },
    { key: "dates", header: "Dates (India time)", cell: ({ dates }) => <span className="whitespace-nowrap">{dates}</span> },
    {
      key: "apps",
      header: "Where",
      cell: ({ row }) => row.apps.map((a) => APP_LABEL[a as FestivalApp] ?? a).join(", "),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      cell: ({ row, status }) => (
        <span className="flex justify-end gap-1.5 whitespace-nowrap">
          <button type="button" className="c-btn-affirm" disabled={busy} onClick={() => openForm(row)}>
            Edit
          </button>
          {status === "live" ? (
            <button
              type="button"
              className="c-btn-deny"
              disabled={busy}
              onClick={() => run(() => actions.stop(row.id), `${row.name} is stopped. The website and apps change within about 2 minutes.`)}
            >
              Stop now
            </button>
          ) : null}
          <button type="button" className="c-btn-quiet" disabled={busy} onClick={() => setDeleting(row)}>
            Delete
          </button>
        </span>
      ),
    },
  ];

  return (
    <>
      <Section title="Saved themes" meta={items.length ? String(items.length) : undefined} flush>
        {notice ? (
          <p role="status" className="text-[12.5px]">
            <StatusText tone={notice.ok ? "green" : "red"}>{notice.text}</StatusText>
          </p>
        ) : null}
        <DataTable
          columns={columns}
          rows={items}
          rowKey={(i) => i.row.id}
          selectedKey={editing?.id ?? null}
          caption="Saved festival themes"
          empty={<Empty>{canSave ? "No themes saved yet. The website and apps have their normal look." : "Nothing to show."}</Empty>}
        />
      </Section>

      <div ref={formRef} className="scroll-mt-20">
        <Section
          title={editing ? `Edit ${editing.name}` : "Add a theme"}
          description={
            editing?.stopped_at
              ? "This one was stopped. Saving puts it back on for its dates."
              : "It starts and ends by itself. If two themes share a day, the one that started last is shown."
          }
        >
          <FestivalForm
            key={formKey}
            initial={editing ? fromRow(editing) : newFestival(today)}
            today={today}
            canSave={canSave && !busy}
            submitLabel={editing ? "Save changes" : "Save theme"}
            onSave={save}
            onCancel={editing ? () => openForm(null) : undefined}
          />
        </Section>
      </div>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete ${deleting?.name ?? "this theme"}?`}
        message="It is removed for good. If it is showing now, it goes away."
        confirmLabel="Delete"
        danger
        busy={busy}
        onConfirm={() => {
          if (!deleting) return;
          const { id, name } = deleting;
          if (editing?.id === id) openForm(null);
          run(() => actions.remove(id), `${name} is deleted.`);
        }}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}
