import {Icon,type IconName} from './Icon';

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
export function ListLead({name,icon,tone}:{name?:string|null;icon?:IconName;tone?:string}){
 const extra=tone?' list-lead-'+tone:'';
 return icon?<span className={'list-lead list-lead-icon'+extra} aria-hidden="true"><Icon name={icon}/></span>
  :<span className={'list-lead list-lead-initial'+extra} data-initial={initialOf(name)} aria-hidden="true"/>;
}
