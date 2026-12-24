/**
 * The ring protocol: how the server tells a Vendor or Rider phone to start
 * ringing for an order, and to stop.
 *
 * A normal push sounds once. A kitchen with its phone in an apron pocket, or a
 * rider with theirs in a jacket, misses one sound; they do not miss a phone
 * that keeps ringing until somebody deals with the order. The payloads below
 * ride on OneSignal's `data` field and are read on Android by
 * mobile/native/DeligroNotificationExtension.java — scripts/qa/ring-protocol.ts
 * checks the key names still match.
 *
 * Pure: imported by server code and by the board components.
 */

import { normalizeOfferWindow } from "@/lib/rider/offer-window";

/**
 * `ops` rings the managers' and admins' phones for a delivery exception
 * waiting on a decision (`ops:<exceptionId>` — an exception id, not an order
 * id: one order can raise several), for an SOS (`ops:sos:<ticketId>`) and for a
 * new order (`ops:order:<orderId>`). Same protocol, same Android ring service.
 */
export type RingRole = "vendor" | "rider" | "ops";

/**
 * The longest a ring lasts with nobody answering. Vendor: 5 min — ops are
 * already alerted at 3 (KITCHEN_SLOW_MIN in lib/dispatch/sweep.ts) and a
 * closed kitchen must not ring all night. Rider: the exclusive offer window
 * (EXCLUSIVE_OFFER_MS in lib/dispatch/rider-dispatch.ts, pinned equal by the
 * QA script); after it the order is in the open pool and ringing one rider
 * means nothing. Since 0082 the live window is `rider_offer_window_seconds`:
 * `riderRingPush` takes it, and this 180 s is only the default for a caller that
 * does not know it.
 * Ops: 5 min, like the kitchen — a rider at a door is waiting on the answer,
 * and the queue on the manager board keeps sounding after the ring ends.
 */
export const RING_TIMEOUT_SEC: Record<RingRole, number> = { vendor: 300, rider: 180, ops: 300 };

/** The subject of the managers' new-order ring: `ringId("ops", …)` is `ops:order:<orderId>`. */
export function opsOrderSubject(orderId: string): string {
  return `order:${orderId}`;
}

/** Managers are told, not asked: shorter than the kitchen's own ring. */
export const OPS_NEW_ORDER_RING_SEC = 60;

export const RING_KEYS = { action: "ring", id: "ringId", timeout: "timeoutSec", sentAt: "sentAt" } as const;

/**
 * `sentAt` is the server's clock (ms). FCM does not keep messages in order, so
 * a phone can receive a stop before its start; the app remembers the stop's
 * `sentAt` and ignores any start sent before it. Comparing two server times
 * means a wrong phone clock cannot silence a real order.
 */
export interface RingStart {
  ring: "start";
  ringId: string;
  timeoutSec: number;
  sentAt: number;
  /**
   * Rider ring only. True when the order is held for this rider (their
   * exclusive window is running): the ring ignores their sound and vibration
   * switches. False for a heads-up ("pickup coming your way"): it follows the
   * switches. Absent for vendor and ops rings, and for senders from before the
   * flag; the Rider app reads absent as true.
   */
  held?: boolean;
}

/** The optional `held` key of a rider ring (not part of RING_KEYS: the Capacitor phones never read it). */
export const RING_HELD_KEY = "held";
export interface RingStop {
  ring: "stop";
  ringId: string;
  sentAt: number;
}

/** `subjectId` is the order id, or for `ops` the exception id. */
export function ringId(role: RingRole, subjectId: string): string {
  return `${role}:${subjectId}`;
}

export function ringStartData(role: RingRole, orderId: string, timeoutSec?: number, held?: boolean): RingStart {
  const t = Math.round(timeoutSec ?? RING_TIMEOUT_SEC[role]);
  return {
    ring: "start",
    ringId: ringId(role, orderId),
    timeoutSec: Math.min(600, Math.max(1, t)),
    sentAt: Date.now(),
    // Only the rider's ring has a held/heads-up distinction.
    ...(role === "rider" && held !== undefined ? { held } : {}),
  };
}

/**
 * The push options for a rider's ring: high priority (Android only lets the
 * app start its ringing service from a high-priority message), the data of the
 * ring, and a ring and ttl that last as long as the live offer window
 * (`rider_offer_window_seconds`) - after it the order is open to everyone and
 * ringing one rider means nothing. [held] is whether the order is held for this
 * rider right now; a heads-up is not.
 */
export function riderRingPush(
  orderId: string,
  opts: { held: boolean; windowSeconds?: number }
): { priority: 10; ttlSec: number; data: RingStart } {
  const seconds = opts.windowSeconds === undefined ? RING_TIMEOUT_SEC.rider : normalizeOfferWindow(opts.windowSeconds);
  return {
    priority: 10,
    ttlSec: seconds,
    data: ringStartData("rider", orderId, seconds, opts.held),
  };
}

export function ringStopData(role: RingRole, orderId: string): RingStop {
  return { ring: "stop", ringId: ringId(role, orderId), sentAt: Date.now() };
}

/**
 * Whether a status move ends the vendor's ring: anything that takes an order
 * out of New (`placed`). Every path that moves an order — the kitchen, a
 * manager, an admin override — asks this, so support accepting on the
 * kitchen's behalf silences the kitchen's phone too.
 */
export function vendorRingEnds(from: string, to: string): boolean {
  return from === "placed" && to !== "placed";
}

/**
 * The rider whose ring must stop when an order is offered again: the previous
 * offeree, if it is somebody else. A heads-up at accept and a re-offer at
 * ready can go to two different riders; the first must not keep ringing for
 * an order now held for the second.
 */
export function staleOfferee(previous: string | null | undefined, next: string): string | null {
  return previous && previous !== next ? previous : null;
}
