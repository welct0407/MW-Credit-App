/** R206 (owner, 4 December 2026): the BCG Matrix category of a borrower (details.bcgCategory of the borrower record;
 * services/business/bcg-category.mjs, the quadrant Metabase question 378 shows). Pure helpers for BcgBadge.tsx; the labels
 * live here, one map, so a wording change is one line (Echo BCG-UX-5: ดาวรุ่ง for Star, owner confirmation pending). */
export type BcgCategory = 'star' | 'cash_cow' | 'question_mark' | 'dog' | 'unclassified';
export const bcgLabels: Readonly<Record<BcgCategory, { emoji: string; en: string; th: string }>> = Object.freeze({
  star: { emoji: '⭐', en: 'Star', th: 'ดาวรุ่ง' },
  cash_cow: { emoji: '🐄', en: 'Cash Cow', th: 'วัวเงินสด' },
  question_mark: { emoji: '❓', en: 'Question Mark', th: 'เครื่องหมายคำถาม' },
  dog: { emoji: '🐕', en: 'Dog', th: 'สุนัข' },
  unclassified: { emoji: '', en: 'Unclassified', th: 'ยังไม่จัดกลุ่ม' },
});
/** The badge of a value as read: null for anything that is not one of the five codes (null, omitted, unknown), which
 * shows nothing; else its emoji (empty for unclassified), its label and the accessible name. */
export function bcgBadge(value: unknown, thai: boolean): { emoji: string; label: string; name: string } | null {
  if (typeof value !== 'string' || !Object.hasOwn(bcgLabels, value)) return null;
  const { emoji, en, th } = bcgLabels[value as BcgCategory], label = thai ? th : en;
  return { emoji, label, name: (thai ? 'กลุ่ม BCG: ' : 'BCG category: ') + label };
}
