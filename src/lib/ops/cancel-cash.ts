/**
 * Why an order can't be cancelled once its cash is collected (rule book, 2026-12-23), or
 * null when it can. Pure and client-safe: the admin and manager screens show the same words
 * in place of the cancel form. The server and the database (0215) refuse it either way.
 */
export function cancelCashRefusal(cashRecorded: number | null | undefined): string | null {
  const amount = Math.round(Number(cashRecorded ?? 0));
  if (!(amount > 0)) return null;
  return `The rider has collected ₹${amount.toLocaleString("en-IN")} cash for this order, so it can't be cancelled. There are no refunds. If the food arrived, mark it delivered.`;
}
