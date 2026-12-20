import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
// R225 B4 (decision 10), B5 (owner, Will) and R227 B1 (owner, 20 December 2026; Archie's spec): the Dashboard's Today's Dues
// card, computed in the PWA from the Collection board pages. One row per status; remaining over Not Paid and Partially Paid;
// dueCollected over Not Paid, Partially Paid and Fully Paid; dues = remaining + dueCollected; fraction = dueCollected ÷ dues,
// clamped to 0..1, null without dues; recovered = Overdue and Long overdue collected, apart (it never moves the fraction);
// exact decimals; an unavailable total of a used status makes that figure unavailable; every page is read. Invented amounts only.
const source=readFileSync(new URL('../../apps/pwa/src/collection-progress.ts',import.meta.url),'utf8');
const progress=await import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText));
const row=(status,groupRemaining,groupCollected)=>({status,groupRemaining,groupCollected});
const result=(fields)=>({remaining:null,dueCollected:null,dues:null,fraction:null,recovered:null,statuses:0,...fields});

test('one row per status: the group totals on each row are not added twice',()=>{
 const rows=[row('not_paid','1000','0'),row('not_paid','1000','0'),row('partially_paid','450.50','300'),row('partially_paid','450.50','300'),row('fully_paid','0','2200')];
 assert.deepEqual(progress.collectionProgress(rows),result({remaining:'1450.50',dueCollected:'2500',dues:'3950.50',fraction:2500/3950.5,recovered:'0',statuses:3}));
});

test('owner (R227 B1): remaining ฿800, due collected ฿3,200 and ฿3,000 recovered from overdue read 80% of ฿4,000, recovery apart',()=>{
 assert.deepEqual([...progress.REMAINING_STATUSES],['not_paid','partially_paid']);
 assert.deepEqual([...progress.DUE_COLLECTED_STATUSES],['not_paid','partially_paid','fully_paid']);
 assert.deepEqual([...progress.RECOVERED_STATUSES],['overdue','long_overdue']);
 const rows=[row('not_paid','500','1200'),row('partially_paid','300','0'),row('overdue','900','2500'),row('long_overdue','400','500'),row('fully_paid','0','2000')];
 assert.deepEqual(progress.collectionProgress(rows),result({remaining:'800',dueCollected:'3200',dues:'4000',fraction:0.8,recovered:'3000',statuses:5}));
 // A borrower who pays everything today moves to Fully Paid: the dues keep the amount, so the bar does not fall.
 const before=progress.collectionProgress([row('not_paid','500','0')]),after=progress.collectionProgress([row('fully_paid','0','500')]);
 assert.equal(before.fraction,0);assert.equal(after.fraction,1);assert.equal(after.remaining,'0');assert.equal(after.recovered,'0');
});

test('recovery never changes the fraction: the same dues with and without money recovered from overdue',()=>{
 const dues=[row('not_paid','0','400'),row('partially_paid','200','300')];
 const without=progress.collectionProgress([...dues,row('fully_paid','0','0')]),withRecovery=progress.collectionProgress([...dues,row('overdue','1500','350.25'),row('long_overdue','800','100'),row('fully_paid','0','0')]);
 assert.deepEqual(without,result({remaining:'200',dueCollected:'700',dues:'900',fraction:700/900,recovered:'0',statuses:3}));
 assert.deepEqual(withRecovery,result({remaining:'200',dueCollected:'700',dues:'900',fraction:700/900,recovered:'450.25',statuses:5}));
 assert.ok(withRecovery.fraction<=1);
});

test('no dues: no fraction; money recovered from overdue is still named; nothing collected is 0',()=>{
 assert.deepEqual(progress.collectionProgress([row('overdue','300','120'),row('long_overdue','900','0')]),result({remaining:'0',dueCollected:'0',dues:'0',recovered:'120',statuses:2}));
 assert.deepEqual(progress.collectionProgress([row('overdue','300','0')]),result({remaining:'0',dueCollected:'0',dues:'0',recovered:'0',statuses:1}));
 assert.deepEqual(progress.collectionProgress([]),result({remaining:'0',dueCollected:'0',dues:'0',recovered:'0',statuses:0}));
 assert.deepEqual(progress.collectionProgress([row('fully_paid','0','0')]),result({remaining:'0',dueCollected:'0',dues:'0',recovered:'0',statuses:1}));
 // Dues and nothing collected yet: the fraction is 0, not null.
 assert.deepEqual(progress.collectionProgress([row('not_paid','600','0'),row('partially_paid','400','0')]),result({remaining:'1000',dueCollected:'0',dues:'1000',fraction:0,recovered:'0',statuses:2}));
});

test('exact decimals: no floating-point drift in the sums',()=>{
 assert.equal(progress.sumDecimals(['0.1','0.2']),'0.3');
 assert.equal(progress.sumDecimals(['1000000000000000001','1']),'1000000000000000002');
 assert.equal(progress.sumDecimals(['-5','2.25']),'-2.75');
 assert.equal(progress.collectionProgress([row('not_paid','0.10','0'),row('partially_paid','0.20','0')]).remaining,'0.30');
 assert.equal(progress.collectionProgress([row('not_paid','0','0.10'),row('fully_paid','0','0.20')]).dueCollected,'0.30');
 assert.equal(progress.collectionProgress([row('not_paid','0','0.10'),row('overdue','0','0.10'),row('long_overdue','0','0.20')]).recovered,'0.30');
 assert.equal(progress.sumDecimals(['1','1e3']),null);
});

test('a null due total makes the dues figures unavailable but leaves recovered; a null overdue total makes only recovered unavailable',()=>{
 // Partially Paid remaining missing: remaining, dues and the fraction are unavailable; dueCollected and recovered stay.
 assert.deepEqual(progress.collectionProgress([row('not_paid','100','0'),row('partially_paid',null,'50'),row('overdue','300','40')]),result({dueCollected:'50',recovered:'40',statuses:3}));
 // Fully Paid collected missing: dueCollected, dues and the fraction are unavailable; remaining and recovered stay.
 assert.deepEqual(progress.collectionProgress([row('not_paid','100','0'),row('fully_paid','0',null),row('long_overdue','5','15')]),result({remaining:'100',recovered:'15',statuses:3}));
 // An older API without groupCollected: remaining alone.
 assert.deepEqual(progress.collectionProgress([{status:'not_paid',groupRemaining:'100'}]),result({remaining:'100',recovered:'0',statuses:1}));
 // Overdue or Long overdue collected missing: recovered alone is unavailable; the dues figures are untouched.
 assert.deepEqual(progress.collectionProgress([row('not_paid','100','25'),row('overdue','300',null)]),result({remaining:'100',dueCollected:'25',dues:'125',fraction:0.2,statuses:2}));
 assert.equal(progress.collectionProgress([row('not_paid','100','25'),{status:'long_overdue',groupRemaining:'5'}]).recovered,null);
});

test('an Overdue, Long overdue or Fully Paid remaining that is missing does not touch the figures (only their collected is read)',()=>{
 const value=progress.collectionProgress([row('not_paid','100','25'),row('overdue',null,'0'),row('long_overdue',undefined,'0'),row('fully_paid',null,'75')]);
 assert.deepEqual(value,result({remaining:'100',dueCollected:'100',dues:'200',fraction:0.5,recovered:'0',statuses:4}));
});

test('fractionOf: clamped to 0..1, null without dues',()=>{
 assert.equal(progress.fractionOf('300','200'),1);assert.equal(progress.fractionOf('150','200'),0.75);assert.equal(progress.fractionOf('0','300'),0);
 assert.equal(progress.fractionOf('-10','100'),0);
 assert.equal(progress.fractionOf('300','0'),null);assert.equal(progress.fractionOf('0','0'),null);
});

test('every page is read through nextCursor, and a status seen only on a later page counts',async()=>{
 const pages={'/api/collection?limit=100':{items:[row('not_paid','1000','0')],nextCursor:'c 2'},'/api/collection?limit=100&cursor=c%202':{items:[row('not_paid','1000','0'),row('overdue','400','30'),row('fully_paid','0','700')],nextCursor:null}};
 const asked=[];const value=await progress.readCollectionProgress(async path=>{asked.push(path);return pages[path]});
 assert.deepEqual(asked,Object.keys(pages));
 assert.deepEqual(value,result({remaining:'1000',dueCollected:'700',dues:'1700',fraction:700/1700,recovered:'30',statuses:3}));
});

test('a board that never ends is unavailable rather than partial',async()=>{
 let reads=0;const value=await progress.readCollectionProgress(async()=>{reads++;return {items:[row('not_paid','1','0')],nextCursor:'again'}},'/api/collection?limit=100',3);
 assert.equal(reads,3);assert.deepEqual(value,result({}));
});
