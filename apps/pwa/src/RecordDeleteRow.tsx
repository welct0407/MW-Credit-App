import type React from 'react';
import {useId} from 'react';
/**
 * R225 B9 (Echo's button spec P2; owner: Delete at the bottom on every width, its label naming the record): a record's Delete
 * is the last thing on its page, a centred red text row in its own inset group. The page's own handler runs, so its existing
 * confirm follows; a disabled row shows its reason as a footnote under the group.
 */
export function RecordDeleteRow({label,title,disabled,reason,onClick,...rest}:{label:string;title?:string;disabled?:boolean;reason?:string|null;onClick:React.MouseEventHandler<HTMLButtonElement>}&Pick<React.ButtonHTMLAttributes<HTMLButtonElement>,'aria-describedby'>){
 const id=useId(),note=disabled&&reason?reason:null,described=[rest['aria-describedby'],note?id:null].filter(Boolean).join(' ')||undefined;
 return <div className="record-delete-row"><button type="button" className="record-delete-button" aria-describedby={described} title={title??label} disabled={disabled} onClick={onClick}>{label}</button>{note&&<p className="record-delete-reason" id={id}>{note}</p>}</div>;
}
