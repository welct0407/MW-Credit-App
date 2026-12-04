/** R206 (owner, 4 December 2026): the BCG Matrix category of a borrower (details.bcgCategory of the borrower record;
 * services/business/bcg-category.mjs, the quadrant Metabase question 378 shows). Pure helpers for BcgBadge.tsx; the labels
 * live here, one map, so a wording change is one line (Echo BCG-UX-5: ดาวรุ่ง for Star, owner confirmation pending). */
export type BcgCategory = 'star' | 'cash_cow' | 'question_mark' | 'dog' | 'unclassified';
// R207 (owner, 4 December 2026, Echo direction A): the emoji gave way to the icons of BcgIcon.tsx; the labels are text only.
export const bcgLabels: Readonly<Record<BcgCategory, { en: string; th: string }>> = Object.freeze({
  star: { en: 'Star', th: 'ดาวรุ่ง' },
  cash_cow: { en: 'Cash Cow', th: 'วัวเงินสด' },
  question_mark: { en: 'Question Mark', th: 'เครื่องหมายคำถาม' },
  dog: { en: 'Dog', th: 'สุนัข' },
  unclassified: { en: 'Unclassified', th: 'ยังไม่จัดกลุ่ม' },
});
/** The badge of a value as read: null for anything that is not one of the five codes (null, omitted, unknown), which
 * shows nothing; else its code (the icon), its label and the accessible name. */
export function bcgBadge(value: unknown, thai: boolean): { category: BcgCategory; label: string; name: string } | null {
  if (typeof value !== 'string' || !Object.hasOwn(bcgLabels, value)) return null;
  const category = value as BcgCategory, { en, th } = bcgLabels[category], label = thai ? th : en;
  return { category, label, name: (thai ? 'กลุ่ม BCG: ' : 'BCG category: ') + label };
}
/** R206 (orchestrator, after the phase5 rebuild): a borrower record answered without the field (a write response, which
 * never reads the matrix view, or a read whose view read failed) keeps the category already known for the same borrower;
 * an explicit null (outside the cohort) or a new code replaces it. details: the record details as answered; previous:
 * the details held for the same borrower id (undefined for another borrower or none). */
export function keepBcgDetails<T>(details: T, previous: unknown): T {
  if (!details || typeof details !== 'object' || Object.hasOwn(details, 'bcgCategory')) return details;
  if (!previous || typeof previous !== 'object' || !Object.hasOwn(previous, 'bcgCategory')) return details;
  return { ...details, bcgCategory: (previous as { bcgCategory: unknown }).bcgCategory };
}
/** The same for a whole borrower record: only when the previous record is the same borrower (id). */
export function keepBcgCategory<T extends { id?: unknown; details?: unknown }>(record: T, previous: { id?: unknown; details?: unknown } | null | undefined): T {
  if (!record || !previous || previous.id !== record.id || !record.details) return record;
  const details = keepBcgDetails(record.details, previous.details);
  return details === record.details ? record : { ...record, details };
}
