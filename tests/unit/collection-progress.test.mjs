import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
// R225 B4 (decision 10) and B5 (owner, Will): the Dashboard's Remaining to Collect figure and its progress line, computed in
// the PWA from the Collection board pages. One row per status; remaining over Not Paid and Partially Paid; collected over every
// status; dues = remaining + collected of Not Paid, Partially Paid and Fully Paid; fraction = collected ÷ dues, not clamped;
// recoveryOnly with no dues but money collected; recovered = Overdue and Long overdue collected; exact decimals; an unavailable total of a used status makes the figure
// unavailable; every page is read. Invented amounts only.
const source=readFileSync(new URL('../../apps/pwa/src/collection-progress.ts',import.meta.url),'utf8');
const progress=await import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText));
const row=(status,groupRemaining,groupCollected)=>({status,groupRemaining,groupCollected});
const result=(fields)=>({remaining:null,collected:null,dues:null,fraction:null,recovered:null,recoveryOnly:false,statuses:0,...fields});

test('one row per status: the group totals on each row are not added twice',()=>{
 const rows=[row('not_paid','1000','0'),row('not_paid','1000','0'),row('partially_paid','450.50','300'),row('partially_paid','450.50','300'),row('fully_paid','0','2200')];
 assert.deepEqual(progress.collectionProgress(rows),result({remaining:'1450.50',collected:'2500',dues:'3950.50',fraction:2500/3950.5,recovered:'0',statuses:3}));
});

test('owner (Will, R225 B5): remaining is Not Paid and Partially Paid; collected is every status; dues add the collected of Not Paid, Partially Paid and Fully Paid',()=>{
 assert.deepEqual([...progress.REMAINING_STATUSES],['not_paid','partially_paid']);
 assert.deepEqual([...progress.DUE_COLLECTED_STATUSES],['not_paid','partially_paid','fully_paid']);
 assert.deepEqual([...progress.RECOVERED_STATUSES],['overdue','long_overdue']);
 const rows=[row('not_paid','1000','100'),row('partially_paid','450.50','300'),row('overdue','700','60'),row('long_overdue','900','40'),row('fully_paid','25','2200')];
 // remaining 1450.50 (Overdue, Long overdue and Fully Paid remaining are not today's work); collected 2700 (every status);
 // dues 1450.50 + 100 + 300 + 2200 = 4050.50; overdue recoveries (60 + 40) are in collected, not in dues.
 assert.deepEqual(progress.collectionProgress(rows),result({remaining:'1450.50',collected:'2700',dues:'4050.50',fraction:2700/4050.5,recovered:'100',statuses:5}));
 // A borrower who pays everything today moves to Fully Paid: the dues keep the amount, so the line does not fall.
 const before=progress.collectionProgress([row('not_paid','500','0')]),after=progress.collectionProgress([row('fully_paid','0','500')]);
 assert.equal(before.fraction,0);assert.equal(after.fraction,1);assert.equal(after.remaining,'0');assert.equal(after.recovered,'0');
});

test('above 100%: overdue money recovered takes the fraction past 1, not clamped; recovered is the Overdue and Long overdue collected, not collected − dues',()=>{
 const rows=[row('not_paid','0','400'),row('partially_paid','200','300'),row('overdue','1500','350.25'),row('long_overdue','800','100'),row('fully_paid','0','100')];
 const value=progress.collectionProgress(rows);
 // dues 200 + 400 + 300 + 100 = 1000; collected 1250.25; 125.025%; recovered 350.25 + 100 = 450.25 (collected − dues would
 // say 250.25, netting the ฿200 still remaining).
 assert.deepEqual(value,result({remaining:'200',collected:'1250.25',dues:'1000',fraction:1250.25/1000,recovered:'450.25',statuses:5}));
 assert.ok(value.fraction>1);assert.equal(Math.round(value.fraction*100),125);
 // Below 100% with money recovered: recovered is still named (the note shows whenever it is above ฿0).
 assert.deepEqual(progress.collectionProgress([row('not_paid','800','0'),row('overdue','300','150')]),result({remaining:'800',collected:'150',dues:'800',fraction:150/800,recovered:'150',statuses:2}));
 // Exactly the dues: 100%, nothing recovered.
 assert.equal(progress.collectionProgress([row('not_paid','0','500'),row('overdue','300','0')]).recovered,'0');
 assert.equal(progress.collectionProgress([row('not_paid','0','500'),row('overdue','300','0')]).fraction,1);
});

test('no dues: money recovered from overdue only is recoveryOnly with no fraction; nothing collected is neither',()=>{
 assert.deepEqual(progress.collectionProgress([row('overdue','300','120'),row('long_overdue','900','0')]),result({remaining:'0',collected:'120',dues:'0',recovered:'120',recoveryOnly:true,statuses:2}));
 assert.deepEqual(progress.collectionProgress([row('overdue','300','0')]),result({remaining:'0',collected:'0',dues:'0',recovered:'0',statuses:1}));
 assert.deepEqual(progress.collectionProgress([]),result({remaining:'0',collected:'0',dues:'0',recovered:'0',statuses:0}));
 assert.deepEqual(progress.collectionProgress([row('fully_paid','0','0')]),result({remaining:'0',collected:'0',dues:'0',recovered:'0',statuses:1}));
});

test('exact decimals: no floating-point drift in the sums',()=>{
 assert.equal(progress.sumDecimals(['0.1','0.2']),'0.3');
 assert.equal(progress.sumDecimals(['1000000000000000001','1']),'1000000000000000002');
 assert.equal(progress.sumDecimals(['-5','2.25']),'-2.75');
 assert.equal(progress.collectionProgress([row('not_paid','0.10','0'),row('partially_paid','0.20','0')]).remaining,'0.30');
 assert.equal(progress.collectionProgress([row('not_paid','0','0.10'),row('overdue','0','0.10'),row('long_overdue','0','0.20')]).recovered,'0.30');
});

test('a null or missing total in any status used makes that figure unavailable, and the line with it',()=>{
 const remainingMissing=progress.collectionProgress([row('not_paid','100','0'),row('partially_paid',null,'50')]);
 assert.deepEqual(remainingMissing,result({collected:'50',recovered:'0',statuses:2}));
 const older=progress.collectionProgress([{status:'not_paid',groupRemaining:'100'}]);
 assert.deepEqual(older,result({remaining:'100',recovered:'0',statuses:1}));
 // Collected uses every status now: an Overdue or Long overdue total that is missing makes collected (and the line) unavailable.
 const overdue=progress.collectionProgress([row('not_paid','100','25'),row('overdue','300',null)]);
 assert.deepEqual(overdue,result({remaining:'100',dues:'125',statuses:2}));
 assert.equal(progress.collectionProgress([row('not_paid','100','25'),{status:'long_overdue',groupRemaining:'5'}]).collected,null);
 const paid=progress.collectionProgress([row('not_paid','100','0'),row('fully_paid','0',null)]);
 assert.deepEqual(paid,result({remaining:'100',recovered:'0',statuses:2}));
 assert.equal(progress.sumDecimals(['1','1e3']),null);
});

test('an Overdue or Long overdue remaining that is missing does not touch the figures (only its collected is read)',()=>{
 const value=progress.collectionProgress([row('not_paid','100','25'),row('overdue',null,'0'),row('long_overdue',undefined,'0'),row('fully_paid',null,'75')]);
 assert.deepEqual(value,result({remaining:'100',collected:'100',dues:'200',fraction:0.5,recovered:'0',statuses:4}));
});

test('fractionOf: not clamped above, never below 0, null without dues',()=>{
 assert.equal(progress.fractionOf('300','200'),1.5);assert.equal(progress.fractionOf('0','300'),0);
 assert.equal(progress.fractionOf('300','0'),null);assert.equal(progress.fractionOf('0','0'),null);
 assert.equal(progress.fractionOf('-10','100'),0);
});

test('every page is read through nextCursor, and a status seen only on a later page counts',async()=>{
 const pages={'/api/collection?limit=100':{items:[row('not_paid','1000','0')],nextCursor:'c 2'},'/api/collection?limit=100&cursor=c%202':{items:[row('not_paid','1000','0'),row('overdue','400','30'),row('fully_paid','0','700')],nextCursor:null}};
 const asked=[];const value=await progress.readCollectionProgress(async path=>{asked.push(path);return pages[path]});
 assert.deepEqual(asked,Object.keys(pages));
 assert.deepEqual(value,result({remaining:'1000',collected:'730',dues:'1700',fraction:730/1700,recovered:'30',statuses:3}));
});

test('a board that never ends is unavailable rather than partial',async()=>{
 let reads=0;const value=await progress.readCollectionProgress(async()=>{reads++;return {items:[row('not_paid','1','0')],nextCursor:'again'}},'/api/collection?limit=100',3);
 assert.equal(reads,3);assert.deepEqual(value,result({}));
});
