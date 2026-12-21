/**
 * The shop waits out the customer's cancel window before it can accept
 * (owner's rule, 2026-12-21, docs/RULE-BOOK.md "Cancelling").
 *
 * Accepting moves an order out of `placed`, and the customer can cancel only
 * while it is `placed`. A shop that accepted in three seconds took away the
 * customer's 20 seconds. So Accept stays closed until the window is over.
 *
 * The window is the same setting the customer's Cancel uses
 * (platform_settings.customer_cancel_seconds, default 20). When this customer
 * cannot cancel at all (their `customer.cancel` switch is off) there is
 * nothing to wait for. The database holds the same rule
 * (guard_shop_accept_wait, migration 0207).
 *
 * Pure, so the website, the API and the regression check share it.
 */
export function shopAcceptWaitSeconds(input: {
  /** The order's created_at (ISO string or Date). */
  createdAt: string | Date;
  /** platform_settings.customer_cancel_seconds; a missing or negative value means 20, as in the database. */
  windowSeconds: number | null | undefined;
  /** Whether this order's customer can cancel (their customer.cancel switch). */
  customerCanCancel: boolean;
  now?: Date;
}): number {
  if (!input.customerCanCancel) return 0;
  const window =
    typeof input.windowSeconds === "number" && Number.isFinite(input.windowSeconds) && input.windowSeconds >= 0
      ? input.windowSeconds
      : 20;
  const created = new Date(input.createdAt).getTime();
  if (!Number.isFinite(created)) return 0;
  const elapsed = ((input.now ?? new Date()).getTime() - created) / 1000;
  return Math.max(0, Math.ceil(window - elapsed));
}
