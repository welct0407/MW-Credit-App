/** R199 (owner, 3 December 2026): the recent payment status lights of a borrower (details.paymentLights of the borrower
 * record; services/business/borrowers.mjs, the rule of Metabase question 369). Pure helpers for PaymentLights.tsx. */
export type PaymentLightStatus = 'overdue' | 'late' | 'on_time';
export type PaymentLight = { date: string; status: PaymentLightStatus };
/** What the row shows: loading (space reserved), unavailable (no record, a failed read or a record without the field),
 * empty (no eligible due date yet) or the lights, oldest first, seven at most. */
export type PaymentLightsState = { kind: 'loading' } | { kind: 'unavailable' } | { kind: 'empty' } | { kind: 'lights'; lights: PaymentLight[] };
export const PAYMENT_LIGHTS_MAX = 7;
const statuses: readonly PaymentLightStatus[] = ['on_time', 'late', 'overdue'];
const isLight = (value: unknown): value is PaymentLight => !!value && typeof value === 'object' && typeof (value as PaymentLight).date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test((value as PaymentLight).date) && statuses.includes((value as PaymentLight).status);
/** value: details.paymentLights as read (undefined while nothing is known); loading: the record read has not answered.
 * Anything that is not a list of valid lights is unavailable, never a partial row. */
export function paymentLightsState(value: unknown, loading = false): PaymentLightsState {
  if (value === undefined && loading) return { kind: 'loading' };
  if (!Array.isArray(value) || !value.every(isLight)) return { kind: 'unavailable' };
  if (!value.length) return { kind: 'empty' };
  return { kind: 'lights', lights: [...value].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0).slice(-PAYMENT_LIGHTS_MAX) };
}
export const paymentLightClass = (status: PaymentLightStatus) => 'payment-light payment-light-' + status.replace('_', '-');
export const paymentLightIcon = { on_time: 'confirm', late: 'clock', overdue: 'close' } as const;
export const paymentLightWords = (status: PaymentLightStatus, thai: boolean) => status === 'on_time' ? (thai ? 'ชำระตรงเวลา' : 'paid on time') : status === 'late' ? (thai ? 'ชำระล่าช้า' : 'paid late') : (thai ? 'ค้างชำระ' : 'overdue');
/** The day and the short month of a displayDate() text ("28-Nov", "28-พ.ย."), for the two lines under a light. */
export function paymentLightDateParts(display: string): [string, string] {
  const at = display.indexOf('-');
  return at > 0 ? [display.slice(0, at), display.slice(at + 1)] : [display, ''];
}
