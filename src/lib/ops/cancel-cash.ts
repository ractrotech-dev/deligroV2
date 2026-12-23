/**
 * The warning before cancelling an order whose cash is already on record. Pure and
 * client-safe: the admin and manager cancel dialogs show the same words.
 *
 * What happens to that cash is a person's decision. Cancelling changes nothing about
 * it: it stays recorded against the rider, and Admin → Cash & expenses lists it under
 * "Cash on cancelled orders".
 */
export function cancelCashWarning(cashRecorded: number | null | undefined): string | null {
  const amount = Math.round(Number(cashRecorded ?? 0));
  if (!(amount > 0)) return null;
  return `₹${amount.toLocaleString("en-IN")} cash is already recorded for this order. Cancelling does not give it back to the customer, and the rider must still hand it over. Agree what happens to this cash first.`;
}
