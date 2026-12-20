import {Icon,type IconName} from './Icon';
import {avatarPhotoFailed,useAvatarPhoto} from './avatar-photos';
import type {CommandAccess} from './SelectedCharges';

/** R225 B9: the initial a person's row shows: the first Latin letter of the name (the English part of "ผู้กู้ 1 - Nok"
 * style names), else its first letter or digit, else "?". Upper case. */
export function initialOf(name:string|null|undefined){
 const text=(name??'').trim();
 const latin=text.match(/[A-Za-z]/);
 if(latin)return latin[0].toUpperCase();
 const any=text.match(/[\p{L}\p{N}]/u);
 return any?any[0].toUpperCase():'?';
}

/** R225 B9: the 36 px leading element of a list row. A person gets a neutral circle with the initial (drawn by CSS from
 * data-initial, so the row's text and accessible name are unchanged); a record gets an icon tile. Decorative only. */
// R226 B11: photo (a blob URL, BorrowerLead below) covers the circle; the initial stays under it.
export function ListLead({name,icon,tone,photo}:{name?:string|null;icon?:IconName;tone?:string;photo?:string|null}){
 const extra=tone?' list-lead-'+tone:'';
 return icon?<span className={'list-lead list-lead-icon'+extra} aria-hidden="true"><Icon name={icon}/></span>
  :<span className={'list-lead list-lead-initial'+extra+(photo?' list-lead-photo':'')} data-initial={initialOf(name)} aria-hidden="true">{photo&&/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: onError is the image's decode failure (back to the initial), not a user interaction */<img src={photo} alt="" decoding="async" draggable={false} onError={()=>avatarPhotoFailed(photo)}/>}</span>;
}
/** R226 B11: a borrower's leading circle: the primary Instagram account's photo when the row carries avatarVersion and it
 * has been read (avatar-photos.ts), else the initial. */
export function BorrowerLead({access,id,version,name,tone}:{access?:CommandAccess|null;id?:string|null;version?:unknown;name?:string|null;tone?:string}){
 return <ListLead name={name} tone={tone} photo={useAvatarPhoto(access,id,version)}/>;
}
