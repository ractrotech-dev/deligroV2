/**
 * The only file on the website that calls the browser's (or the wrapper app's) permission
 * functions. Screens go through `askPermission` in permission-service.ts, so nobody meets
 * a system prompt that Deligro hasn't explained first. Checked by scripts/qa/privacy-registry.ts.
 */
import { nativePush } from "@/lib/native/bridge";
import type { DeviceCapability } from "./types";

/** What the device would answer now. `unknown`: it won't say without asking. */
export type DeviceState = "granted" | "denied" | "prompt" | "unknown" | "unsupported";

export type DeviceAnswer = "granted" | "denied" | "unsupported" | "asked";

export function hasNotifications(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function hasLocation(): boolean {
  return typeof navigator !== "undefined" && "geolocation" in navigator && window.isSecureContext;
}

export async function deviceState(capability: DeviceCapability): Promise<DeviceState> {
  if (capability === "notifications") {
    // The Android wrapper has no window.Notification; its plugin can't be asked for the state.
    if (nativePush()) return "unknown";
    if (!hasNotifications()) return "unsupported";
    return Notification.permission === "default" ? "prompt" : Notification.permission;
  }
  if (capability === "location") {
    if (!hasLocation()) return "unsupported";
    try {
      const status = await navigator.permissions?.query({ name: "geolocation" });
      return status?.state ?? "unknown";
    } catch {
      return "unknown";
    }
  }
  // Pictures come through the system's own picker, which needs no permission.
  return "granted";
}

/** Raise the system prompt. Call it from a tap. */
export async function requestDevice(capability: DeviceCapability): Promise<DeviceAnswer> {
  if (capability === "notifications") {
    const native = nativePush();
    if (native) {
      // Refused before: Android won't ask again, so this opens the app's settings.
      await native.requestPermission({ fallbackToSettings: true }).catch(() => {});
      return "asked";
    }
    if (!hasNotifications()) return "unsupported";
    try {
      return (await Notification.requestPermission()) === "granted" ? "granted" : "denied";
    } catch {
      return "denied";
    }
  }
  if (capability === "location") {
    if (!hasLocation()) return "unsupported";
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        () => resolve("granted"),
        // A timeout or no signal is not a refusal: permission was given.
        (e) => resolve(e.code === e.PERMISSION_DENIED ? "denied" : "granted"),
        { enableHighAccuracy: false, maximumAge: 60_000, timeout: 8_000 }
      );
    });
  }
  return "granted";
}

export function currentPosition(ok: PositionCallback, failed: PositionErrorCallback, options: PositionOptions): void {
  navigator.geolocation.getCurrentPosition(ok, failed, options);
}

/** Follow the position. Returns the function that stops it. */
export function followPosition(ok: PositionCallback, failed: PositionErrorCallback, options: PositionOptions): () => void {
  const id = navigator.geolocation.watchPosition(ok, failed, options);
  return () => navigator.geolocation.clearWatch(id);
}
