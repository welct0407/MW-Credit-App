// Self-contained (no relative imports) so unit tests can load it directly.
/** R225 (UX-APPLE-A11Y-01) in-app Text Size, About > Appearance: Default, Large, Larger, Largest multiply every type token in
 * tokens.css by 1, 1.15, 1.3 and 1.5. It adds to the iPhone text size setting (the root follows that on iOS), so the two
 * routes together reach 200% while pinch zoom stays blocked (zoom-guard.ts). Per device: kept in localStorage, never sent,
 * and applied before the first render like the theme mirror (theme-colour.ts). Blocked storage only loses the choice. */
export type TextSize='default'|'large'|'larger'|'largest';
export type TextSizeOption={readonly id:TextSize;readonly scale:number;readonly en:string;readonly th:string};
export const TEXT_SIZES:readonly TextSizeOption[]=Object.freeze(([
 {id:'default',scale:1,en:'Default',th:'ปกติ'},
 {id:'large',scale:1.15,en:'Large',th:'ใหญ่'},
 {id:'larger',scale:1.3,en:'Larger',th:'ใหญ่ขึ้น'},
 {id:'largest',scale:1.5,en:'Largest',th:'ใหญ่ที่สุด'},
] as TextSizeOption[]).map(option=>Object.freeze(option)));
export const TEXT_SIZE_KEY='mw-credit:text-size';
/** The custom property every type token multiplies by; absent means 1. */
export const TEXT_SCALE_VARIABLE='--text-scale';
/** Set on <html> while a size other than Default is applied. */
export const TEXT_SIZE_ATTRIBUTE='data-text-size';
export const validTextSize=(value:unknown):value is TextSize=>TEXT_SIZES.some(option=>option.id===value);
export const textScale=(size:TextSize)=>TEXT_SIZES.find(option=>option.id===size)?.scale??1;

type StorageLike={getItem(key:string):string|null;setItem(key:string,value:string):void;removeItem(key:string):void};
const browserStorage=():StorageLike|null=>{try{return globalThis.localStorage??null}catch{return null}};
/** The size chosen on this device; Default when nothing valid is stored or storage is blocked. */
export function readTextSize(storage:()=>StorageLike|null=browserStorage):TextSize{
 try{const value=storage()?.getItem(TEXT_SIZE_KEY);return validTextSize(value)?value:'default'}catch{return 'default'}
}
/** Remembers the size (Default removes the key). Invalid values are not written; storage errors are ignored. */
export function writeTextSize(size:TextSize,storage:()=>StorageLike|null=browserStorage){
 if(!validTextSize(size))return;
 try{const target=storage();if(size==='default')target?.removeItem(TEXT_SIZE_KEY);else target?.setItem(TEXT_SIZE_KEY,size)}catch{/* The choice is optional. */}
}

type RootLike={style:{setProperty(name:string,value:string):void;removeProperty(name:string):unknown};setAttribute(name:string,value:string):void;removeAttribute(name:string):void};
const documentRoot=():RootLike|null=>typeof document==='undefined'?null:document.documentElement;
/** Applies the size on the root element (CSSOM, allowed by the CSP); Default or an invalid value clears it. */
export function applyTextSize(size:unknown,root:RootLike|null=documentRoot()){
 if(!root)return;
 if(!validTextSize(size)||size==='default'){root.style.removeProperty(TEXT_SCALE_VARIABLE);root.removeAttribute(TEXT_SIZE_ATTRIBUTE);return}
 root.style.setProperty(TEXT_SCALE_VARIABLE,String(textScale(size)));
 root.setAttribute(TEXT_SIZE_ATTRIBUTE,size);
}
