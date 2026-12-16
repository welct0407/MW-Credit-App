// V169 per-account theme colour: the derived variables, the presets' contrast, applying and clearing on the root element,
// and the per-account localStorage mirror (injectable storage, as startup-timing.ts; blocked storage is safe).
import test from 'node:test';
import assert from 'node:assert/strict';
const {THEME_PRESETS,THEME_VARIABLES,THEME_ATTRIBUTE,deriveTheme,contrastRatio,applyThemeColour,normalizeThemeColour,validThemeColour,readThemeMirror,writeThemeMirror,themeMirrorKey}=await import('../../apps/pwa/src/theme-colour.ts');

const memory=()=>{const values=new Map();return {values,getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>{values.set(key,String(value))},removeItem:key=>{values.delete(key)}}};
const root=()=>{const style=new Map(),attributes=new Map();return {style:{setProperty:(name,value)=>style.set(name,value),removeProperty:name=>style.delete(name)},setAttribute:(name,value)=>attributes.set(name,value),removeAttribute:name=>attributes.delete(name),values:style,attributes}};

test('presets: eight named colours in English and Thai, lowercase hex, the owner order',()=>{
 assert.deepEqual(THEME_PRESETS.map(p=>[p.en,p.th,p.hex]),[['Blue','น้ำเงิน','#0b57d0'],['Navy','กรมท่า','#1f3a70'],['Indigo','คราม','#3f51b5'],['Teal','เขียวน้ำทะเล','#0b6e78'],['Violet','ม่วง','#5b3cc4'],['Plum','ม่วงเปลือกมังคุด','#7a3b7d'],['Slate','เทาอมฟ้า','#3c4a5c'],['Charcoal','เทาเข้ม','#303030']]);
 assert.ok(Object.isFrozen(THEME_PRESETS)&&THEME_PRESETS.every(Object.isFrozen));
});

test('every preset reaches 4.5:1 for header text on the fill and for the accent on its soft tint',()=>{
 for(const {en,hex} of THEME_PRESETS){
  const v=deriveTheme(hex);
  assert.equal(v['--theme-fill'],hex,en);
  assert.ok(contrastRatio(v['--theme-on-fill'],hex)>=4.5,en+' header text');
  assert.equal(v['--theme-on-fill'],'#ffffff',en+' is dark enough for white text');
  assert.ok(contrastRatio(v['--accent'],v['--accent-soft'])>=4.5,en+' accent on soft');
  assert.ok(contrastRatio(v['--accent'],'#ffffff')>=4.5,en+' accent on white');
  assert.ok(contrastRatio(v['--accent-strong'],v['--accent-soft'])>=4.5,en+' strong accent on soft');
 }
});

test('a dark colour: white text, the accent is the colour itself, exact tints',()=>{
 assert.deepEqual(deriveTheme('#5b3cc4'),{'--theme-fill':'#5b3cc4','--theme-on-fill':'#ffffff','--accent':'#5b3cc4','--accent-soft':'#efecf9','--accent-strong':'#3b277f','--theme-section-fill':'#e5e0f6','--theme-group-fill':'#f2effa','--theme-strip-separator':'transparent'});
 assert.deepEqual(Object.keys(deriveTheme('#5b3cc4')).sort(),[...THEME_VARIABLES].sort());
});

test('a light colour (#ffd54f): dark header text and an accent darkened in 10% steps to 4.5:1',()=>{
 const v=deriveTheme('#ffd54f');
 assert.equal(v['--theme-on-fill'],'#202124');assert.ok(contrastRatio('#202124','#ffd54f')>=4.5);assert.equal(v['--theme-strip-separator'],'#202124');
 assert.notEqual(v['--accent'],'#ffd54f');assert.ok(contrastRatio(v['--accent'],v['--accent-soft'])>=4.5);
 // The first 10% step that reaches 4.5:1: one step less does not.
 const steps=Array.from({length:11},(_,k)=>k),hex=k=>'#'+[0xff,0xd5,0x4f].map(c=>Math.round(c*(1-k/10)).toString(16).padStart(2,'0')).join('');
 const first=steps.find(k=>contrastRatio(hex(k),v['--accent-soft'])>=4.5);
 assert.equal(v['--accent'],hex(first));assert.ok(first>0&&contrastRatio(hex(first-1),v['--accent-soft'])<4.5);
});

test('white: dark text, the accent ends dark enough, tints stay white',()=>{
 const v=deriveTheme('#ffffff');
 assert.equal(v['--theme-on-fill'],'#202124');assert.equal(v['--accent-soft'],'#ffffff');assert.equal(v['--theme-section-fill'],'#ffffff');assert.equal(v['--theme-group-fill'],'#ffffff');
 assert.ok(contrastRatio(v['--accent'],'#ffffff')>=4.5);assert.ok(/^#[0-9a-f]{6}$/.test(v['--accent-strong']));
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
 assert.equal(v['--theme-on-fill'],'#000000');assert.equal(v['--theme-strip-separator'],'#000000');assert.ok(contrastRatio(v['--theme-on-fill'],'#3c78c3')>=4.5);
});

test('every colour of a coarse RGB grid (step 15) gets header text and an accent of at least 4.5:1',()=>{
 const channel=[];for(let c=0;c<=255;c+=15)channel.push(c);
 let samples=0,worstText=Infinity,worstAccent=Infinity;
 for(const r of channel)for(const g of channel)for(const b of channel){
  const hex='#'+[r,g,b].map(c=>c.toString(16).padStart(2,'0')).join(''),v=deriveTheme(hex);samples++;
  const text=contrastRatio(v['--theme-on-fill'],hex),accent=contrastRatio(v['--accent'],v['--accent-soft']);
  assert.ok(text>=4.5,hex+' header text '+text.toFixed(2));assert.ok(accent>=4.5,hex+' accent on soft '+accent.toFixed(2));
  worstText=Math.min(worstText,text);worstAccent=Math.min(worstAccent,accent);
 }
 assert.equal(samples,18**3);assert.ok(worstText>=4.5&&worstAccent>=4.5);
});
