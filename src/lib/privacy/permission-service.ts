"use client";

import { create } from "zustand";
import { nativePush } from "@/lib/native/bridge";
import { deviceState, requestDevice } from "./device";
import { permission, type PermissionId } from "./permissions";
import { permissionStep, type AskMemory } from "./permission-step";

/**
 * The one way a screen on the website gets a permission:
 *
 *   registry → what the device says now → Deligro's explanation → system prompt → recorded answer
 *
 * `askPermission` is for a tap on the feature. `suggestPermission` is for a screen that
 * needs it to be useful (the rider board): after a "Not now" it stays quiet.
 * The explanation is drawn by components/privacy/permission-sheet.tsx.
 */

/** `asked`: the wrapper app showed its own prompt and can't report the answer. */
export type PermissionOutcome = "granted" | "asked" | "not_now" | "denied" | "blocked" | "unsupported";

type Mode = "explain" | "blocked";

interface SheetState {
  request: { id: PermissionId; mode: Mode; answer: (enable: boolean) => void } | null;
}

export const usePermissionSheet = create<SheetState>(() => ({ request: null }));

const key = (id: PermissionId) => `deligro-permission:${id}`;

function readMemory(id: PermissionId): AskMemory {
  try {
    const raw = JSON.parse(window.localStorage.getItem(key(id)) ?? "{}") as Partial<AskMemory>;
    return { accepted: raw.accepted ?? null, declined: raw.declined ?? null };
  } catch {
    return { accepted: null, declined: null };
  }
}

function remember(id: PermissionId, memory: AskMemory): void {
  try {
    window.localStorage.setItem(key(id), JSON.stringify(memory));
  } catch {
    // Private mode: it is explained again next time.
  }
}

type Event = "explained" | "not_now" | "granted" | "denied" | "blocked";

/** Tell the server what was answered. Best effort: a visitor who isn't signed in has no record. */
function record(id: PermissionId, event: Event): void {
  void fetch("/api/privacy/permissions/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    keepalive: true,
    body: JSON.stringify({
      permission: id, event, version: permission(id).disclosure.version, platform: nativePush() ? "android" : "web",
    }),
  }).catch(() => {});
}

function showSheet(id: PermissionId, mode: Mode): Promise<boolean> {
  return new Promise((resolve) => {
    usePermissionSheet.setState({
      request: {
        id, mode,
        answer: (enable) => {
          usePermissionSheet.setState({ request: null });
          resolve(enable);
        },
      },
    });
  });
}

async function run(id: PermissionId, tapped: boolean, explainedHere: boolean): Promise<PermissionOutcome> {
  const { capability, disclosure } = permission(id);
  const memory = readMemory(id);
  const step = permissionStep(await deviceState(capability), memory, disclosure.version, tapped);
  if (step === "ready") return "granted";
  if (step === "unsupported") return "unsupported";
  if (step === "leave") return "not_now";
  if (step === "blocked") {
    record(id, "blocked");
    await showSheet(id, "blocked");
    return "blocked";
  }
  if (step === "explain") {
    record(id, "explained");
    if (!explainedHere && !(await showSheet(id, "explain"))) {
      declinePermission(id);
      return "not_now";
    }
    remember(id, { accepted: disclosure.version, declined: null });
  }
  const answer = await requestDevice(capability);
  if (answer === "granted" || answer === "denied") record(id, answer);
  return answer;
}

const running = new Map<PermissionId, Promise<PermissionOutcome>>();

function once(id: PermissionId, tapped: boolean, explainedHere: boolean): Promise<PermissionOutcome> {
  const current = running.get(id);
  if (current) return current;
  const next = run(id, tapped, explainedHere).finally(() => running.delete(id));
  running.set(id, next);
  return next;
}

/**
 * The person tapped the feature. `explainedHere`: the button they tapped sits under the
 * full explanation already (push-opt-in.tsx), so the sheet would only repeat it.
 */
export function askPermission(id: PermissionId, opts: { explainedHere?: boolean } = {}): Promise<PermissionOutcome> {
  return once(id, true, opts.explainedHere ?? false);
}

/** A screen would like it. Explained once; after "Not now" only a tap asks again. */
export function suggestPermission(id: PermissionId): Promise<PermissionOutcome> {
  return once(id, false, false);
}

/** "Not now", from the sheet or from a screen that explains for itself. */
export function declinePermission(id: PermissionId): void {
  remember(id, { ...readMemory(id), declined: permission(id).disclosure.version });
  record(id, "not_now");
}

/** Was this wording declined on this device before? */
export function permissionDeclined(id: PermissionId): boolean {
  return readMemory(id).declined === permission(id).disclosure.version;
}
