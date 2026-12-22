import type { DeviceState } from "./device";

/** What this device remembers about one explanation. Versions are the disclosure's. */
export interface AskMemory {
  /** The wording the person last said "Enable" to. */
  accepted: number | null;
  /** The wording they last said "Not now" to. */
  declined: number | null;
}

export type PermissionStep = "ready" | "explain" | "system" | "blocked" | "unsupported" | "leave";

/**
 * What happens when a feature needs a permission.
 *
 *   ready        already allowed
 *   explain      show Deligro's explanation, then the system prompt
 *   system       this wording was agreed to before, so only the system prompt
 *   blocked      refused in the system: say how to turn it on; asking again shows nothing
 *   leave        nobody tapped, and they said "Not now" before: don't ask again
 *
 * `tapped`: the person pressed the feature's own button, as opposed to a screen that would
 * like the permission.
 */
export function permissionStep(state: DeviceState, memory: AskMemory, version: number, tapped: boolean): PermissionStep {
  if (state === "unsupported") return "unsupported";
  if (state === "granted") return "ready";
  if (!tapped && (memory.declined === version || state === "denied")) return "leave";
  if (state === "denied") return "blocked";
  return memory.accepted === version ? "system" : "explain";
}
