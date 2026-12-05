/** R211 (owner, 5 December 2026): the account a borrower is proposed to transfer today's due amount into
 * (details.proposedPaymentAccount of the borrower record; services/business/proposed-account.mjs), shown on the
 * Collection pane after Closing amount today. Pure helpers. */
export type ProposedAccountView = { kind: 'account'; label: string } | { kind: 'none' } | { kind: 'unavailable' };
/** The account label ({bank SCB or TTB, label}), none for null (no proposal today), unavailable for anything else (the
 * field absent because the read failed or was never made, or a value of another shape). */
export function proposedAccountView(details: unknown): ProposedAccountView {
  if (!details || typeof details !== 'object' || !Object.hasOwn(details, 'proposedPaymentAccount')) return { kind: 'unavailable' };
  const value = (details as { proposedPaymentAccount?: unknown }).proposedPaymentAccount;
  if (value === null) return { kind: 'none' };
  if (!value || typeof value !== 'object') return { kind: 'unavailable' };
  const { bank, label } = value as { bank?: unknown; label?: unknown };
  return (bank === 'SCB' || bank === 'TTB') && typeof label === 'string' && label.trim() ? { kind: 'account', label: label.trim() } : { kind: 'unavailable' };
}
/** As R208 for closingAmountToday (keepClosingAmount): details answered without the field (a write response, which never
 * reads the proposal, or a read whose proposal read failed) keep the value already known for the same borrower; an
 * explicit value or null replaces it. previous: the details held for the same borrower id (undefined for another
 * borrower or none). */
export function keepProposedAccount<T>(details: T, previous: unknown): T {
  if (!details || typeof details !== 'object' || Object.hasOwn(details, 'proposedPaymentAccount')) return details;
  if (!previous || typeof previous !== 'object' || !Object.hasOwn(previous, 'proposedPaymentAccount')) return details;
  return { ...details, proposedPaymentAccount: (previous as { proposedPaymentAccount: unknown }).proposedPaymentAccount };
}
