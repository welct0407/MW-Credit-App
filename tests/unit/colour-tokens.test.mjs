// R225 B2 (UX-APPLE-COLOR-01, COLOR-02): every colour in the stylesheets is a role token from tokens.css, the tokens have dark
// values, and the Dashboard, cost and analytics colours in components are tokens too.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../../apps/pwa/src/'+path,import.meta.url),'utf8');
const strip=text=>text.replace(/\/\*[\s\S]*?\*\//g,'');
const sheets=['style.css','live-style.css','chat/chat.css','glass.css'];
const tokens=strip(read('tokens.css'));
const declared=new Set([...sheets.map(sheet=>strip(read(sheet))),tokens].flatMap(text=>[...text.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(match=>match[1])));
const {THEME_VARIABLES}=await import('../../apps/pwa/src/theme-colour.ts');
// Set at run time on <html> or an element: the theme colour (theme-colour.ts), the Text Size (text-size.ts), the pull distance,
// the drawer and the header height.
const runtime=new Set([...THEME_VARIABLES,'--text-scale','--workspace-pull','--drawer-offset','--drawer-opacity','--live-header-height','--chat-role',/* R225 B9: the Collection swipe (collection-swipe.ts) */'--swipe-x']);

test('no colour literal in the app stylesheets: hex, colour keywords and colour functions other than translucent overlays',()=>{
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
  // Constant in both appearances by design: the bar and panel blur (not colours, R225 B6 and B7), references to other roles, fills that carry white text, the payment lights, the viewer.
 const constant=/^(--bar-filter|--glass-panel-filter|--sheet-bar-(bg|filter)|--status-(not-paid|paid)|--on-fill|--on-fill-dark|--(positive|negative|warning|info)-fill|--payment-light-.*|--media-.*)$/;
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
// R225 B6 (UX-R225-B6-07) and B7 (Liquid Glass, Echo's spec 2 and 9.1): the bar and sheet material lives in tokens.css only,
// so components read tokens. B7: bars are 70% glass (blur 18 px, saturation 180%) with a 7% tint mix where color-mix works,
// the sheet is a 90% glass panel (blur 22 px) and its bar has no material of its own; without blur support, with Increase
// Contrast and with Reduce Transparency every glass surface is opaque and unblurred.
test('R225 B7: bar and sheet material are tokens: 70% glass bars, 90% glass panel, solid under the three guards',()=>{
 const alpha=[...tokens.matchAll(/--bar-bg:\s*rgba\([^)]*,\s*([0-9.]+)\)/g)].map(match=>Number(match[1]));
 assert.equal(alpha.length,2);for(const value of alpha)assert.equal(value,0.7);
 const panel=[...tokens.matchAll(/--glass-panel:\s*rgba\([^)]*,\s*([0-9.]+)\)/g)].map(match=>Number(match[1]));
 assert.equal(panel.length,2);for(const value of panel)assert.equal(value,0.9);
 assert.match(tokens,/--bar-filter:\s*saturate\(180%\) blur\(18px\)/);assert.match(tokens,/--glass-panel-filter:\s*saturate\(170%\) blur\(22px\)/);
 assert.match(tokens,/--sheet-bg:\s*var\(--glass-panel\)/);assert.match(tokens,/--sheet-filter:\s*var\(--glass-panel-filter\)/);
 assert.match(tokens,/--sheet-bar-bg:\s*transparent/);assert.match(tokens,/--sheet-bar-filter:\s*none/);
 assert.match(tokens,/@supports \(color: color-mix\(in srgb, red 5%, blue\)\)\s*\{\s*:root, \[data-preview-theme\]\s*\{\s*--bar-bg:\s*color-mix\(in srgb, var\(--tint\) 7%, rgba\(255, 255, 255, 0\.70\)\);/);
 // The mix and the guards are also declared on the app shell, where the environment tint is set (PROD mixes its own tint).
 assert.match(tokens,/@media \(prefers-contrast: more\) \{[\s\S]*?\[data-preview-theme\] \{ --bar-bg: var\(--bar-bg-opaque\); \}/);
 const solid=/--bar-bg:\s*var\(--bar-bg-opaque\);[^}]*--bar-filter:\s*none;[^}]*--glass-panel:\s*var\(--bg-grouped\);[^}]*--glass-panel-filter:\s*none;/;
 for(const guard of ['@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))','@media (prefers-contrast: more) {','@media (prefers-reduced-transparency: reduce)']){
  const at=tokens.indexOf(guard);assert.ok(at>tokens.indexOf('@supports (color: color-mix'),guard+' follows the tint mix');assert.match(tokens.slice(at,tokens.indexOf('}',tokens.indexOf(':root',at))+1),solid,guard);
 }
 // The components only read the tokens: no blur value of their own in the bars, the top-bar buttons and the sheet bar.
 // (style.css keeps the preview shell's .mobile-nav blur, which B7 leaves alone.)
 for(const sheet of ['live-style.css','chat/chat.css','glass.css'])assert.doesNotMatch(strip(read(sheet)),/blur\(/,sheet);
 const glass=strip(read('glass.css'));
 const rule=selector=>glass.slice(glass.indexOf(selector),glass.indexOf('}',glass.indexOf(selector)));
 assert.match(rule('.live-shell .live-bottom-nav:not(#_)'),/background: var\(--bar-bg\);[^}]*backdrop-filter: var\(--bar-filter\)/);
 // The top-bar buttons sit on the top fade's solid ground: the bar fill without a blur of their own (R225 B8: the page's
 // "···" and "+" in the bar too).
 assert.match(rule('.live-shell .topbar :is(.live-menu-toggle.has-back, .live-header-refresh, .live-header-action):not(#_)'),/background: var\(--bar-bg\);[^}]*backdrop-filter: none/);
});
// R225 B7 (spec 1): content buttons have no blur, and nothing inside a list row carries a backdrop-filter, filter or mask
// other than the pressed brightness of a prominent button.
test('R225 B7: real blur only on the floating layers; glass.css reads the bar and panel filters only',()=>{
 const glass=strip(read('glass.css'));
 for(const match of glass.matchAll(/backdrop-filter:\s*([^;}]+)/g))assert.match(match[1].trim(),/^(var\(--(bar|sheet|glass-panel)-filter\)|none)$/,match[0]);
 assert.doesNotMatch(glass,/mask(-image)?:/);
});
// R225 B7 (Echo, deviation 5): only the dark text and icon tint of DEV moves (#e8710a to #ea7f22, 4.5:1 on the dark glass
// fill composited on the cell, #333337); the environment fill, the primary button fill, the manifest theme colour and the
// offline page stay #e8710a, so the owner still tells DEV from PROD by the icon and the bar colour.
test('R225 B7: the environment dark tints read 4.5:1 on the dark glass fill; the DEV fill and manifest colour stay #e8710a',()=>{
 const env=selector=>{const start=tokens.indexOf(selector+' {');return Object.fromEntries([...tokens.slice(start,tokens.indexOf('}',start)).matchAll(/(--env-[a-z-]+):\s*(#[0-9a-f]{6});/g)].map(m=>[m[1],m[2]]))};
 const dev=env(':root, [data-preview-theme]'),prod=env('[data-preview-theme="prod"]');
 assert.equal(dev['--env-tint-d'],'#ea7f22');assert.equal(dev['--env-fill'],'#e8710a');assert.equal(dev['--env-tint-fill'],'#e8710a');
 for(const [name,tint] of [['DEV',dev['--env-tint-d']],['PROD',prod['--env-tint-d']]])assert.ok(ratio(tint,'#333337')>=4.5,name+' '+tint+' on #333337: '+ratio(tint,'#333337').toFixed(2));
 const vite=readFileSync(new URL('../../vite.config.ts',import.meta.url),'utf8');
 assert.match(vite,/theme_color: mode==='live-prod'\?'#d81b60':'#e8710a'/);
 assert.match(read('../pwa/offline.html'),/content="#e8710a"/);
});
// R225 B8 (UX-R225-B8-01, Will: "blue for groups"): the Instagram group chat button is its own fixed blue again (as up to R224),
// like the DM pink: on a 10% fill of itself in light (16% in dark) it reads 4.5:1 on the cells and grouped grounds; only the four
// chat placements read it (the small chat mark and the rest stay in the tint).
test('R225 B8: the group chat blue and its fill are tokens, 4.5:1 on its own fill light and dark, read by the chat buttons only',()=>{
 const lightStart=tokens.indexOf(':root {\n  color-scheme'),darkStart=tokens.indexOf(':root {',tokens.indexOf('@media (prefers-color-scheme: dark)'));
 const light=roles(lightStart),dark=roles(darkStart);
 assert.equal(light['--chat-group'],'#0b57d0');assert.equal(dark['--chat-group'],'#6cb0ff');
 const channels=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
 for(const [start,colour,alpha,surfaces] of [[lightStart,light['--chat-group'],0.10,['#ffffff','#f2f2f7']],[darkStart,dark['--chat-group'],0.16,['#1c1c1e','#2c2c2e']]]){
  const fill=tokens.slice(start,tokens.indexOf('}',start)).match(/--chat-group-fill:\s*rgba\((\d+), (\d+), (\d+), ([0-9.]+)\);/);
  assert.ok(fill,colour+' fill declared');assert.deepEqual(fill.slice(1,4).map(Number),channels(colour),'the fill is the button colour');assert.equal(Number(fill[4]),alpha);
  for(const surface of surfaces){
   const under=channels(surface),mixed='#'+channels(colour).map((c,i)=>Math.round(under[i]*(1-alpha)+c*alpha).toString(16).padStart(2,'0')).join('');
   assert.ok(ratio(colour,mixed)>=4.5,colour+' on its fill over '+surface+': '+ratio(colour,mixed).toFixed(2));
  }
 }
 const glass=strip(read('glass.css')),chat='.live-shell :is(.collection-tile-chat, .borrower-tile-chat, .borrower-detail-chat, .payment-context .collection-header-chat):not(#_)';
 const rule=glass.slice(glass.indexOf(chat),glass.indexOf('}',glass.indexOf(chat)));
 assert.match(rule,/--chat-fill: var\(--chat-group-fill\);[^}]*color: var\(--chat-group\);/);
 for(const sheet of sheets)assert.equal((strip(read(sheet)).match(/var\(--chat-group(-fill)?\)/g)??[]).length,sheet==='glass.css'?2:0,sheet+' reads the group chat colour');
});
