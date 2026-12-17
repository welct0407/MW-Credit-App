// R225 B2 (UX-APPLE-COLOR-01, COLOR-02): every colour in the stylesheets is a role token from tokens.css, the tokens have dark
// values, and the Dashboard, cost and analytics colours in components are tokens too.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../../apps/pwa/src/'+path,import.meta.url),'utf8');
const strip=text=>text.replace(/\/\*[\s\S]*?\*\//g,'');
const sheets=['style.css','live-style.css','chat/chat.css'];
const tokens=strip(read('tokens.css'));
const declared=new Set([...sheets.map(sheet=>strip(read(sheet))),tokens].flatMap(text=>[...text.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(match=>match[1])));
const {THEME_VARIABLES}=await import('../../apps/pwa/src/theme-colour.ts');
// Set at run time on <html> or an element: the theme colour (theme-colour.ts), the Text Size (text-size.ts), the pull distance,
// the drawer and the header height.
const runtime=new Set([...THEME_VARIABLES,'--text-scale','--workspace-pull','--drawer-offset','--drawer-opacity','--live-header-height','--chat-role']);

test('no colour literal in the three stylesheets: hex, colour keywords and colour functions other than translucent overlays',()=>{
 for(const sheet of sheets){
  const text=strip(read(sheet));
  assert.deepEqual(text.match(/#[0-9a-fA-F]{3,8}\b/g),null,sheet+' hex colours');
  for(const match of text.matchAll(/([-a-z]+)\s*:\s*([^;{}]+)/g)){
   if(match[1].startsWith('--')||/^(transition|animation|white-space|will-change)/.test(match[1]))continue;
   assert.doesNotMatch(match[2],/(^|[\s,(])(white|black|red|green|blue|gray|grey|orange|purple)(?![-\w])/,sheet+' '+match[0]);
  }
 }
});

test('every custom property a stylesheet reads is declared in tokens.css or a stylesheet, or set at run time',()=>{
 for(const sheet of [...sheets,'tokens.css']){
  for(const match of strip(read(sheet)).matchAll(/var\((--[a-z0-9-]+)/g))assert.ok(declared.has(match[1])||runtime.has(match[1]),sheet+' reads '+match[1]);
 }
});

test('tokens.css: colour-scheme light dark on the root, a dark value for each appearance-dependent role, Increase Contrast',()=>{
 assert.match(tokens,/:root \{[^}]*color-scheme: light dark;/);
 const block=(start)=>tokens.slice(start,tokens.indexOf('}',start));
 const light=block(tokens.indexOf(':root {\n  color-scheme')),dark=block(tokens.indexOf(':root {',tokens.indexOf('@media (prefers-color-scheme: dark)')));
 const names=text=>[...text.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map(match=>[match[1],match[2].trim()]);
 const darkNames=new Set(names(dark).map(([name])=>name));
 // Constant in both appearances by design: the bar blur (not a colour, R225 B6), references to other roles, fills that carry white text, the payment lights, the viewer.
 const constant=/^(--bar-filter|--status-(not-paid|paid)|--on-fill|--on-fill-dark|--(positive|negative|warning|info)-fill|--payment-light-.*|--media-.*)$/;
 for(const [name,value] of names(light)){if(constant.test(name)||value.startsWith('var('))continue;assert.ok(darkNames.has(name),name+' has a dark value')}
 assert.match(tokens,/@media \(prefers-color-scheme: dark\) \{[\s\S]*--tint: var\(--tint-d, var\(--env-tint-d\)\);/);
 assert.match(tokens,/@media \(prefers-contrast: more\) \{\s*:root \{[^}]*--label-secondary: var\(--label\);/);
});

test('Dashboard, cost tones and analytics use role tokens, not hex colours (UX-APPLE-COLOR-04)',()=>{
 for(const file of ['Dashboard.tsx','display-money.ts','ManagementAnalytics.tsx','CashWorkspace.tsx','ManagementWorkspace.tsx']){
  const code=read(file).replace(/\/\/.*$/gm,'').replace(/\/\*[\s\S]*?\*\//g,'');
  assert.deepEqual(code.match(/['"`]#[0-9a-fA-F]{3,8}\b|['"]green['"]/g),null,file);
 }
});

// Echo's B2 review (UX-R225-B2-01, -02, -06): text roles reach 4.5:1 and control edges 3:1 on both dark cells; dark warning is
// apart from Partially Paid; input, textarea and select borders read the control edge, not the hairline separator.
const lum=hex=>{const [r,g,b]=[1,3,5].map(i=>{const c=Number.parseInt(hex.slice(i,i+2),16)/255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4});return 0.2126*r+0.7152*g+0.0722*b};
const ratio=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
const roles=start=>Object.fromEntries([...tokens.slice(start,tokens.indexOf('}',start)).matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map(m=>[m[1],m[2]]));
test('dark roles: text 4.5:1 and control edges 3:1 on #1c1c1e and #2c2c2e; warning apart from Partially Paid; light warning unchanged',()=>{
 const light=roles(tokens.indexOf(':root {\n  color-scheme')),dark=roles(tokens.indexOf(':root {',tokens.indexOf('@media (prefers-color-scheme: dark)')));
 for(const surface of ['#1c1c1e','#2c2c2e']){
  for(const name of ['--label-secondary','--label-tertiary','--positive','--negative','--warning','--info','--status-partial','--status-overdue','--status-long-overdue'])assert.ok(ratio(dark[name],surface)>=4.5,name+' '+dark[name]+' on '+surface+' '+ratio(dark[name],surface).toFixed(2));
  assert.ok(ratio(dark['--control-edge'],surface)>=3,'--control-edge on '+surface);
 }
 for(const surface of ['#ffffff','#f2f2f7'])assert.ok(ratio(light['--control-edge'],surface)>=3,'light --control-edge on '+surface);
 assert.notEqual(dark['--warning'],dark['--status-partial']);assert.equal(light['--warning'],'#8a4b00');
});
// R225 B5 owner feedback (Echo's R224 comparison): profit, status counts, row remaining and collected amounts are text in these
// roles again, so each reaches 4.5:1 on the light cells too (the dark cells are above).
test('light text roles: 4.5:1 on #ffffff and #f2f2f7 for the signal and status colours',()=>{
 const light=roles(tokens.indexOf(':root {\n  color-scheme'));
 for(const surface of ['#ffffff','#f2f2f7'])for(const name of ['--positive','--negative','--status-partial','--status-overdue','--status-long-overdue'])assert.ok(ratio(light[name],surface)>=4.5,name+' '+light[name]+' on '+surface+' '+ratio(light[name],surface).toFixed(2));
});

// R225 B5 (owner, Will): above 100% the Dashboard bar fills the track and the part after the 100% tick is the recovery tone, a
// lighter positive that stays 3:1 against the track (--fill-muted) in light and dark and is not the positive colour itself.
test('recovery tone: 3:1 against the bar track light and dark, and apart from --positive',()=>{
 const light=roles(tokens.indexOf(':root {\n  color-scheme')),dark=roles(tokens.indexOf(':root {',tokens.indexOf('@media (prefers-color-scheme: dark)')));
 for(const [mode,set] of [['light',light],['dark',dark]]){
  assert.ok(set['--positive-recovery'],mode+' --positive-recovery');
  assert.ok(ratio(set['--positive-recovery'],set['--fill-muted'])>=3,mode+' recovery on track '+ratio(set['--positive-recovery'],set['--fill-muted']).toFixed(2));
  assert.notEqual(set['--positive-recovery'],set['--positive'],mode);
 }
});

test('fields: the live input and textarea rule and the read-only selects use --control-edge for their border',()=>{
 const live=strip(read('live-style.css')),style=strip(read('style.css'));
 assert.match(live,/textarea\)\)\{border:1px solid var\(--control-edge\)/);
 for(const selector of ['.filters select','.access-simulator select'])assert.match(style,new RegExp(selector.replace('.','\\.')+'\\s*\\{[^}]*border: 1px solid var\\(--control-edge\\)'),selector);
});
test('R225 B6: during a push or Back the live page is opaque and sits between the leaving page\'s copy and the bars',()=>{
 // A transparent page let the old screen's text show under the new one for the whole motion (owner, installed iPhone).
 const css=strip(read('live-style.css')).replace(/\s+/g,'');
 assert.match(css,/:root\[data-nav-motion\]\.live-shellmain\{position:relative;z-index:35;background:var\(--bg-grouped\)\}/);
 assert.doesNotMatch(css,/view-transition/);
});
// R225 B6 (UX-R225-B6-07): the bar and sheet material lives in tokens.css only (fill 85 to 90% with blur and saturation, an
// opaque fill where blur is unsupported and with Increase Contrast), so a later material replaces it without touching components.
test('R225 B6: bar and sheet material are tokens: 85 to 90% fill with blur, opaque without blur support or with Increase Contrast',()=>{
 const alpha=[...tokens.matchAll(/--bar-bg:\s*rgba\([^)]*,\s*([0-9.]+)\)/g)].map(match=>Number(match[1]));
 assert.equal(alpha.length,2);for(const value of alpha)assert.ok(value>=0.85&&value<=0.9,String(value));
 assert.match(tokens,/--bar-filter:\s*saturate\(180%\) blur\(20px\)/);assert.match(tokens,/--sheet-bar-bg:\s*var\(--bar-bg\)/);assert.match(tokens,/--sheet-bar-filter:\s*var\(--bar-filter\)/);
 assert.match(tokens,/@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)\s*\{\s*:root\s*\{\s*--bar-bg:\s*var\(--bar-bg-opaque\);\s*--bar-filter:\s*none;/);
 assert.match(tokens,/@media \(prefers-contrast: more\)\s*\{\s*:root\s*\{[^}]*--bar-filter:\s*none;/);
 // The components only read the tokens: no blur value of their own in the live bars and the sheet bar.
 const live=strip(read('live-style.css')),legacy=strip(read('style.css'));
 for(const [sheet,selector] of [[live,'.live-bottom-nav { position: fixed'],[live,'.sheet-bar { box-sizing'],[legacy,'.topbar { border-top']]){const rule=sheet.slice(sheet.indexOf(selector),sheet.indexOf('}',sheet.indexOf(selector)));assert.match(rule,/backdrop-filter: var\(--(?:sheet-)?bar-filter\)/,selector);assert.doesNotMatch(rule,/blur\(/,selector)}
});
