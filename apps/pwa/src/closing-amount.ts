/** R208 (owner, 4 December 2026): the closing amount today of a borrower (details.closingAmountToday of the borrower
 * record; services/business/closing-amount.mjs), the amount that closes all the borrower's open loans today, shown on
 * the Collection pane after Outstanding principal. Pure helpers. */
/** The amount as read: a decimal string ("0" without an open loan), or null for anything else (null, absent or not a
 * number: the pane shows Unavailable). */
export function closingAmountText(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const value = (details as { closingAmountToday?: unknown }).closingAmountToday;
  return typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value) ? value : null;
}
/** As R206 for bcgCategory (keepBcgDetails): details answered without the field (a write response, which never reads
 * the quote, or a read whose quote failed) keep the amount already known for the same borrower; an explicit value or
 * null replaces it. previous: the details held for the same borrower id (undefined for another borrower or none). */
export function keepClosingAmount<T>(details: T, previous: unknown): T {
  if (!details || typeof details !== 'object' || Object.hasOwn(details, 'closingAmountToday')) return details;
  if (!previous || typeof previous !== 'object' || !Object.hasOwn(previous, 'closingAmountToday')) return details;
  return { ...details, closingAmountToday: (previous as { closingAmountToday: unknown }).closingAmountToday };
}
