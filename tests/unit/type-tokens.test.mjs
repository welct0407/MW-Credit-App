// R225 (UX-APPLE-TYPE-02, A11Y-01): one type scale. Every font-size in the three app stylesheets is a type token from
// tokens.css (so the iPhone text size and the in-app Text Size reach all text), the tokens are Apple's iOS sizes over a
// 17px root multiplied by --text-scale, and the system font is the only family.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=path=>readFileSync(new URL('../../apps/pwa/src/'+path,import.meta.url),'utf8');
const sheets=['style.css','live-style.css','chat/chat.css','glass.css'];
const tokens=source('tokens.css');
const declared=new Map([...tokens.matchAll(/(--type-[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(match=>[match[1],match[2].trim()]));

test('the tokens: Apple iOS sizes in rem of a 17px root (px / 17), each multiplied by the text scale',()=>{
 const sizes={'large-title':34,title1:28,title2:22,title3:20,headline:17,body:17,callout:16,subhead:15,footnote:13,caption1:12,caption2:11};
 const bars={'--type-tab-label':'calc(12rem / 17)','--type-tab-label-narrow':'calc(11rem / 17)','--type-sidebar-label':'calc(17rem / 17 * min(var(--text-scale, 1), 1.3))','--type-bar-title':'calc(17rem / 17)','--type-bar-status':'calc(13rem / 17)'};
 assert.deepEqual([...declared.keys()].sort(),[...Object.keys(sizes).map(name=>'--type-'+name),...Object.keys(bars)].sort());
 // UX-R225-B1-01/03: the tab bar label ignores the in-app Text Size; sidebar labels stop at 1.3x. UX-R225-B3-04: so do the bar
 // title and the header's "Updated" line.
 for(const [name,value] of Object.entries(bars))assert.equal(declared.get(name),value,name);
 for(const [name,px] of Object.entries(sizes)){
  const value=declared.get('--type-'+name);
  assert.equal(/^calc\((\d+)rem \/ 17 \* /.exec(value)?.[1],String(px),name+': '+value);
  assert.match(value,name==='large-title'?/\* min\(var\(--text-scale, 1\), 1\.3\)\)$/:/\* var\(--text-scale, 1\)\)$/,name);
 }
 assert.match(tokens,/:root \{\s*font-size: 106\.25%;/,'17px root at the default browser size');
 assert.match(tokens,/@supports \(font: -apple-system-body\) and \(-webkit-touch-callout: none\) \{[^}]*:root \{ font: -apple-system-body; \}/,'iOS root follows the system text size');
});

test('every font-size in the app stylesheets is a type token (no px, rem, em or old --text- variables)',()=>{
 for(const sheet of sheets){
  const css=source(sheet).replace(/\/\*[\s\S]*?\*\//g,'');
  const values=[...css.matchAll(/font-size\s*:\s*([^;}]+)/g)].map(match=>match[1].replace(/\s*!important$/,'').trim());
  assert.ok(values.length>0,sheet);
  for(const value of values){
   const token=/^var\((--type-[a-z0-9-]+)\)$/.exec(value)?.[1];
   assert.ok(token?declared.has(token):value==='inherit',sheet+': font-size '+value);
  }
  assert.doesNotMatch(css,/\bfont\s*:[^;}]*\d(px|rem)/,sheet+': no font shorthand with a fixed size');
  assert.doesNotMatch(css,/--text-(meta|body|section|subsection)/,sheet+': the old size variables are gone');
 }
});

test('one typeface: the system font stack on :root, no other family but monospace for codes',()=>{
 const style=source('style.css');
 assert.match(style,/font-family: -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,"Noto Sans Thai",sans-serif;/);
 // No system-ui: on Linux it is DejaVu Sans, far wider than the Apple faces the layout is checked for.
 assert.doesNotMatch(style.replace(/\/\*[\s\S]*?\*\//g,''),/system-ui/);
 for(const sheet of sheets){
  const families=[...source(sheet).matchAll(/font-family\s*:\s*([^;}]+)/g)].map(match=>match[1].trim());
  for(const family of families)assert.ok(family.startsWith('-apple-system')||family==='inherit'||family==='monospace',sheet+': '+family);
 }
});

test('tokens.css is imported before the other stylesheets in both entries',()=>{
 for(const entry of ['main.tsx','live-main.tsx']){
  const text=source(entry),tokensAt=text.indexOf("import './tokens.css';"),styleAt=text.indexOf("import './style.css';");
  assert.ok(tokensAt>0&&tokensAt<styleAt,entry);
  assert.ok(text.indexOf('applyTextSize(readTextSize());')<text.indexOf('createRoot('),entry+': Text Size before the first render');
 }
});
