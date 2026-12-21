import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeDeltaChunk,deltaValueHash,INLINE_VALUE_BYTES,INLINE_VALUE_COUNT} from '../../services/api/offline-dataset-delta.mjs';

// R078 inline values: the caps (R196: 8192 values and 4 MB, from 2048 and 512 KB), the identical manifest, and the old-client path.
const chunk=values=>({domain:'records',patches:[{key:'rows',mode:'append',value:values}],complete:true,nextCursor:null});
const rows=(count,size=8)=>Array.from({length:count},(_,index)=>({id:'r'+index,pad:'x'.repeat(size)}));
test('the value-count cap: 8192 values travel inline, 8193 fall back to manifest and need',()=>{
 assert.equal(INLINE_VALUE_COUNT,8192);
 const at=encodeDeltaChunk(chunk(rows(8192)),[],{inline:true}),over=encodeDeltaChunk(chunk(rows(8193)),[],{inline:true});
 assert.equal(Object.keys(at.values).length,8192);assert.equal(Object.keys(over.values).length,0);assert.equal(over.patches[0].refs.length,8193);
});
test('the byte cap: just under 4 MB travels inline, just over falls back',()=>{
 assert.equal(INLINE_VALUE_BYTES,4*1024*1024);
 // The canonical values object of the first count rows, measured from per-row sizes (key, colon, value, comma) instead of
 // encoding every probe (R229: the same boundary, about 20 s faster). The encoder itself is checked on both sides below.
 const all=rows(8000,1000),prefix=[0];for(const row of all)prefix.push(prefix.at(-1)+Buffer.byteLength(JSON.stringify(deltaValueHash(row)))+1+Buffer.byteLength(JSON.stringify(row)));
 const size=count=>2+prefix[count]+count-1;
 assert.equal(size(5),Buffer.byteLength(JSON.stringify(Object.fromEntries(encodeDeltaChunk(chunk(all.slice(0,5)),[],{inline:true}).patches[0].refs.map((ref,index)=>[ref,all[index]])))));
 let low=1,high=8000;while(low<high){const mid=Math.ceil((low+high)/2);if(size(mid)<=INLINE_VALUE_BYTES)low=mid;else high=mid-1}
 // low is the largest row count whose canonical values fit; the encoder must agree on both sides of the boundary.
 const fits=encodeDeltaChunk(chunk(rows(low,1000)),[],{inline:true}),spills=encodeDeltaChunk(chunk(rows(low+1,1000)),[],{inline:true});
 assert.equal(Object.keys(fits.values).length,low);assert.equal(Object.keys(spills.values).length,0);
 assert.ok(Buffer.byteLength(JSON.stringify(fits.values))<=INLINE_VALUE_BYTES);
});
test('the manifest is identical with or without inline values, and every inline value hashes to its key',()=>{
 const input=rows(40),plain=encodeDeltaChunk(chunk(input),[]),inline=encodeDeltaChunk(chunk(input),[],{inline:true});
 assert.deepEqual(inline.patches,plain.patches);assert.deepEqual(plain.values,{});
 for(const [hash,value] of Object.entries(inline.values))assert.equal(deltaValueHash(value),hash);
 assert.deepEqual(new Set(Object.keys(inline.values)),new Set(inline.patches[0].refs));
});
test('a need request returns exactly the requested values, whatever inline says; an old client gets none inline',()=>{
 const input=rows(10),manifest=encodeDeltaChunk(chunk(input),[],{inline:true}),want=manifest.patches[0].refs.slice(0,3);
 const need=encodeDeltaChunk(chunk(input),want,{inline:true});
 assert.deepEqual(Object.keys(need.values).sort(),[...want].sort());
 assert.deepEqual(encodeDeltaChunk(chunk(input),[]).values,{});
});
// R196: every permitted targeted delta fits inline by count, and a walk chunk packed by budget stays under both caps.
test('R196 the targeted delta cap equals the inline count cap, and the walk pack budget sits below the inline caps',async()=>{
 const {MAX_CHUNK_VALUES,TARGETED_LIMITS,WALK_PACK}=await import('../../services/business/offline-dataset-chunks.mjs');
 assert.equal(4*MAX_CHUNK_VALUES,INLINE_VALUE_COUNT);assert.equal(TARGETED_LIMITS.milliseconds,15000);
 assert.deepEqual({...WALK_PACK},{milliseconds:3000,bytes:1536*1024,values:4096,pages:64,hardValues:8192,hardBytes:3*1024*1024});
 assert.ok(WALK_PACK.values<WALK_PACK.hardValues&&WALK_PACK.hardValues<=INLINE_VALUE_COUNT);assert.ok(WALK_PACK.bytes<WALK_PACK.hardBytes&&WALK_PACK.hardBytes<INLINE_VALUE_BYTES);
});
