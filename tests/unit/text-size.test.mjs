// R225 (UX-APPLE-A11Y-01) in-app Text Size: the four sizes, the per-device localStorage choice (injectable storage; blocked
// storage is safe and reads as Default) and applying or clearing --text-scale on the root element.
import test from 'node:test';
import assert from 'node:assert/strict';
const {TEXT_SIZES,TEXT_SIZE_KEY,TEXT_SCALE_VARIABLE,TEXT_SIZE_ATTRIBUTE,validTextSize,textScale,readTextSize,writeTextSize,applyTextSize}=await import('../../apps/pwa/src/text-size.ts');

const memory=()=>{const values=new Map();return {values,getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>{values.set(key,String(value))},removeItem:key=>{values.delete(key)}}};
const root=()=>{const style=new Map(),attributes=new Map();return {style:{setProperty:(name,value)=>style.set(name,value),removeProperty:name=>style.delete(name)},setAttribute:(name,value)=>attributes.set(name,value),removeAttribute:name=>attributes.delete(name),values:style,attributes}};
const blocked=()=>{throw Error('SecurityError')};
const failing={getItem:()=>{throw Error('blocked')},setItem:()=>{throw Error('blocked')},removeItem:()=>{throw Error('blocked')}};

test('four sizes in English and Thai, Default first, scales 1 to 1.5',()=>{
 assert.deepEqual(TEXT_SIZES.map(o=>[o.id,o.scale,o.en,o.th]),[['default',1,'Default','ปกติ'],['large',1.15,'Large','ใหญ่'],['larger',1.3,'Larger','ใหญ่ขึ้น'],['largest',1.5,'Largest','ใหญ่ที่สุด']]);
 assert.ok(Object.isFrozen(TEXT_SIZES)&&TEXT_SIZES.every(Object.isFrozen));
 assert.equal(TEXT_SIZE_KEY,'mw-credit:text-size');
 for(const value of ['default','large','larger','largest'])assert.equal(validTextSize(value),true,value);
 for(const value of ['','Large','huge',null,undefined,1.5,{}])assert.equal(validTextSize(value),false,String(value));
 assert.equal(textScale('largest'),1.5);
});

test('read: Default when nothing, an unknown value or blocked storage; a stored size otherwise',()=>{
 const store=memory();
 assert.equal(readTextSize(()=>store),'default');
 store.setItem(TEXT_SIZE_KEY,'larger');assert.equal(readTextSize(()=>store),'larger');
 store.setItem(TEXT_SIZE_KEY,'gigantic');assert.equal(readTextSize(()=>store),'default');
 assert.equal(readTextSize(blocked),'default');
 assert.equal(readTextSize(()=>failing),'default');
 assert.equal(readTextSize(()=>null),'default');
});

test('write: a size is kept, Default removes the key, invalid values and storage errors are ignored',()=>{
 const store=memory();
 writeTextSize('large',()=>store);assert.equal(store.values.get(TEXT_SIZE_KEY),'large');
 writeTextSize('nope',()=>store);assert.equal(store.values.get(TEXT_SIZE_KEY),'large');
 writeTextSize('default',()=>store);assert.equal(store.values.has(TEXT_SIZE_KEY),false);
 assert.doesNotThrow(()=>writeTextSize('largest',blocked));
 assert.doesNotThrow(()=>writeTextSize('largest',()=>failing));
});

test('apply: a size sets --text-scale and the attribute; Default and invalid values clear both',()=>{
 const element=root();
 applyTextSize('largest',element);
 assert.equal(element.values.get(TEXT_SCALE_VARIABLE),'1.5');assert.equal(element.attributes.get(TEXT_SIZE_ATTRIBUTE),'largest');
 applyTextSize('large',element);assert.equal(element.values.get('--text-scale'),'1.15');
 applyTextSize('default',element);
 assert.equal(element.values.size,0);assert.equal(element.attributes.size,0);
 applyTextSize('larger',element);applyTextSize('bogus',element);
 assert.equal(element.values.size,0);assert.equal(element.attributes.size,0);
 assert.doesNotThrow(()=>applyTextSize('large',null));
});
