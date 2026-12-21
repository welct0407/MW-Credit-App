// V169 per-account theme colour (R225 B2: both appearances from one pure derivation): the derived variables, the presets' contrast, applying and clearing on the root element,
// and the per-account localStorage mirror (injectable storage, as startup-timing.ts; blocked storage is safe).
import test from 'node:test';
import assert from 'node:assert/strict';
const {THEME_PRESETS,THEME_VARIABLES,THEME_ATTRIBUTE,LIGHT_SURFACES,DARK_SURFACES,GLASS_SURFACES,deriveTheme,contrastRatio,applyThemeColour,normalizeThemeColour,validThemeColour,readThemeMirror,writeThemeMirror,themeMirrorKey,barColour,environmentBarColour,ENVIRONMENT_BAR_COLOURS,BAR_ENVIRONMENT_ATTRIBUTE}=await import('../../apps/pwa/src/theme-colour.ts');

const memory=()=>{const values=new Map();return {values,getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>{values.set(key,String(value))},removeItem:key=>{values.delete(key)}}};
const root=()=>{const style=new Map(),attributes=new Map();return {style:{setProperty:(name,value)=>style.set(name,value),removeProperty:name=>style.delete(name)},setAttribute:(name,value)=>attributes.set(name,value),removeAttribute:name=>attributes.delete(name),values:style,attributes}};

test('R225 B7: the glass surfaces are the clear glass fill composited on the cell, light and dark',()=>{
 const over=(alpha,ground)=>'#'+[118,118,128].map((c,i)=>Math.round(c*alpha+Number.parseInt(ground.slice(1+2*i,3+2*i),16)*(1-alpha)).toString(16).padStart(2,'0')).join('');
 assert.deepEqual(GLASS_SURFACES,{light:over(0.12,'#ffffff'),dark:over(0.26,'#1c1c1e')});assert.deepEqual(GLASS_SURFACES,{light:LIGHT_GLASS,dark:DARK_GLASS});
});

test('presets: eight named colours in English and Thai, lowercase hex, the owner order',()=>{
 assert.deepEqual(THEME_PRESETS.map(p=>[p.en,p.th,p.hex]),[['Blue','น้ำเงิน','#0b57d0'],['Navy','กรมท่า','#1f3a70'],['Indigo','คราม','#3f51b5'],['Teal','เขียวน้ำทะเล','#0b6e78'],['Violet','ม่วง','#5b3cc4'],['Plum','ม่วงเปลือกมังคุด','#7a3b7d'],['Slate','เทาอมฟ้า','#3c4a5c'],['Charcoal','เทาเข้ม','#303030']]);
 assert.ok(Object.isFrozen(THEME_PRESETS)&&THEME_PRESETS.every(Object.isFrozen));
});

// R225 B2: the harder surface of each appearance for text, and every surface of it for the 3:1 button edge.
const LIGHT_HARD='#f2f2f7',DARK_HARD='#2c2c2e';
// R225 B7: and the glass button fill a secondary button's tint label sits on (rgba(118,118,128,.12) on white, .26 on #1c1c1e).
const LIGHT_GLASS='#efeff0',DARK_GLASS='#333337';
const mixOver=(hex,ground,share)=>'#'+[1,3,5].map(i=>{const c=Number.parseInt(hex.slice(i,i+2),16),g=Number.parseInt(ground.slice(i,i+2),16);return Math.round(c*share+g*(1-share)).toString(16).padStart(2,'0')}).join('');
const steps=(hex,target)=>Array.from({length:11},(_,k)=>'#'+[1,3,5].map(i=>{const c=Number.parseInt(hex.slice(i,i+2),16),t=target==='#ffffff'?255:0;const share=1-k/10;return Math.round(c*share+t*(1-share)).toString(16).padStart(2,'0')}).join(''));
/** The rules every derivation must keep, for any colour. */
function holds(hex){
 const v=deriveTheme(hex);
 assert.equal(v['--tint-fill'],hex,hex+' fill');
 assert.ok(contrastRatio(v['--tint-on-fill'],hex)>=4.5,hex+' label on the fill');
 for(const surface of ['#ffffff',LIGHT_HARD,LIGHT_GLASS])assert.ok(contrastRatio(v['--tint-l'],surface)>=4.5,hex+' light tint on '+surface+' '+contrastRatio(v['--tint-l'],surface).toFixed(2));
 for(const surface of ['#1c1c1e',DARK_HARD,DARK_GLASS])assert.ok(contrastRatio(v['--tint-d'],surface)>=4.5,hex+' dark tint on '+surface+' '+contrastRatio(v['--tint-d'],surface).toFixed(2));
 // The edge is drawn exactly when the fill is under 3:1 on a surface of that appearance, in the tint of that appearance.
 const lightEdge=LIGHT_SURFACES.some(surface=>contrastRatio(hex,surface)<3),darkEdge=DARK_SURFACES.some(surface=>contrastRatio(hex,surface)<3);
 assert.equal(v['--tint-edge-l'],lightEdge?v['--tint-l']:'transparent',hex+' light edge');assert.equal(v['--tint-edge-d'],darkEdge?v['--tint-d']:'transparent',hex+' dark edge');
 // UX-R225-B2-05: the soft backgrounds are 10% X in white and 10% X over the dark cell, and the tint reads on its own soft in both.
 assert.equal(v['--tint-soft-l'],steps(hex,'#ffffff')[9],hex+' soft light');assert.equal(v['--tint-soft-d'],mixOver(hex,'#1c1c1e',0.1),hex+' soft dark');
 assert.ok(contrastRatio(v['--tint-l'],v['--tint-soft-l'])>=4.5,hex+' light tint on its soft '+contrastRatio(v['--tint-l'],v['--tint-soft-l']).toFixed(2));
 assert.ok(contrastRatio(v['--tint-d'],v['--tint-soft-d'])>=4.5,hex+' dark tint on its soft '+contrastRatio(v['--tint-d'],v['--tint-soft-d']).toFixed(2));
 // The text grade is the first 10% step toward black (light) or white (dark) that reaches 4.5:1 on the harder surface and on the soft.
 const light=steps(hex,'#000000'),dark=steps(hex,'#ffffff'),kl=light.indexOf(v['--tint-l']),kd=dark.indexOf(v['--tint-d']);
 const short=(tint,surfaces)=>surfaces.some(surface=>contrastRatio(tint,surface)<4.5);
 assert.ok(kl>=0&&(kl===0||short(light[kl-1],[LIGHT_HARD,LIGHT_GLASS,v['--tint-soft-l']])),hex+' light step '+kl);assert.ok(kd>=0&&(kd===0||short(dark[kd-1],[DARK_HARD,DARK_GLASS,v['--tint-soft-d']])),hex+' dark step '+kd);
 return v;
}

test('every preset: button text and both tints reach 4.5:1; dark presets keep themselves as the light tint',()=>{
 for(const {en,hex} of THEME_PRESETS){
  const v=holds(hex);
  assert.equal(v['--tint-on-fill'],'#ffffff',en+' is dark enough for white text');assert.equal(v['--tint-l'],hex,en+' needs no light adjustment');
 }
});

test('a dark colour (#5b3cc4): exact values for both appearances',()=>{
 assert.deepEqual(deriveTheme('#5b3cc4'),{'--tint-l':'#5b3cc4','--tint-d':'#ad9ee2','--tint-fill':'#5b3cc4','--tint-on-fill':'#ffffff','--tint-soft-l':'#efecf9','--tint-soft-d':'#221f2f','--tint-edge-l':'transparent','--tint-edge-d':'#ad9ee2'});
 assert.deepEqual(Object.keys(deriveTheme('#5b3cc4')).sort(),[...THEME_VARIABLES].sort());
});

test('a light colour (#ffd54f): dark button text, the light tint darkened in steps, the colour itself in dark, an edge in light only',()=>{
 const v=holds('#ffd54f');
 assert.equal(v['--tint-on-fill'],'#202124');
 assert.notEqual(v['--tint-l'],'#ffd54f');assert.equal(v['--tint-d'],'#ffd54f');assert.equal(v['--tint-edge-l'],v['--tint-l']);assert.equal(v['--tint-edge-d'],'transparent');
});

test('a mid green (#2e7d32): the light tint is darkened one step so it reads on its own soft background (UX-R225-B2-05)',()=>{
 const v=holds('#2e7d32');
 assert.ok(contrastRatio('#2e7d32','#f2f2f7')>=4.5&&contrastRatio('#2e7d32',v['--tint-soft-l'])<4.5,'the case the soft check exists for');
 assert.equal(v['--tint-l'],'#29712d');assert.equal(v['--tint-soft-l'],'#eaf2eb');assert.equal(v['--tint-soft-d'],'#1e2620');
});

test('very light and very dark customs: white, black and near-greys still give readable tints in both appearances',()=>{
 for(const hex of ['#ffffff','#fefefe','#f2f2f7','#fffde7','#000000','#010101','#1c1c1e','#2c2c2e','#303030','#0a0a40','#808080'])holds(hex);
 const white=deriveTheme('#ffffff'),black=deriveTheme('#000000');
 assert.equal(white['--tint-d'],'#ffffff');assert.equal(white['--tint-on-fill'],'#202124');assert.equal(white['--tint-soft-l'],'#ffffff');
 assert.equal(black['--tint-l'],'#000000');assert.equal(black['--tint-on-fill'],'#ffffff');assert.notEqual(black['--tint-d'],'#000000');assert.equal(black['--tint-edge-d'],black['--tint-d']);
});

test('the default environment tints in tokens.css are deriveTheme of the environment colours (DEV #e8710a, PROD #d81b60)',async()=>{
 const {readFileSync}=await import('node:fs');
 const tokens=readFileSync(new URL('../../apps/pwa/src/tokens.css',import.meta.url),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 const block=selector=>{const start=tokens.indexOf(selector+' {');assert.ok(start>=0,selector);const body=tokens.slice(start,tokens.indexOf('}',start));return Object.fromEntries([...body.matchAll(/(--env-[a-z-]+):\s*([^;]+);/g)].map(m=>[m[1],m[2].trim()]))};
 for(const [selector,hex] of [[':root, [data-preview-theme]','#e8710a'],['[data-preview-theme="prod"]','#d81b60']]){
  const v=deriveTheme(hex),env=block(selector);
  assert.equal(env['--env-fill'],hex,selector);
  for(const name of ['--tint-l','--tint-d','--tint-fill','--tint-on-fill','--tint-soft-l','--tint-soft-d','--tint-edge-l','--tint-edge-d'])assert.equal(env['--env'+name.slice(1)],v[name],selector+' '+name);
 }
});

test('invalid colours: derive refuses, apply clears, normalize accepts only six hex digits',()=>{
 for(const bad of['#FFD54F','ffd54f','#fff','#gggggg','',null,undefined,12])assert.throws(()=>deriveTheme(bad),/invalid_theme_colour/);
 assert.equal(normalizeThemeColour(' #FFD54F '),'#ffd54f');assert.equal(normalizeThemeColour('5B3CC4'),'#5b3cc4');
 for(const bad of['#fff','red','#ffd54','#ffd54f0','#ffd54g','##ffd54f',''])assert.equal(normalizeThemeColour(bad),null,bad);
 assert.equal(validThemeColour('#ffd54f'),true);assert.equal(validThemeColour('#FFD54F'),false);
});

test('apply sets every variable and the attribute; null or an invalid value removes them all',()=>{
 const element=root();applyThemeColour('#0b6e78',element);
 assert.deepEqual([...element.values.keys()].sort(),[...THEME_VARIABLES].sort());assert.equal(element.attributes.get(THEME_ATTRIBUTE),'#0b6e78');
 applyThemeColour(null,element);assert.equal(element.values.size,0);assert.equal(element.attributes.has(THEME_ATTRIBUTE),false);
 applyThemeColour('#0b6e78',element);applyThemeColour('#0B6E78',element);assert.equal(element.values.size,0,'an invalid value clears');
 assert.doesNotThrow(()=>applyThemeColour('#0b6e78',null));
});

// R232 B2: the installed app's title bar (theme-color meta) shows the chosen colour as stored, else the environment colour.
const bar=(environment)=>{const attributes=new Map(environment?[[BAR_ENVIRONMENT_ATTRIBUTE,environment]]:[]);return {content:environment??'',getAttribute:name=>attributes.get(name)??null}};
test('R232 bar colour: the chosen colour, else the environment colour (null, invalid, signed out)',()=>{
 assert.deepEqual(ENVIRONMENT_BAR_COLOURS,{dev:'#e8710a',prod:'#d81b60'});
 assert.equal(barColour('#0b6e78','dev'),'#0b6e78');assert.equal(barColour('#0b6e78','prod'),'#0b6e78');
 assert.equal(barColour(null,'dev'),'#e8710a');assert.equal(barColour(null,'prod'),'#d81b60');assert.equal(barColour(null,'synthetic'),'#e8710a');
 for(const bad of['#0B6E78','0b6e78','#fff','',undefined,42])assert.equal(barColour(bad,'prod'),'#d81b60',String(bad));
 assert.equal(environmentBarColour('prod'),'#d81b60');assert.equal(environmentBarColour('dev'),'#e8710a');
});

test('R232 apply sets the title bar meta when there is one and restores its environment colour on null',()=>{
 for(const environment of['#e8710a','#d81b60']){
  const element=root(),meta=bar(environment);
  applyThemeColour('#0b6e78',element,meta);assert.equal(meta.content,'#0b6e78');
  applyThemeColour('#5b3cc4',element,meta);assert.equal(meta.content,'#5b3cc4');
  applyThemeColour(null,element,meta);assert.equal(meta.content,environment);
  applyThemeColour('#0b6e78',element,meta);applyThemeColour('#0B6E78',element,meta);assert.equal(meta.content,environment,'an invalid value is the environment colour');
 }
 const unmarked=bar(null);applyThemeColour(null,root(),unmarked);assert.equal(unmarked.content,'#e8710a','a meta without the attribute falls back to DEV orange');
 assert.doesNotThrow(()=>applyThemeColour('#0b6e78',root(),null));assert.doesNotThrow(()=>applyThemeColour(null,null,null));
 const meta=bar('#d81b60');applyThemeColour('#0b6e78',null,meta);assert.equal(meta.content,'#0b6e78','no root element: the meta still follows');
});

test('mirror: per account, written and read back, null removes, invalid values ignored',()=>{
 const storage=memory(),get=()=>storage;
 assert.equal(themeMirrorKey('uid-1'),'mw-credit:theme:uid-1');
 assert.equal(readThemeMirror('uid-1',get),null);
 writeThemeMirror('uid-1','#7a3b7d',get);writeThemeMirror('uid-2','#303030',get);
 assert.equal(readThemeMirror('uid-1',get),'#7a3b7d');assert.equal(readThemeMirror('uid-2',get),'#303030');
 writeThemeMirror('uid-1','#7A3B7D',get);writeThemeMirror('uid-1','purple',get);assert.equal(readThemeMirror('uid-1',get),'#7a3b7d','invalid values are not written');
 storage.setItem(themeMirrorKey('uid-1'),'#7A3B7D');assert.equal(readThemeMirror('uid-1',get),null,'a tampered value reads as none');
 writeThemeMirror('uid-2',null,get);assert.equal(storage.values.has(themeMirrorKey('uid-2')),false);
 assert.equal(readThemeMirror('',get),null);writeThemeMirror('','#303030',get);assert.equal(storage.values.has(themeMirrorKey('')),false);
});

test('mirror: storage that throws or is missing is safe',()=>{
 const throwing={getItem(){throw Error('SecurityError')},setItem(){throw Error('QuotaExceededError')},removeItem(){throw Error('SecurityError')}};
 assert.equal(readThemeMirror('uid-1',()=>throwing),null);
 assert.doesNotThrow(()=>writeThemeMirror('uid-1','#303030',()=>throwing));assert.doesNotThrow(()=>writeThemeMirror('uid-1',null,()=>throwing));
 assert.equal(readThemeMirror('uid-1',()=>{throw Error('blocked')}),null);assert.doesNotThrow(()=>writeThemeMirror('uid-1','#303030',()=>{throw Error('blocked')}));
 assert.equal(readThemeMirror('uid-1',()=>null),null);assert.doesNotThrow(()=>writeThemeMirror('uid-1','#303030',()=>null));
});

test('a mid colour where white and #202124 both fall short (#3c78c3): black text, at least 4.5:1',()=>{
 const v=deriveTheme('#3c78c3');
 assert.ok(contrastRatio('#ffffff','#3c78c3')<4.5&&contrastRatio('#202124','#3c78c3')<4.5,'the case the rule exists for');
 assert.equal(v['--tint-on-fill'],'#000000');assert.ok(contrastRatio(v['--tint-on-fill'],'#3c78c3')>=4.5);
});

test('every colour of a coarse RGB grid (step 15) keeps every rule in both appearances',()=>{
 const channel=[];for(let c=0;c<=255;c+=15)channel.push(c);
 let samples=0;
 for(const r of channel)for(const g of channel)for(const b of channel){holds('#'+[r,g,b].map(c=>c.toString(16).padStart(2,'0')).join(''));samples++}
 assert.equal(samples,18**3);
});
