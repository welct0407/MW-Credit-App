import type React from 'react';
/** R210 (Echo AIM-08, AIM-09): a two-state switch, a native button with role="switch" and aria-checked. Its name comes from
 * the caller: aria-labelledby (a form label's text) or aria-label (a table cell). The track (51x31) is centred in a hit
 * area of at least 44x44 (live-style.css .switch); busy shows a small spinner in the thumb. */
export function Switch({checked,busy=false,onChange,className,...props}:Omit<React.ButtonHTMLAttributes<HTMLButtonElement>,'onChange'|'type'|'role'>&{checked:boolean;busy?:boolean;onChange:(next:boolean)=>void}){
 return <button {...props} type="button" role="switch" aria-checked={checked} className={'switch'+(className?' '+className:'')} onClick={event=>{props.onClick?.(event);if(!event.defaultPrevented&&!props.disabled)onChange(!checked)}}><span className="switch-track" aria-hidden="true"><span className="switch-thumb">{busy&&<span className="switch-spinner"/>}</span></span></button>;
}
