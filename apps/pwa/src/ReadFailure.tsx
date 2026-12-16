import { useState } from 'react';
/** status: the HTTP status of a local read failure, when the answer had one (R102: a stale cursor answers 400). */
export type ReadFailure<Code extends string = string> = { code: Code; reference?: string; status?: number };
export function responseReference(response: Response): string | undefined {
  const value = response.headers.get('X-Request-ID');
  return value && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
}
export function ErrorReference({ failure, thai }: { failure: ReadFailure | null; thai: boolean }) {
  const [copyState, setCopyState] = useState<{ reference: string; ok: boolean } | null>(null);
  if (!failure?.reference) return null;
  const reference = failure.reference;
  return <div className="read-error-reference"><span>{thai ? 'รหัสอ้างอิง' : 'Reference'}: <code>{reference}</code></span><button type="button" className="secondary-button" onClick={async () => {
    try { await navigator.clipboard.writeText(reference); setCopyState({ reference, ok: true }); }
    catch { setCopyState({ reference, ok: false }); }
  }}>{thai ? 'คัดลอกรหัสอ้างอิง' : 'Copy reference'}</button>{copyState?.reference === reference && <span role="status">{copyState.ok ? (thai ? 'คัดลอกแล้ว' : 'Copied') : (thai ? 'คัดลอกไม่สำเร็จ กรุณาเลือกรหัสเพื่อคัดลอก' : 'Could not copy. Select the reference to copy it.')}</span>}</div>;
}
/** R225 (UX-APPLE-FEEDBACK-01): a list that has not had its first answer shows grey placeholder rows (still, no shimmer) and
 * never its empty sentence. The rows are hidden from assistive technology: the header's status already says Loading. */
export function ListPlaceholder({ rows = 5 }: { rows?: number }) {
  return <div className="list-placeholder" aria-hidden="true">
    {/* biome-ignore lint/suspicious/noArrayIndexKey: identical still rows that never reorder */}
    {Array.from({ length: rows }, (_, index) => <span key={index} className="list-placeholder-row"><span /><span /></span>)}</div>;
}
/** R225 (UX-APPLE-FEEDBACK-03): a list whose read failed with nothing saved on the device says so in one place, with the next
 * step, instead of reading as an empty list. */
export function LoadFailure({ thai, title, failure = null, onRetry, busy = false }: { thai: boolean; title: string; failure?: ReadFailure | null; onRetry: () => void; busy?: boolean }) {
  return <div className="load-failure" role="alert"><h3>{title}</h3><p>{thai ? 'ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง' : 'Check the connection and try again.'}</p>
    <ErrorReference failure={failure} thai={thai} /><button type="button" className="secondary-button" disabled={busy} onClick={onRetry}>{thai ? 'ลองอีกครั้ง' : 'Try Again'}</button></div>;
}
