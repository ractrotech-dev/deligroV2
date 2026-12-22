"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/confirm-dialog";
import type { DeletionRequest } from "@/lib/data-access/privacy";

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

function problem(code: string | undefined): string {
  switch (code) {
    case "order_in_progress":
      return "You have an order on the way. Ask again once it has been delivered or cancelled.";
    case "admin_account":
      return "An admin account is closed by another admin, from Admin → Team.";
    case "not_ready":
      return "This isn't available yet. Contact support and we will do it for you.";
    default:
      return "Couldn't do that. Try again.";
  }
}

/** Download my information, and close my account. */
export function AccountData({ customer, initial }: Readonly<{ customer: boolean; initial: DeletionRequest | null }>) {
  const router = useRouter();
  const [request, setRequest] = useState(initial);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<"export" | "delete" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = request?.status === "scheduled" || request?.status === "in_review";

  async function run(kind: "export" | "delete" | "cancel", work: () => Promise<Response>, done: (r: Response) => Promise<void>) {
    setBusy(kind);
    setError(null);
    try {
      const res = await work();
      if (res.ok) await done(res);
      else if (res.status === 429) setError("Too many tries. Wait a while and try again.");
      else setError(problem(((await res.json().catch(() => null)) as { error?: string } | null)?.error));
    } catch {
      setError("Couldn't reach Deligro. Check your internet and try again.");
    } finally {
      setBusy(null);
    }
  }

  const download = () =>
    run("export", () => fetch("/api/privacy/export"), async (res) => {
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = "my-deligro-information.json";
      a.click();
      URL.revokeObjectURL(url);
    });

  const close = () =>
    run(
      "delete",
      () => fetch("/api/privacy/deletion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true, platform: "web" }) }),
      async (res) => {
        setRequest(((await res.json()) as { request: DeletionRequest }).request);
        router.refresh();
      }
    ).finally(() => setAsking(false));

  const keep = () => run("cancel", () => fetch("/api/privacy/deletion", { method: "DELETE" }), async () => {
      setRequest(null);
      router.refresh();
    });

  return (
    <div id="delete">
      <div className="card divide-y divide-line">
        <div className="flex items-start gap-3 p-4">
          <Download className="mt-0.5 size-[18px] shrink-0 text-muted" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold">Download my information</p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-muted">A file with what Deligro holds in your account.</p>
            <Button size="sm" variant="outline" className="mt-2.5 min-h-11" disabled={busy !== null} onClick={() => void download()}>
              {busy === "export" ? "Preparing…" : "Download"}
            </Button>
          </div>
        </div>
        <div className="flex items-start gap-3 p-4">
          <Trash2 className="mt-0.5 size-[18px] shrink-0 text-muted" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold">Close my account</p>
            {open ? (
              <>
                <p className="mt-0.5 text-[13px] leading-relaxed text-muted" aria-live="polite">
                  {request?.dueAt
                    ? `Your account will be erased on ${day(request.dueAt)}. Until then you can change your mind.`
                    : "Deligro is looking at your request and will contact you."}
                </p>
                <Button size="sm" variant="outline" className="mt-2.5 min-h-11" disabled={busy !== null} onClick={() => void keep()}>
                  Keep my account
                </Button>
              </>
            ) : (
              <>
                <p className="mt-0.5 text-[13px] leading-relaxed text-muted">
                  {customer
                    ? "Erases your name, number, photo, saved addresses and messages. Past orders stay as payment records, without your name or address."
                    : "Deligro settles any open money and cash with you first, then closes the account."}
                </p>
                {request?.status === "refused" && request.note ? (
                  <p className="mt-1 text-[13px] leading-relaxed text-muted">Your last request was not done: {request.note}</p>
                ) : null}
                <Button size="sm" variant="outline" className="mt-2.5 min-h-11 text-deal" disabled={busy !== null} onClick={() => setAsking(true)}>
                  Close my account
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
      {error ? (
        <p role="alert" className="mt-2 px-1 text-[13px] font-semibold text-deal">
          {error}
        </p>
      ) : null}

      <Modal open={asking} onClose={() => setAsking(false)} title="Close your account?">
        <p className="text-sm leading-relaxed text-muted">
          {customer
            ? "After a waiting time your details are erased and can't be brought back. If you have wallet points, Deligro contacts you about them first."
            : "Deligro will look at your request and contact you."}
        </p>
        <div className="mt-4 flex gap-2">
          <Button variant="outline" className="flex-1" disabled={busy !== null} onClick={() => setAsking(false)}>
            Keep it
          </Button>
          <Button className="flex-1" disabled={busy !== null} onClick={() => void close()}>
            {busy === "delete" ? "Sending…" : "Close it"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
