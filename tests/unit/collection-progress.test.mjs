import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
// R225 B4 (decision 10): the Dashboard's Remaining to Collect figure, computed in the PWA from the Collection board pages.
// One row per status, exact decimals, an unavailable group total makes the figure unavailable, every page is read, and a
// zero total gives an empty line rather than NaN. Invented amounts only.
const source=readFileSync(new URL('../../apps/pwa/src/collection-progress.ts',import.meta.url),'utf8');
const progress=await import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText));
const row=(status,groupRemaining,groupCollected)=>({status,groupRemaining,groupCollected});

test('one row per status: the group totals on each row are not added twice',()=>{
 const rows=[row('not_paid','1000','0'),row('not_paid','1000','0'),row('partially_paid','450.50','300'),row('partially_paid','450.50','300'),row('fully_paid','0','2200')];
 assert.deepEqual(progress.collectionProgress(rows),{remaining:'1450.50',collected:'2500',fraction:2500/3950.5,statuses:3});
});

test('exact decimals: no floating-point drift in the sums',()=>{
 assert.equal(progress.sumDecimals(['0.1','0.2']),'0.3');
 assert.equal(progress.sumDecimals(['1000000000000000001','1']),'1000000000000000002');
 assert.equal(progress.sumDecimals(['-5','2.25']),'-2.75');
 assert.equal(progress.collectionProgress([row('overdue','0.10','0'),row('long_overdue','0.20','0')]).remaining,'0.30');
});

test('a null or missing group total makes that figure unavailable, and the line with it',()=>{
 const missing=progress.collectionProgress([row('not_paid','100','0'),row('overdue',null,'50')]);
 assert.equal(missing.remaining,null);assert.equal(missing.collected,'50');assert.equal(missing.fraction,null);
 const older=progress.collectionProgress([{status:'not_paid',groupRemaining:'100'}]);
 assert.equal(older.collected,null);assert.equal(older.fraction,null);
 assert.equal(progress.sumDecimals(['1','1e3']),null);
});

test('a zero total gives an empty line, not NaN; nothing on the board reads ฿0',()=>{
 const zero=progress.collectionProgress([row('fully_paid','0','0')]);
 assert.deepEqual(zero,{remaining:'0',collected:'0',fraction:null,statuses:1});
 assert.deepEqual(progress.collectionProgress([]),{remaining:'0',collected:'0',fraction:null,statuses:0});
 assert.equal(progress.fractionOf('300','0'),1);assert.equal(progress.fractionOf('0','300'),0);
 assert.ok(!Number.isNaN(progress.fractionOf('0','0')));
});

test('every page is read through nextCursor, and a status seen only on a later page counts',async()=>{
 const pages={'/api/collection?limit=100':{items:[row('not_paid','1000','0')],nextCursor:'c 2'},'/api/collection?limit=100&cursor=c%202':{items:[row('not_paid','1000','0'),row('fully_paid','0','700')],nextCursor:null}};
 const asked=[];const result=await progress.readCollectionProgress(async path=>{asked.push(path);return pages[path]});
 assert.deepEqual(asked,Object.keys(pages));
 assert.deepEqual(result,{remaining:'1000',collected:'700',fraction:700/1700,statuses:2});
});

test('a board that never ends is unavailable rather than partial',async()=>{
 let reads=0;const result=await progress.readCollectionProgress(async()=>{reads++;return {items:[row('not_paid','1','0')],nextCursor:'again'}},'/api/collection?limit=100',3);
 assert.equal(reads,3);assert.deepEqual(result,{remaining:null,collected:null,fraction:null,statuses:0});
});
