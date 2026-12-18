/** R190 (COL-LATE-01 to 03): the one place for the Collection status words and the status line of an Overdue or Long
 * overdue tile, `<status> · N days late · <last payment>` (English and Thai, strings from Echo). The tile renders each part
 * in its own no-wrap span with " · " between them, so a line wraps only at a separator. */
export type CollectionStatus = 'not_paid' | 'partially_paid' | 'overdue' | 'long_overdue' | 'fully_paid';
export type CollectionStatusRow = { status: CollectionStatus; overdueDays?: number | null; sinceLastPaymentDays?: number | null; neverPaid?: boolean | null };
export const COLLECTION_STATUS_SEPARATOR = ' · ';
const STATUS: Record<CollectionStatus, [string, string]> = {
  not_paid: ['Not paid', 'ยังไม่ชำระ'], partially_paid: ['Partially paid', 'ชำระบางส่วน'], overdue: ['Overdue', 'เกินกำหนด'],
  long_overdue: ['Long overdue', 'เกินกำหนดนาน'], fully_paid: ['Fully paid', 'ชำระครบ']
};
const pick = ([en, th]: [string, string], thai: boolean) => thai ? th : en;
/** The status word, or '' for a status this build does not know (a missing or unknown status in a malformed or older
 * cached row renders an empty label, as the pre-R190 object lookup did, instead of failing the board). Own keys only, so
 * a name such as 'toString' is unknown too. */
export const collectionStatusText = (status: CollectionStatus, thai: boolean): string => typeof status === 'string' && Object.hasOwn(STATUS, status) ? pick(STATUS[status], thai) : '';
/** R225 B5 (UX-R225-B5-01, decision 14): a group heading shows the status in Title Case ("Long Overdue"); the status word in a
 * row stays sentence case. Display only: the status values and the Thai words are the same. */
export const collectionStatusHeading = (status: CollectionStatus, thai: boolean): string => {
  const text = collectionStatusText(status, thai);
  return thai ? text : text.replace(/(^|\s)([a-z])/g, (_, space: string, letter: string) => space + letter.toUpperCase());
};
/** A usable count is a whole number (Number.isSafeInteger): null, undefined, NaN, Infinity and fractions are not. The late
 * part also needs 1 or more; a payment count of 0 or less reads "paid today". */
const usable = (value: unknown): value is number => Number.isSafeInteger(value);
/** "N days late": how late the oldest unpaid past-due charge is (overdueDays). */
export function lateText(days: number, thai: boolean): string {
  return thai ? `ช้า ${days} วัน` : `${days} ${days === 1 ? 'day' : 'days'} late`;
}
/** R182, R190: the last-payment part of an Overdue or Long overdue tile, or '' when the row has no usable count
 * (sinceLastPaymentDays null or missing). 0 or less reads "paid today", 1 "paid yesterday"; from 2 the full form
 * "paid N days ago", or with short (every Long overdue tile, COL-LATE-02) "paid Nd ago". A borrower who never paid reads
 * "never paid", without a count. */
export function sincePaymentText(row: { sinceLastPaymentDays?: number | null; neverPaid?: boolean | null }, thai: boolean, short = false): string {
  const days = row.sinceLastPaymentDays;
  if (!usable(days)) return '';
  if (row.neverPaid) return thai ? 'ยังไม่เคยชำระ' : 'never paid';
  if (days <= 0) return thai ? 'ชำระล่าสุดวันนี้' : 'paid today';
  if (days === 1) return thai ? 'ชำระล่าสุดเมื่อวาน' : 'paid yesterday';
  if (short) return thai ? `ชำระ ${days} วันก่อน` : `paid ${days}d ago`;
  return thai ? `ชำระล่าสุด ${days} วันก่อน` : `paid ${days} days ago`;
}
/** The status line parts of a tile: for Overdue and Long overdue the status, the late part (when overdueDays is usable)
 * and the payment part (when the count is usable); the status alone for the other statuses. */
export function collectionStatusParts(row: CollectionStatusRow, thai: boolean): string[] {
  // A row that is not an object has no status: one empty part, never a failure.
  if (!row || typeof row !== 'object') return [''];
  const parts = [collectionStatusText(row.status, thai)];
  if (row.status !== 'overdue' && row.status !== 'long_overdue') return parts;
  if (usable(row.overdueDays) && row.overdueDays >= 1) parts.push(lateText(row.overdueDays, thai));
  const paid = sincePaymentText(row, thai, row.status === 'long_overdue');
  if (paid) parts.push(paid);
  return parts;
}
/** The status line as one string (the parts joined with " · "). */
export const collectionStatusLine = (row: CollectionStatusRow, thai: boolean): string => collectionStatusParts(row, thai).join(COLLECTION_STATUS_SEPARATOR);
