// Self-contained (no relative imports) so unit tests can load it directly.
/** V169 per-account theme colour (owner decisions of 16 December 2026). The partner's colour X fills the header and the
 * bottom navigation, tints the section and group heading fills and drives the accent family; null is "Environment colour",
 * today's look exactly (every variable is removed and the stylesheet fallbacks apply). The environment stays visible: the
 * theme-color meta (usePwa.ts), the header's environment border and the DEV tag do not use these variables.
 * The colour is applied as inline custom properties on <html> (CSSOM: the CSP forbids inline scripts, not this), and a
 * per-account localStorage mirror lets the next start paint it before the first render; blocked storage only loses the mirror. */
export type ThemePreset={readonly id:string;readonly en:string;readonly th:string;readonly hex:string};
export const THEME_PRESETS:readonly ThemePreset[]=Object.freeze([
 {id:'blue',en:'Blue',th:'น้ำเงิน',hex:'#0b57d0'},
 {id:'navy',en:'Navy',th:'กรมท่า',hex:'#1f3a70'},
 {id:'indigo',en:'Indigo',th:'คราม',hex:'#3f51b5'},
 {id:'teal',en:'Teal',th:'เขียวน้ำทะเล',hex:'#0b6e78'},
 {id:'violet',en:'Violet',th:'ม่วง',hex:'#5b3cc4'},
 {id:'plum',en:'Plum',th:'ม่วงเปลือกมังคุด',hex:'#7a3b7d'},
 {id:'slate',en:'Slate',th:'เทาอมฟ้า',hex:'#3c4a5c'},
 {id:'charcoal',en:'Charcoal',th:'เทาเข้ม',hex:'#303030'},
].map(preset=>Object.freeze(preset)));
/** The stored and sent form: lowercase #rrggbb (the V169 column CHECK and the preference contract). */
export const THEME_PATTERN=/^#[0-9a-f]{6}$/;
export const THEME_VARIABLES=['--theme-fill','--theme-on-fill','--accent','--accent-soft','--accent-strong','--theme-section-fill','--theme-group-fill','--theme-strip-separator'] as const;
export type ThemeVariables=Record<typeof THEME_VARIABLES[number],string>;
/** Set on <html> while a colour is applied; the stylesheet shows the environment border on the filled header with it. */
export const THEME_ATTRIBUTE='data-theme-colour';
const DARK_TEXT='#202124',BLACK='#000000',LIGHT_TEXT='#ffffff',MINIMUM=4.5;

export const validThemeColour=(value:unknown):value is string=>typeof value==='string'&&THEME_PATTERN.test(value);
/** A typed custom colour: surrounding spaces and the leading # are optional and letters may be upper case; the result is the
 * lowercase #rrggbb, or null when the text is not six hex digits. */
export function normalizeThemeColour(text:string):string|null{
 const value=text.trim().toLowerCase(),hex=value.startsWith('#')?value:'#'+value;
 return THEME_PATTERN.test(hex)?hex:null;
}

type Rgb=[number,number,number];
const rgb=(hex:string):Rgb=>[1,3,5].map(i=>Number.parseInt(hex.slice(i,i+2),16)) as Rgb;
const toHex=(value:Rgb)=>'#'+value.map(channel=>Math.round(Math.min(255,Math.max(0,channel))).toString(16).padStart(2,'0')).join('');
/** share of a in b, per channel (share 1 is a). */
const mix=(a:string,b:string,share:number)=>{const x=rgb(a),y=rgb(b);return toHex([0,1,2].map(i=>x[i]*share+y[i]*(1-share)) as Rgb)};
const linear=(channel:number)=>{const c=channel/255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4};
/** WCAG 2 relative luminance and contrast ratio. */
export const luminance=(hex:string)=>{const [r,g,b]=rgb(hex).map(linear);return 0.2126*r+0.7152*g+0.0722*b};
export function contrastRatio(a:string,b:string){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)}

/** The variables for colour X: the fill is X; text on it is white when white reaches 4.5:1, else the near-black #202124 when
 * it reaches 4.5:1, else whichever of white and black contrasts more (at least about 4.58:1 for every colour); the soft accent
 * is 10% X in white; the accent is X darkened in 10% steps until it reaches 4.5:1 on the soft tint; the strong accent is the
 * accent with 35% black; the section and group heading fills are 16% and 8% X in white; with dark header text (a light fill)
 * a 1px separator in that text colour sets the environment strip off the fill, otherwise the separator is transparent. */
const onFill=(hex:string)=>{const white=contrastRatio(LIGHT_TEXT,hex);if(white>=MINIMUM)return LIGHT_TEXT;if(contrastRatio(DARK_TEXT,hex)>=MINIMUM)return DARK_TEXT;return contrastRatio(BLACK,hex)>white?BLACK:LIGHT_TEXT};
export function deriveTheme(hex:string):ThemeVariables{
 if(!validThemeColour(hex))throw Error('invalid_theme_colour');
 const soft=mix(hex,'#ffffff',0.1);
 let accent=hex;for(let step=1;step<=10&&contrastRatio(accent,soft)<MINIMUM;step++)accent=mix(hex,'#000000',1-step/10);
 const text=onFill(hex);
 return {
  '--theme-fill':hex,
  '--theme-on-fill':text,
  '--accent':accent,
  '--accent-soft':soft,
  '--accent-strong':mix(accent,'#000000',0.65),
  '--theme-section-fill':mix(hex,'#ffffff',0.16),
  '--theme-group-fill':mix(hex,'#ffffff',0.08),
  '--theme-strip-separator':text===LIGHT_TEXT?'transparent':text,
 };
}

type RootLike={style:{setProperty(name:string,value:string):void;removeProperty(name:string):unknown};setAttribute(name:string,value:string):void;removeAttribute(name:string):void};
const documentRoot=():RootLike|null=>typeof document==='undefined'?null:document.documentElement;
/** Applies colour X (or clears every variable for null or an invalid value) on the root element. */
export function applyThemeColour(hex:string|null,root:RootLike|null=documentRoot()){
 if(!root)return;
 if(!validThemeColour(hex)){for(const name of THEME_VARIABLES)root.style.removeProperty(name);root.removeAttribute(THEME_ATTRIBUTE);return}
 for(const [name,value] of Object.entries(deriveTheme(hex)))root.style.setProperty(name,value);
 root.setAttribute(THEME_ATTRIBUTE,hex);
}

type StorageLike={getItem(key:string):string|null;setItem(key:string,value:string):void;removeItem(key:string):void};
const browserStorage=():StorageLike|null=>{try{return globalThis.localStorage??null}catch{return null}};
export const themeMirrorKey=(uid:string)=>'mw-credit:theme:'+uid;
/** The colour last applied for this account on this device: a valid colour, null (the environment colour, or nothing saved)
 * or null on any doubt. */
export function readThemeMirror(uid:string,storage:()=>StorageLike|null=browserStorage):string|null{
 if(typeof uid!=='string'||!uid)return null;
 try{const value=storage()?.getItem(themeMirrorKey(uid));return validThemeColour(value)?value:null}catch{return null}
}
/** Remembers colour X for the account (null removes the key). Invalid values are not written; storage errors are ignored. */
export function writeThemeMirror(uid:string,hex:string|null,storage:()=>StorageLike|null=browserStorage){
 if(typeof uid!=='string'||!uid||(hex!==null&&!validThemeColour(hex)))return;
 try{const target=storage();if(hex===null)target?.removeItem(themeMirrorKey(uid));else target?.setItem(themeMirrorKey(uid),hex)}catch{/* The mirror is optional. */}
}
