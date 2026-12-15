import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {createBorrowerReadStore} from '../../services/api/borrower-read-store.mjs';
import {encodeCollectionCursor} from '../../services/api/collection-read-contract.mjs';
import {searchQueryHash} from '../../services/api/search-query.mjs';
if(process.env.COLLECTION_TEST_DISPOSABLE!=='1'||!/^\d+$/.test(process.env.COLLECTION_TEST_PORT||''))throw Error('Run only with the disposable Collection fixture runner');
const connection={host:'127.0.0.1',port:Number(process.env.COLLECTION_TEST_PORT),database:'collection_fixture'};
const admin=new pg.Pool({...connection,user:'postgres'});const reader=new pg.Pool({...connection,user:'synthetic_reader'});
const owner='synthetic-owner@example.test';let instant='2026-10-07T05:00:00Z';const queries=[];
const pool={connect:async()=>{const c=await reader.connect();return{release:()=>c.release(),query:(sql,params)=>{queries.push(sql);if(sql.startsWith('SELECT CURRENT_TIMESTAMP AS'))return c.query(`SELECT $1::timestamptz AS "asOf",($1::timestamptz AT TIME ZONE 'Asia/Bangkok')::date::text AS "businessDate"`,[instant]);return c.query(sql,params)}}}};
const store=createBorrowerReadStore({pool,config:{ownerEmail:owner,database:'collection_fixture',dbUser:'synthetic_reader'}});
const q=(sql,p)=>admin.query(sql,p);const pending='รอชำระ',partial='ชำระบางส่วน',paid='ชำระแล้ว';
before(async()=>{await q(`CREATE ROLE synthetic_reader LOGIN; CREATE TABLE "Partners"("Row ID" text PRIMARY KEY,"Login Email" text); CREATE TABLE "Borrowers"("Row ID" text PRIMARY KEY,"Borrower Name" text,"Description" text,"Hidden Flag" boolean,"Creation Date" date,"Has Active Loan" boolean,"Total Interest Earned" numeric,"Total Outstanding Principal" numeric,"Borrower Note" text); CREATE TABLE "Loans"("Row ID" text PRIMARY KEY,"Ref Borrowers" text,"Principal Amount" money,"Loan Date" date,"Original Daily Interest Rate" integer); CREATE TABLE "Charges"("Row ID" text PRIMARY KEY,"Ref Loans" text,"Charge Date" date,"Payment Status" text,"Payment Date" date,"Amount Remaining" numeric,"Total Paid" numeric); CREATE TABLE "Repayments"("Ref Charges" text,"Payment Date" date,"Principal Paid" money,"Interest Paid" money,"Ref Payment" text); CREATE TABLE "Payments"("Row ID" text PRIMARY KEY,"Ref Target Loan" text,"Payment Date" date,"Amount Received" numeric,"Payment Method" text,"Status" text,"Notes" text); GRANT SELECT ON ALL TABLES IN SCHEMA public TO synthetic_reader;`);await setupProviders()});
after(async()=>{await reader.end();await admin.end()});
beforeEach(async()=>{instant='2026-10-07T05:00:00Z';queries.length=0;await q('TRUNCATE "Repayments","Payments","Charges","Loans","Borrowers","Partners"');await q('INSERT INTO "Partners" VALUES ($1,$2)',['partner',owner])});
async function borrower(id,hidden=false){await q('INSERT INTO "Borrowers" VALUES ($1,$2,$3,$4,$5,true,0,1000,NULL)',[id,'ชื่อ '+id,'Synthetic '+id,hidden,'2026-01-01']);await q('INSERT INTO "Loans" VALUES ($1,$2,12000,$3,2)',['loan-'+id,id,'2026-10-01'])}
async function charge(id,b,status=pending,date='2026-10-07',remaining='100.25',paymentDate=null,total='0'){await q('INSERT INTO "Charges" VALUES ($1,$2,$3,$4,$5,$6,$7)',[id,'loan-'+b,date,status,paymentDate,remaining,total])}
async function repayment(id,principal,interest,date='2026-10-07',payment=null){await q('INSERT INTO "Repayments" VALUES ($1,$2,$3,$4,$5)',[id,date,principal,interest,payment])}
// R137: a posted receipt (a "Payments" row) and its repayment on one charge; method null is an ordinary receipt.
async function receipt(id,charge,date,amount='100',method='Bank Transfer'){await q('INSERT INTO "Payments"("Row ID","Payment Method") VALUES ($1,$2)',[id,method]);await repayment(charge,'0',amount,date,id)}
const board=()=>store.listCollection(owner,{limit:100});const detail=b=>store.getCollectionCharges(owner,b,{limit:100});
test('eligibility covers three arms, future receipts, hidden and fully paid zero without directory leak',async()=>{for(const id of ['due','paid','future','hidden','excluded'])await borrower(id,id==='hidden');await charge('c-due','due');await charge('c-paid','paid',paid,'2026-10-06','0','2026-10-07');await charge('c-future','future',pending,'2026-10-09','500');await repayment('c-future','12.34','1.66');await charge('c-hidden','hidden');await charge('c-excluded','excluded',paid,'2026-10-01','0',null);const result=await board();assert.equal(result.ok,true);/* R110: a future charge part-paid today is not due yet, so its borrower is in the fully paid group (after the two not paid rows); items carry prepaidPaymentDate (R110) and chatSummaryAt (R146). */assert.deepEqual(result.items.map(x=>x.id),['due','hidden','future','paid']);assert.deepEqual(result.items.find(x=>x.id==='future'),{id:'future',displayName:'ชื่อ future - Synthetic future',status:'fully_paid',overdueDays:null,sinceLastPaymentDays:null,neverPaid:null,amountDue:'14.00',amountCollected:'14.00',amountRemaining:'0',prepaidToday:'0',prepaidOnly:false,prepaidPaymentDate:null,groupRemaining:'0',groupCollected:'14.00',chatSummaryAt:null});assert.equal(result.items.at(-1).status,'fully_paid');assert.equal(result.items.at(-1).amountDue,'0');assert.equal((await detail('excluded')).status,404);assert.equal((await store.getBorrower(owner,'hidden')).status,404);assert.equal((await detail('hidden')).items.length,1)});
// R096: a charge dated today stays in Collection whatever its status, including one paid on an earlier day; prepaid
// charges dated another day stay out.
test('a charge dated today is included even when it was paid on an earlier day; other prepaid dates stay out',async()=>{for(const id of ['prepaid','ahead','behind','today','unpaid','mixed'])await borrower(id);
 await charge('c-prepaid','prepaid',paid,'2026-10-07','0','2026-10-06','100.25');
 await charge('c-ahead','ahead',paid,'2026-10-08','0','2026-10-06','100.25');
 await charge('c-behind','behind',paid,'2026-10-05','0','2026-10-04','100.25');
 await charge('c-today','today',paid,'2026-10-07','0','2026-10-07','100.25');await repayment('c-today','100','0.25');
 await charge('c-unpaid','unpaid');
 await charge('m-prepaid','mixed',paid,'2026-10-07','0','2026-10-06','100.25');await charge('m-pending','mixed');
 const result=await board();assert.equal(result.ok,true);
 assert.deepEqual(result.items.map(x=>[x.id,x.status]),[['unpaid','not_paid'],['mixed','partially_paid'],['prepaid','fully_paid'],['today','fully_paid']]);
 const pick=id=>{const {groupRemaining:_r,groupCollected:_c,...row}=result.items.find(x=>x.id===id);return row};
 assert.deepEqual(pick('prepaid'),{id:'prepaid',displayName:'ชื่อ prepaid - Synthetic prepaid',status:'fully_paid',overdueDays:null,sinceLastPaymentDays:null,neverPaid:null,amountDue:'0',amountCollected:'0',amountRemaining:'0',prepaidToday:'100.25',prepaidOnly:true,prepaidPaymentDate:'2026-10-06',chatSummaryAt:null});
 assert.deepEqual(pick('today'),{id:'today',displayName:'ชื่อ today - Synthetic today',status:'fully_paid',overdueDays:null,sinceLastPaymentDays:null,neverPaid:null,amountDue:'100.25',amountCollected:'100.25',amountRemaining:'0',prepaidToday:'0',prepaidOnly:false,prepaidPaymentDate:null,chatSummaryAt:null});
 assert.deepEqual(pick('unpaid'),{id:'unpaid',displayName:'ชื่อ unpaid - Synthetic unpaid',status:'not_paid',overdueDays:null,sinceLastPaymentDays:null,neverPaid:null,amountDue:'100.25',amountCollected:'0',amountRemaining:'100.25',prepaidToday:'0',prepaidOnly:false,prepaidPaymentDate:null,chatSummaryAt:null});
 assert.deepEqual(pick('mixed'),{id:'mixed',displayName:'ชื่อ mixed - Synthetic mixed',status:'partially_paid',overdueDays:null,sinceLastPaymentDays:null,neverPaid:null,amountDue:'100.25',amountCollected:'0',amountRemaining:'100.25',prepaidToday:'100.25',prepaidOnly:false,prepaidPaymentDate:'2026-10-06',chatSummaryAt:null});
 const prepaid=await detail('prepaid');assert.equal(prepaid.ok,true);assert.equal(prepaid.borrower.status,'fully_paid');
 assert.deepEqual(prepaid.items.map(x=>[x.id,x.chargeDate,x.paymentStatus,x.paymentDate,x.amountRemaining,x.totalPaid,x.receivedToday]),[['c-prepaid','2026-10-07',paid,'2026-10-06','0','100.25','0']]);
 assert.deepEqual((await detail('mixed')).items.map(x=>x.id).sort(),['m-pending','m-prepaid']);
 assert.equal((await detail('ahead')).status,404);assert.equal((await detail('behind')).status,404);
});
// R097: the row carries what was paid on earlier days toward charges dated today (prepaidToday) and whether every
// charge dated today was paid that way (prepaidOnly); collected, due, remaining and the group totals stay cash today.
test('prepaid amount and prepaid-only flag cover prepaid, unavailable, mixed and paid-today rows without changing cash totals',async()=>{for(const id of ['pe','unknown','mixed','today','overdue'])await borrower(id);
 await charge('pe-1','pe',paid,'2026-10-07','0','2026-10-06','60');await charge('pe-2','pe',paid,'2026-10-07','0','2026-10-05','40');
 await charge('unknown-1','unknown',paid,'2026-10-07','0','2026-10-06',null);
 await charge('mixed-1','mixed',paid,'2026-10-07','0','2026-10-06','100');await charge('mixed-2','mixed');
 await charge('today-1','today',paid,'2026-10-07','0','2026-10-07','100.25');await repayment('today-1','100','0.25');
 await charge('overdue-1','overdue',pending,'2026-10-06');await charge('overdue-2','overdue',paid,'2026-10-07','0','2026-10-06','30');
 const result=await board();assert.equal(result.ok,true);const row=id=>result.items.find(x=>x.id===id);
 assert.deepEqual([row('pe').status,row('pe').prepaidToday,row('pe').prepaidOnly,row('pe').amountCollected,row('pe').amountDue,row('pe').amountRemaining],['fully_paid','100',true,'0','0','0']);
 assert.equal(row('pe').groupCollected,'100.25');assert.equal(row('today').groupCollected,'100.25');
 assert.equal(row('unknown').prepaidToday,null);assert.equal(row('unknown').prepaidOnly,true);assert.equal(row('unknown').amountCollected,'0');
 assert.deepEqual([row('mixed').status,row('mixed').prepaidToday,row('mixed').prepaidOnly],['partially_paid','100',false]);
 assert.deepEqual([row('today').prepaidToday,row('today').prepaidOnly,row('today').amountCollected],['0',false,'100.25']);
 assert.deepEqual([row('overdue').status,row('overdue').prepaidToday,row('overdue').prepaidOnly],['overdue','30',false]);
 const detail=(await store.getCollectionCharges(owner,'pe',{limit:100})).borrower;assert.deepEqual([detail.prepaidToday,detail.prepaidOnly,detail.amountCollected],['100',true,'0']);
});
test('status precedence and global display order differ',async()=>{for(const b of ['pending','partial','mixed','overdue','paid'])await borrower(b);await charge('p','pending');await charge('s','partial',partial);await charge('m1','mixed');await charge('m2','mixed',paid,'2026-10-07','0','2026-10-07');await charge('o1','overdue',pending,'2026-10-06');await charge('o2','overdue',paid,'2026-10-07','0','2026-10-07');await charge('f','paid',paid,'2026-10-07','0','2026-10-07');const result=await board();assert.deepEqual(result.items.map(x=>[x.id,x.status]),[['pending','not_paid'],['mixed','partially_paid'],['partial','partially_paid'],['overdue','overdue'],['paid','fully_paid']])});
test('R102/R137 long_overdue: never paid counts from the first charge (7 and 8 days), overdueDays, a payment today, group totals and cursors',async()=>{
 for(const b of ['d1','d7','d8','d30','lp','old-paid','today'])await borrower(b);
 // Bangkok business date 2026-10-07: d-1 = 10-06, d-7 = 09-30, d-8 = 09-29, d-30 = 09-07.
 await charge('c-d1','d1',pending,'2026-10-06');await charge('c-d7','d7',pending,'2026-09-30');await charge('c-d8','d8',pending,'2026-09-29');
 await charge('c-d30a','d30',pending,'2026-09-07','10');await charge('c-d30b','d30',pending,'2026-10-05','20');
 // R137: paid in part today on a d-8 charge: a payment today makes it Overdue (R102 kept it long overdue), cash collected today.
 await charge('c-lp','lp',partial,'2026-09-29','50',null,'50');await q('INSERT INTO "Payments"("Row ID","Payment Method") VALUES ($1,$2)',['p-lp','Cash']);await repayment('c-lp','40','10','2026-10-07','p-lp');
 // A d-8 charge paid in full before today is not on the board; today's charge alone is not paid.
 await charge('c-old','old-paid',paid,'2026-09-29','0','2026-10-01','100');await charge('c-today','today');
 const result=await board();assert.equal(result.ok,true,JSON.stringify(result));
 assert.deepEqual(result.items.map(x=>[x.id,x.status,x.overdueDays,x.sinceLastPaymentDays,x.neverPaid]),[['today','not_paid',null,null,null],['lp','overdue',8,0,false],['d1','overdue',1,1,true],['d7','overdue',7,7,true],['d8','long_overdue',8,8,true],['d30','long_overdue',30,30,true]]);
 const lp=result.items.find(x=>x.id==='lp');assert.deepEqual([lp.amountCollected,lp.amountRemaining],['50.00','50']);
 const groups=Object.groupBy(result.items,x=>x.status);
 assert.deepEqual([groups.overdue[0].groupRemaining,groups.overdue[0].groupCollected,groups.long_overdue[0].groupRemaining,groups.long_overdue[0].groupCollected],['250.50','50.00','130.25','0']);
 assert.equal((await detail('d8')).borrower.status,'long_overdue');
 let cursor=null;const ids=[],cursors=[];
 do{const r=await store.listCollection(owner,{cursor,limit:2});assert.equal(r.ok,true,JSON.stringify(r));ids.push(...r.items.map(x=>x.id));cursor=r.nextCursor;if(cursor)cursors.push(JSON.parse(Buffer.from(cursor,'base64url').toString()))}while(cursor);
 assert.deepEqual(ids,result.items.map(x=>x.id));assert.deepEqual(cursors.map(c=>[c.v,c.rank,c.days]),[[7,2,0],[7,2,7]]);
});
test('R102/R183/R190: pre-deploy v3 (rank 3 meant fully paid), DEV-only v4, pre-R183 v5 and pre-R190 v6 Collection cursors are rejected with 400',async()=>{
 await borrower('a');await charge('ca','a');const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
 for(const [v,rank] of [[3,0],[3,3],[4,0],[4,3]]){const before=queries.length;const stale=encode({v,kind:'collection',businessDate:'2026-10-07',rank,name:'',id:'a',queryHash:searchQueryHash('')});
  const result=await store.listCollection(owner,{cursor:stale});assert.equal(result.status,400,JSON.stringify(result));assert.ok(queries.length-before<=1,'rejected before the board query')}
 // R183: a v5 cursor (the overdue group was not ordered by days then) is refused in every group, before the board query.
 for(const [rank,days] of [[0,0],[2,0],[3,8],[4,0]]){const before=queries.length;const stale=encode({v:5,kind:'collection',businessDate:'2026-10-07',rank,days,name:'',id:'a',queryHash:searchQueryHash('')});
  const result=await store.listCollection(owner,{cursor:stale});assert.equal(result.status,400,JSON.stringify(result));assert.ok(queries.length-before<=1,'v5 rejected before the board query')}
 // R190: a v6 cursor (the R183 order, before the 7-days-late condition moved rows between the groups) is refused the same way,
 // also for the values v7 accepts.
 for(const [rank,days] of [[0,0],[2,0],[2,3],[2,8],[3,8],[3,19],[4,0]]){const before=queries.length;const stale=encode({v:6,kind:'collection',businessDate:'2026-10-07',rank,days,name:'',id:'a',queryHash:searchQueryHash('')});
  const result=await store.listCollection(owner,{cursor:stale});assert.equal(result.status,400,JSON.stringify(result));assert.ok(queries.length-before<=1,'v6 rejected before the board query')}
 const v7=encodeCollectionCursor({kind:'collection',businessDate:'2026-10-07',rank:3,days:8,name:'',id:'a'});assert.equal(JSON.parse(Buffer.from(v7,'base64url').toString()).v,7);assert.equal((await store.listCollection(owner,{cursor:v7})).ok,true);
 const sentinel=encodeCollectionCursor({kind:'collection',businessDate:'2026-10-07',rank:2,days:2147483647,name:'',id:'a'});assert.equal((await store.listCollection(owner,{cursor:sentinel})).ok,true);
});
// R183 (owner, 23 November 2026, "align with long overdue"): inside the overdue group the fewest days since the last payment
// come first (a payment today on top), then name, then id; a never paid borrower sorts by the days since the first charge;
// a row without a usable count (only df10: charges, or a first charge after the business date) sorts last. Business date
// 2026-10-07: d-3 = 10-04, d-5 = 10-02, d-7 = 09-30, d-10 = 09-27, d-20 = 09-17.
test('R183 owner order: the overdue group lists the fewest days since the last payment first, name then id on ties, rows without a count last; pages resume inside the group',async()=>{
 const named=async(id,name)=>{await q('INSERT INTO "Borrowers" VALUES ($1,$2,$3,$4,$5,true,0,1000,NULL)',[id,name,'Synthetic '+id,false,'2026-01-01']);await q('INSERT INTO "Loans" VALUES ($1,$2,12000,$3,2)',['loan-'+id,id,'2026-10-01'])};
 const paidOn=async(id,date)=>{await charge('c20-'+id,id,pending,'2026-09-17');await charge('cp-'+id,id,paid,date,'0',date,'100');await receipt('r-'+id,'cp-'+id,date)};
 for(const id of ['np','p0','n5','p7','dfonly','dfneg','l10'])await borrower(id);
 // Names run against the ids for the two d-3 payers, and two more share one name (the id decides).
 await named('p3-1','ชื่อ zz');await named('p3-2','ชื่อ aa');await named('t3-b','ชื่อ same');await named('t3-a','ชื่อ same');
 await charge('c-np','np');
 await paidOn('p0','2026-10-07');for(const id of ['p3-1','p3-2','t3-a','t3-b'])await paidOn(id,'2026-10-04');await paidOn('p7','2026-09-30');await paidOn('l10','2026-09-27');
 await charge('c5-n5','n5',pending,'2026-10-02');
 await charge('df10:only','dfonly',pending,'2026-08-01');
 await charge('df10:neg','dfneg',pending,'2026-08-01');await charge('c-dfneg','dfneg',pending,'2026-10-09');
 const result=await board();assert.equal(result.ok,true,JSON.stringify(result));
 const expected=[['np','not_paid',null,null],['p0','overdue',0,false],['p3-2','overdue',3,false],['t3-a','overdue',3,false],['t3-b','overdue',3,false],['p3-1','overdue',3,false],
  ['n5','overdue',5,true],['p7','overdue',7,false],['dfneg','overdue',null,null],['dfonly','overdue',null,null],['l10','long_overdue',10,false]];
 assert.deepEqual(result.items.map(x=>[x.id,x.status,x.sinceLastPaymentDays,x.neverPaid]),expected);
 // The group totals are still whole-group values on every row of the group.
 assert.equal(new Set(result.items.filter(x=>x.status==='overdue').map(x=>x.groupRemaining)).size,1);
 // A walk in pages of 1, 2 and 3 equals the full list (no row repeated or skipped across the Overdue boundaries).
 for(const limit of [1,2,3]){
  let cursor=null;const ids=[],keys=[];
  do{const r=await store.listCollection(owner,{cursor,limit});assert.equal(r.ok,true,JSON.stringify(r));ids.push(...r.items.map(x=>x.id));cursor=r.nextCursor;if(cursor){const c=JSON.parse(Buffer.from(cursor,'base64url').toString());keys.push([c.v,c.rank,c.days])}}while(cursor);
  assert.deepEqual(ids,expected.map(row=>row[0]),'limit '+limit);
  if(limit===2)assert.deepEqual(keys,[[7,2,0],[7,2,3],[7,2,3],[7,2,7],[7,2,2147483647]]);
 }
 // The same cursor as v5 or v6 (what a device held before the release) gets 400, not a page in the old order.
 const page=await store.listCollection(owner,{limit:2}),held=JSON.parse(Buffer.from(page.nextCursor,'base64url').toString());
 for(const v of [5,6])assert.equal((await store.listCollection(owner,{cursor:Buffer.from(JSON.stringify({...held,v})).toString('base64url'),limit:2})).status,400);
 // The detail of an overdue borrower is unchanged by the order.
 assert.deepEqual([(await detail('p0')).borrower.status,(await detail('p0')).borrower.sinceLastPaymentDays],['overdue',0]);
});
test('R102 owner order: the long overdue group lists fewest days first (10, 19, 23, 42), name then id on ties, stable across pages inside the group',async()=>{
 // Bangkok 2026-10-07: d-10 = 09-27, d-19 = 09-18, d-23 = 09-14, d-42 = 08-26. Names run opposite to days to prove the key.
 const cases=[['zz10','2026-09-27'],['yy19','2026-09-18'],['aa19','2026-09-18'],['xx23','2026-09-14'],['ww42','2026-08-26'],['ov3','2026-10-04'],['pay','2026-10-07']];
 for(const [b,date] of cases){await borrower(b);await charge('c-'+b,b,b==='pay'?paid:pending,date,b==='pay'?'0':'100.25',b==='pay'?'2026-10-07':null)}
 const result=await board();
 assert.deepEqual(result.items.map(x=>[x.id,x.status,x.overdueDays]),[['ov3','overdue',3],['zz10','long_overdue',10],['aa19','long_overdue',19],['yy19','long_overdue',19],['xx23','long_overdue',23],['ww42','long_overdue',42],['pay','fully_paid',null]]);
 for(const limit of [1,2,3]){
  let cursor=null;const ids=[],keys=[];
  do{const r=await store.listCollection(owner,{cursor,limit});assert.equal(r.ok,true,JSON.stringify(r));ids.push(...r.items.map(x=>x.id));cursor=r.nextCursor;if(cursor){const c=JSON.parse(Buffer.from(cursor,'base64url').toString());keys.push([c.v,c.rank,c.days])}}while(cursor);
  assert.deepEqual(ids,result.items.map(x=>x.id),'limit '+limit);
  assert.ok(keys.every(([v])=>v===7));
  if(limit===2)assert.deepEqual(keys,[[7,3,10],[7,3,19],[7,3,42]]);
 }
});
// R137 (owner decision of 9 November 2026): Long Overdue = an unpaid past-due charge and 8 or more days since the borrower's
// last payment (any posted receipt of any amount, per borrower across loans; rebate-offset and net-off receipts are no cash),
// never paid: since the first charge (df10: rows ignored). Business date 2026-10-07; every borrower below has a charge d-20.
test('R137 long_overdue counts from the last payment: Archie\'s cases, rebate offset and net-off ignored, partition',async()=>{
 const cases=['pay3','pay10','clear','never9','never7','token','twoloans','rebate','netoff','df10','pay7','df10only','df10future'];for(const b of cases)await borrower(b);
 for(const b of ['pay3','pay10','token','twoloans','rebate','netoff','pay7'])await charge('c20-'+b,b,pending,'2026-09-17');
 // R182: an overdue row carries the same text source. Paid 7 days ago: 7; only df10: charges: no first charge, null;
 // a df10: charge overdue with the first ordinary charge after the business date (a negative count): null.
 await charge('c7-pay7','pay7',paid,'2026-09-30','0','2026-09-30','100');await receipt('p-pay7','c7-pay7','2026-09-30');
 await charge('df10:only','df10only',pending,'2026-08-01');
 await charge('df10:future','df10future',pending,'2026-08-01');await charge('c-df10future','df10future',pending,'2026-10-09');
 await charge('c3-pay3','pay3',paid,'2026-10-04','0','2026-10-04','100');await receipt('p-pay3','c3-pay3','2026-10-04');
 await charge('c10-pay10','pay10',paid,'2026-09-27','0','2026-09-27','100');await receipt('p-pay10','c10-pay10','2026-09-27');
 await charge('c10-clear','clear',paid,'2026-09-27','0','2026-09-27','100');await receipt('p-clear','c10-clear','2026-09-27');
 await charge('c9-never9','never9',pending,'2026-09-28');await charge('c7-never7','never7',pending,'2026-09-30');
 await receipt('p-token','c20-token','2026-10-06','1','Cash');
 await q('INSERT INTO "Loans" VALUES ($1,$2,12000,$3,2)',['loan-twoloans-b','twoloans','2026-09-01']);
 await q('INSERT INTO "Charges" VALUES ($1,$2,$3,$4,$5,$6,$7)',['cb-twoloans','loan-twoloans-b','2026-10-05',paid,'2026-10-05','0','100']);await receipt('p-two','cb-twoloans','2026-10-05');
 await charge('c2-rebate','rebate',paid,'2026-10-05','0','2026-10-05','100');await receipt('p-rebate','c2-rebate','2026-10-05','100','Referral Rebate Offset');
 await charge('c2-netoff','netoff',paid,'2026-10-05','0','2026-10-05','100');await receipt('p-netoff','c2-netoff','2026-10-05','100','Net-off at Disbursement');
 await charge('df10:x','df10',pending,'2026-08-01');await charge('c5-df10','df10',pending,'2026-10-02');
 const result=await board();assert.equal(result.ok,true,JSON.stringify(result));
 const row=id=>result.items.find(x=>x.id===id);
 assert.deepEqual(Object.fromEntries(cases.map(id=>[id,row(id)?[row(id).status,row(id).sinceLastPaymentDays,row(id).neverPaid]:null])),{
  pay3:['overdue',3,false],pay10:['long_overdue',10,false],clear:null,never9:['long_overdue',9,true],never7:['overdue',7,true],
  token:['overdue',1,false],twoloans:['overdue',2,false],rebate:['long_overdue',20,true],netoff:['long_overdue',20,true],df10:['overdue',5,true],
  pay7:['overdue',7,false],df10only:['overdue',null,null],df10future:['overdue',null,null]});
 assert.equal(row('df10').overdueDays,67,'a df10: row is not the first charge (5 days since 10-02) but still counts as unpaid for overdueDays');
 assert.equal(row('pay10').overdueDays,20,'overdueDays still counts from the oldest unpaid charge');
 // Partition: every borrower once, in one status; the long overdue group lists the fewest days since a payment first.
 assert.equal(new Set(result.items.map(x=>x.id)).size,result.items.length);
 assert.deepEqual(result.items.filter(x=>x.status==='long_overdue').map(x=>[x.id,x.sinceLastPaymentDays]),[['never9',9],['pay10',10],['netoff',20],['rebate',20]]);
 for(const limit of [1,2]){let cursor=null;const ids=[],days=[];
  do{const r=await store.listCollection(owner,{cursor,limit});assert.equal(r.ok,true,JSON.stringify(r));ids.push(...r.items.map(x=>x.id));cursor=r.nextCursor;if(cursor){const c=JSON.parse(Buffer.from(cursor,'base64url').toString());if(c.rank===3)days.push(c.days)}}while(cursor);
  assert.deepEqual(ids,result.items.map(x=>x.id),'paging across rank 3, limit '+limit);assert.ok(days.every(d=>d>=8))}
 const one=await detail('pay10');assert.deepEqual([one.borrower.status,one.borrower.sinceLastPaymentDays,one.borrower.neverPaid],['long_overdue',10,false]);
 const three=await detail('pay3');assert.deepEqual([three.borrower.status,three.borrower.sinceLastPaymentDays,three.borrower.neverPaid],['overdue',3,false]);
 assert.deepEqual([(await detail('df10only')).borrower.sinceLastPaymentDays,(await detail('df10only')).borrower.neverPaid],[null,null]);
});
// R190 (owner, 28 November 2026): Long Overdue = the oldest unpaid past-due charge 7 or more days past its date AND 8 or more
// days since the last cash payment (never paid: since the first charge); every other unpaid past-due borrower is Overdue,
// whatever its count. Archie's cases; business date d = 2026-10-07. late = overdueDays, since = sinceLastPaymentDays.
const day=k=>new Date(Date.UTC(2026,9,7-k)).toISOString().slice(0,10);
// One receipt dated d-k that pays the given charges in full (each its own repayment).
async function paidBy(id,b,ks,k=ks[0],method='Bank Transfer'){await q('INSERT INTO "Payments"("Row ID","Payment Method") VALUES ($1,$2)',[id,method]);
 for(const c of ks){await charge(`${b}-c${c}`,b,paid,day(c),'0',day(k),'100');await repayment(`${b}-c${c}`,'0','100',day(k),id)}}
const unpaid=async(b,ks)=>{for(const k of ks)await charge(`${b}-c${k}`,b,pending,day(k))};
test('R190 long_overdue needs a charge 7 or more days late as well: daily, weekly, 3-day and 5-day loans, never paid, paid ahead, df10 only',async()=>{
 const ids=['c1','c1b','c2','c3','c4','c4b','c5','c5b','c5c','c5d','c6','c6b','c7','c8'];for(const b of ids)await borrower(b);
 // 1 daily, paid d-8, unpaid from d-7 / 1b daily, paid d-7, unpaid from d-6.
 await paidBy('p-c1','c1',[8]);await unpaid('c1',[7,6,5,4,3,2,1]);
 await paidBy('p-c1b','c1b',[7]);await unpaid('c1b',[6,5,4,3,2,1]);
 // 2 daily and behind: unpaid d-20, paid d-1.
 await unpaid('c2',[20]);await paidBy('p-c2','c2',[1]);
 // 3 weekly after a gap (the PROD case): cash d-12 on a closed loan, a new loan d-8 whose first day was netted off, the weekly
 // charge d-1 unpaid.
 await q('INSERT INTO "Loans" VALUES ($1,$2,12000,$3,2)',['loan-c3-closed','c3','2026-09-01']);
 await q('INSERT INTO "Charges" VALUES ($1,$2,$3,$4,$5,$6,$7)',['c3-closed',  'loan-c3-closed',day(12),paid,day(12),'0','100']);await receipt('p-c3-closed','c3-closed',day(12));
 await paidBy('p-c3-net','c3',[8],8,'Net-off at Disbursement');await unpaid('c3',[1]);
 // 4 weekly, cash d-14, charge d-7 unpaid / 4b weekly, cash d-13, charge d-6 unpaid.
 await paidBy('p-c4','c4',[14]);await unpaid('c4',[7]);
 await paidBy('p-c4b','c4b',[13]);await unpaid('c4b',[6]);
 // 5 3-day, paid d-9, unpaid d-6 and d-3 / 5b 3-day, paid d-10, unpaid d-7, d-4, d-1.
 await paidBy('p-c5','c5',[9]);await unpaid('c5',[6,3]);
 await paidBy('p-c5b','c5b',[10]);await unpaid('c5b',[7,4,1]);
 // 5c 5-day, paid d-10, unpaid d-5 / 5d 5-day, paid d-12, unpaid d-7 and d-2.
 await paidBy('p-c5c','c5c',[10]);await unpaid('c5c',[5]);
 await paidBy('p-c5d','c5d',[12]);await unpaid('c5d',[7,2]);
 // 6 never paid weekly: loan d-8, day one netted, weekly d-1 unpaid / 6b loan d-14, day one netted, weekly d-7 unpaid.
 await paidBy('p-c6','c6',[8],8,'Net-off at Disbursement');await unpaid('c6',[1]);
 await paidBy('p-c6b','c6b',[14],14,'Net-off at Disbursement');await unpaid('c6b',[7]);
 // 7 paid ahead: one payment d-8 covering d-8 to d-5, unpaid from d-4.
 await paidBy('p-c7','c7',[8,7,6,5],8);await unpaid('c7',[4,3,2,1]);
 // 8 only df10: (default-loss) charges: no first charge, so no count.
 await charge('df10:c8','c8',pending,day(20));
 const result=await board();assert.equal(result.ok,true,JSON.stringify(result));
 const row=id=>result.items.find(x=>x.id===id);
 assert.deepEqual(Object.fromEntries(ids.map(id=>[id,[row(id).status,row(id).overdueDays,row(id).sinceLastPaymentDays,row(id).neverPaid]])),{
  c1:['long_overdue',7,8,false],c1b:['overdue',6,7,false],c2:['overdue',20,1,false],c3:['overdue',1,12,false],
  c4:['long_overdue',7,14,false],c4b:['overdue',6,13,false],c5:['overdue',6,9,false],c5b:['long_overdue',7,10,false],
  c5c:['overdue',5,10,false],c5d:['long_overdue',7,12,false],c6:['overdue',1,8,true],c6b:['long_overdue',7,14,true],
  c7:['overdue',4,8,false],c8:['overdue',20,null,null]});
 // Partition: every borrower once, each in one status; the overdue group by since (the null last), the long group by since.
 assert.equal(new Set(result.items.map(x=>x.id)).size,result.items.length);assert.equal(result.items.length,ids.length);
 assert.deepEqual(result.items.filter(x=>x.status==='overdue').map(x=>x.id),['c2','c1b','c6','c7','c5','c5c','c3','c4b','c8']);
 assert.deepEqual(result.items.filter(x=>x.status==='long_overdue').map(x=>x.id),['c1','c5b','c5d','c4','c6b']);
 // Every long overdue row is 7 or more days late and 8 or more days since a payment; the detail agrees with the board.
 assert.ok(result.items.filter(x=>x.status==='long_overdue').every(x=>x.overdueDays>=7&&x.sinceLastPaymentDays>=8));
 const three=(await detail('c3')).borrower;assert.deepEqual([three.status,three.overdueDays,three.sinceLastPaymentDays,three.neverPaid],['overdue',1,12,false]);
 const eight=(await detail('c8')).borrower;assert.deepEqual([eight.status,eight.sinceLastPaymentDays,eight.neverPaid],['overdue',null,null]);
});
// R190: the overdue group keeps the R183 order without the cap of 7: 0, 3, 7, 8, 12, then the row without a count; pages
// break inside the group at any key (the sentinel too) and resume without a repeat or a gap.
test('R190 overdue order 0, 3, 7, 8, 12, no count, then long overdue; pages resume at 8 or more and at the sentinel',async()=>{
 for(const b of ['o0','o3','o7','o8','o12','onull','long'])await borrower(b);
 await unpaid('o0',[3]);await paidBy('p-o0','o0',[0]);
 await unpaid('o3',[5]);await paidBy('p-o3','o3',[3]);
 await paidBy('p-o7','o7',[7]);await unpaid('o7',[6]);
 await paidBy('p-o8','o8',[8]);await unpaid('o8',[6]);
 await paidBy('p-o12','o12',[12]);await unpaid('o12',[1]);
 await charge('df10:onull','onull',pending,day(30));
 await paidBy('p-long','long',[10]);await unpaid('long',[9]);
 const result=await board();assert.equal(result.ok,true,JSON.stringify(result));
 const expected=[['o0','overdue',0],['o3','overdue',3],['o7','overdue',7],['o8','overdue',8],['o12','overdue',12],['onull','overdue',null],['long','long_overdue',10]];
 assert.deepEqual(result.items.map(x=>[x.id,x.status,x.sinceLastPaymentDays]),expected);
 const keysAt={2:[[7,2,3],[7,2,8],[7,2,2147483647]],4:[[7,2,8]],5:[[7,2,12]]};
 for(const limit of [1,2,3,4,5,6]){
  let cursor=null;const ids=[],keys=[];
  do{const r=await store.listCollection(owner,{cursor,limit});assert.equal(r.ok,true,JSON.stringify(r));ids.push(...r.items.map(x=>x.id));cursor=r.nextCursor;if(cursor){const c=JSON.parse(Buffer.from(cursor,'base64url').toString());keys.push([c.v,c.rank,c.days])}}while(cursor);
  assert.deepEqual(ids,expected.map(x=>x[0]),'limit '+limit);
  if(keysAt[limit])assert.deepEqual(keys,keysAt[limit],'limit '+limit);
 }
});
test('multiple repayments aggregate once per charge and preserve signed exact decimals',async()=>{await borrower('a');await charge('c1','a',partial,'2026-10-07','10.125');await charge('c2','a',partial,'2026-10-07','-2.125');await repayment('c1','10.10','0.20');await repayment('c1','2.00','0.30');await repayment('c2','-1.00','-0.25');await repayment('c2','999','999','2026-10-06');await repayment('c2','999','999',null);const r=(await board()).items[0];assert.equal(r.amountCollected,'11.35');assert.equal(r.amountRemaining,'8.000');assert.equal(r.amountDue,'19.350');const children=await detail('a');assert.equal(children.ok,true);assert.deepEqual(children.items.map(x=>[x.id,x.receivedToday]),[['c1','12.60'],['c2','-1.25']]);assert.equal(children.items[0].loanDisplayKey,'ชื่อ a - Synthetic a-฿12,000-01/10-2%')});
test('relevant null inputs propagate while empty sums and irrelevant nulls do not',async()=>{await borrower('a');await charge('c','a',pending,'2026-10-07',null,null,null);await repayment('c',null,'2');let r=(await board()).items[0];assert.equal(r.amountDue,null);assert.equal(r.amountCollected,null);assert.equal(r.amountRemaining,null);assert.equal((await detail('a')).items[0].totalPaid,null);await q('DELETE FROM "Repayments"');await q('UPDATE "Charges" SET "Charge Date"=$1',['2026-10-09']);await repayment('c','1','2');r=(await board()).items[0];assert.equal(r.amountRemaining,'0');assert.equal(r.amountDue,'3.00')});
test('candidate quality fails before eligibility; paid null date valid; orphan and other scope excluded',async()=>{await borrower('a');await borrower('b');await charge('a-good','a');await charge('bad','b','unknown','2026-10-20');assert.equal((await board()).code,'source_unavailable');assert.equal((await detail('a')).ok,true);assert.equal((await detail('b')).code,'source_unavailable');await q('UPDATE "Charges" SET "Payment Status"=$1 WHERE "Row ID"=$2',[paid,'bad']);assert.equal((await board()).ok,true);await q('UPDATE "Charges" SET "Charge Date"=NULL WHERE "Row ID"=$1',['bad']);assert.equal((await board()).code,'source_unavailable');await q('DELETE FROM "Charges" WHERE "Row ID"=$1',['bad']);await q('INSERT INTO "Charges" VALUES ($1,$2,NULL,NULL,NULL,NULL,NULL)',['orphan','missing-loan']);assert.equal((await board()).items.length,1)});
test('board and charge keyset traverse more than25 ties without missing/duplicate records',async()=>{for(let i=0;i<28;i++){const id='b'+String(i).padStart(2,'0');await borrower(id);await charge('c'+id,id,i<13?pending:i<26?partial:paid,'2026-10-07','0',i>=26?'2026-10-07':null)}let cursor=null,ids=[];do{const r=await store.listCollection(owner,{cursor});assert.equal(r.ok,true);ids.push(...r.items.map(x=>x.id));cursor=r.nextCursor}while(cursor);assert.equal(ids.length,28);assert.equal(new Set(ids).size,28);await borrower('many');for(let i=0;i<28;i++)await charge('m'+String(i).padStart(2,'0'),'many',pending,i<14?'2026-10-07':'2026-10-06');cursor=null;ids=[];do{const r=await store.getCollectionCharges(owner,'many',{cursor});assert.equal(r.ok,true);ids.push(...r.items.map(x=>x.id));cursor=r.nextCursor}while(cursor);assert.deepEqual(ids,Array.from({length:28},(_,i)=>'m'+String(i).padStart(2,'0')))});
test('Bangkok midnight invalidates old cursor and no query-selected date is accepted',async()=>{await borrower('a');await charge('c','a');instant='2026-10-07T16:59:59Z';assert.equal((await board()).businessDate,'2026-10-07');const cursor=encodeCollectionCursor({kind:'collection',businessDate:'2026-10-07',rank:0,days:0,name:'ชื่อ a',id:'a'});instant='2026-10-07T17:00:00Z';const r=await store.listCollection(owner,{cursor});assert.deepEqual(r,{ok:false,status:409,code:'business_date_changed'});assert.equal((await board()).businessDate,'2026-10-08')});
test('owner mapping identity and repeatable read remain default deny with no writes',async()=>{await borrower('a');await charge('c','a');assert.equal((await store.listCollection('wrong@example.test')).status,403);assert.equal(queries.length,0);await q('INSERT INTO "Partners" VALUES ($1,$2)',['duplicate',owner]);assert.equal((await board()).status,403);assert.equal(queries.some(s=>s.includes('WITH today_repayments')),false);await q('DELETE FROM "Partners" WHERE "Row ID"=$1',['duplicate']);await board();assert.ok(queries.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));assert.equal(queries.some(s=>/^\s*(INSERT|UPDATE|DELETE|ALTER|DROP)\b/i.test(s)),false);const c=await reader.connect();try{await assert.rejects(c.query('UPDATE "Charges" SET "Total Paid"=0'),/permission denied/)}finally{c.release()}});

test('nonfinite and out-of-public-range charge dates fail the source guard',async()=>{await borrower('a');for(const date of ['infinity','-infinity','10000-01-01']){await q('DELETE FROM "Charges"');await charge('bad','a',pending,date);assert.equal((await board()).code,'source_unavailable');assert.equal((await detail('a')).code,'source_unavailable')}});

// Real immutable forecast engine and maintained provider views; synthetic JSON inputs only.
import {readFileSync} from 'node:fs';
const migration = name => readFileSync(new URL('../../database/migrations/'+name,import.meta.url),'utf8').replaceAll('\r\n','\n');
const statement = (source,start,end=';\n') => {const from=source.indexOf(start);assert.ok(from>=0);const to=source.indexOf(end,from);assert.ok(to>=from);return source.slice(from,to+end.length)};
async function setupProviders(){
 await q(`CREATE TABLE reporting_forecast_inputs_v1(loan_id text,borrower_id text,loan jsonb,charges jsonb,reporting_date date); CREATE FUNCTION olap_reporting_date() RETURNS date LANGUAGE sql STABLE AS $$ SELECT '2026-10-07'::date $$`);
 await q(statement(migration('V45__automatic_daily_interest_after_principal_payment.sql'),'CREATE FUNCTION public.daily_interest_basis(','END $$;'));
 await q(statement(migration('V53__original_daily_interest_rate.sql'),'CREATE OR REPLACE FUNCTION public.forecast_schedule_v1(','END $$;'));
 const providers=migration('V54__oltp_upcoming_charges.sql');
 for(const name of ['events','coverage'])await q(statement(providers,'CREATE VIEW public.oltp_upcoming_charge_'+name+'_v1 AS'));
 await q(statement(migration('V56__oltp_upcoming_summary_drilldown.sql'),'CREATE VIEW public.oltp_upcoming_charge_summary_v2 AS'));
 await q('GRANT SELECT ON ALL TABLES IN SCHEMA public TO synthetic_reader');
}
beforeEach(async()=>{await q('TRUNCATE reporting_forecast_inputs_v1')});
const loanJson={status:'ยังไม่ปิดยอด',defaulted:false,start:'2026-10-01',close:null,balance:1000,daily:10,auto:true,interval:1,anchor:'2026-10-01',type:'ดอกเบี้ยรายวัน',due:null,original_rate:1,original:1000,payment:0,fixed:0,invalid:false};
async function forecast(id,b,changes={},charges=[{id:'today',date:'2026-10-07',pdue:0,idue:10,ppaid:0,ipaid:0,invalid:false}]){
 await q('INSERT INTO "Loans" VALUES ($1,$2,1000,$3,1) ON CONFLICT DO NOTHING',[id,b,'2026-10-01']);
 await q('INSERT INTO reporting_forecast_inputs_v1 VALUES ($1,$2,$3,$4,$5)',[id,b,JSON.stringify({...loanJson,...changes}),JSON.stringify(charges),'2026-10-07']);
}
const upcoming=(b,extra={})=>store.getCollectionUpcoming(owner,b,{businessDate:'2026-10-07',...extra});
test('actual forecast providers preserve first five distinct dates and all 27 fifth-date loans across pages',async()=>{
 await borrower('a',true);await charge('today','a');
 for(let i=0;i<27;i++)await forecast('future-'+String(i).padStart(2,'0'),'a');
 queries.length=0;const started=performance.now();const r=await upcoming('a');const summaryQueryCount=queries.length;console.log(JSON.stringify({fixture:'27 loans synthetic',summaryMs:Math.round(performance.now()-started),summaryQueryCount}));assert.equal(r.ok,true);assert.equal(r.previews.length,5);assert.equal(r.previews.flatMap(x=>x.items).length,125);for(const preview of r.previews){assert.equal(preview.asOf,r.asOf);assert.equal(preview.items.length,25);assert.ok(preview.nextCursor);assert.equal(preview.totalCharge,r.items.find(x=>x.dueDate===preview.dueDate).totalCharge);}assert.equal(r.reviewRequired,false);assert.equal(r.horizonEnd,'2027-01-07');
 assert.deepEqual(r.items.map(x=>x.dueDate),['2026-10-08','2026-10-09','2026-10-10','2026-10-11','2026-10-12']);
 assert.ok(r.items.every(x=>Number(x.totalCharge)===270));
 queries.length=0;const first=await upcoming('a',{dueDate:'2026-10-12'});assert.equal(queries.length,summaryQueryCount);assert.deepEqual(first.items,r.previews[4].items);assert.equal(first.nextCursor,r.previews[4].nextCursor);assert.equal(first.items.length,25);assert.equal(Number(first.totalCharge),270);assert.ok(first.nextCursor);assert.ok(first.items.every(x=>x.basis==='Projected'));
 const second=await upcoming('a',{dueDate:'2026-10-12',cursor:first.nextCursor});assert.equal(second.items.length,2);assert.equal(second.nextCursor,null);assert.equal(Number(second.totalCharge),270);assert.equal(new Set([...first.items,...second.items].map(x=>x.id)).size,27);
 assert.equal((await upcoming('a',{dueDate:'2026-10-13'})).status,404);
 assert.equal((await upcoming('other',{dueDate:'2026-10-12',cursor:first.nextCursor})).status,400);
});
test('actual provider recorded settlement/review bases, exact decimals, genuine empty and excluded parent',async()=>{
 await borrower('a');await charge('today','a');
 await forecast('manual','a',{auto:false},[{id:'future',date:'2026-10-09',pdue:100,idue:2.125,ppaid:0,ipaid:0,invalid:false}]);
 let r=await upcoming('a');assert.equal(r.reviewRequired,false);assert.equal(r.items[0].totalCharge,'102.125');assert.equal((await upcoming('a',{dueDate:'2026-10-09'})).items[0].basis,'Recorded settlement');
 await q(`UPDATE reporting_forecast_inputs_v1 SET loan=loan||'{"status":"ปิดยอดแล้ว"}'::jsonb`);
 r=await upcoming('a');assert.equal(r.reviewRequired,true);assert.equal((await upcoming('a',{dueDate:'2026-10-09'})).items[0].basis,'Recorded - review status');
 await q('TRUNCATE reporting_forecast_inputs_v1');r=await upcoming('a');assert.equal(r.ok,true);assert.deepEqual(r.items,[]);assert.equal(r.reviewRequired,false);
 await borrower('not-member');assert.equal((await upcoming('not-member')).status,404);
});
test('Upcoming midnight and owner checks remain separate from provider data',async()=>{
 await borrower('a');await charge('today','a');await forecast('future','a');
 queries.length=0;assert.equal((await store.getCollectionUpcoming('wrong@example.test','a',{businessDate:'2026-10-07'})).status,403);assert.equal(queries.length,0);
 instant='2026-10-07T17:00:00Z';assert.equal((await upcoming('a')).status,409);
});

test('search reaches beyond the first directory page and preserves view-specific eligibility and amounts',async()=>{
 for(let i=0;i<30;i++){const id='search-'+String(i).padStart(2,'0');await borrower(id);await charge('c-'+id,id)}
 await borrower('search-hidden',true);await charge('c-hidden','search-hidden');await borrower('search-excluded');await charge('c-excluded','search-excluded',paid,'2026-10-01','0',null);
 await q('UPDATE "Borrowers" SET "Borrower Name"=$1,"Description"=$2 WHERE "Row ID" IN ($3,$4,$5)',['ค้นหาเป้าหมาย','Unique English NEEDLE','search-29','search-hidden','search-excluded']);
 assert.equal((await store.listBorrowers(owner,{limit:25})).items.some(x=>x.id==='search-29'),false);
 const directory=await store.listBorrowers(owner,{q:'needle',limit:25});assert.deepEqual(directory.items.map(x=>x.id),['search-29','search-excluded']);
 const unfiltered=await board();const filtered=await store.listCollection(owner,{q:' ค้นหาเป้าหมาย ',limit:25});assert.deepEqual(filtered.items.map(x=>x.id),['search-29','search-hidden']);for(const row of filtered.items){assert.deepEqual(row,{...unfiltered.items.find(x=>x.id===row.id),groupRemaining:'200.50',groupCollected:'0'});assert.equal(unfiltered.items.find(x=>x.id===row.id).groupRemaining,'3107.75');}
 assert.deepEqual((await store.listCollection(owner,{q:'nEeDlE',limit:25})).items,filtered.items);
 await charge('bad-unmatched','search-00','unexpected');assert.equal((await store.listCollection(owner,{q:'needle'})).code,'source_unavailable');
});

test('search uses literal substrings in separate physical fields, with unchanged null and whitespace semantics',async()=>{
 for(const id of ['literal','plain','split','nulls']){await borrower(id);await charge('c-'+id,id)}
 await q('UPDATE "Borrowers" SET "Borrower Name"=$1,"Description"=$2 WHERE "Row ID"=$3',["ร้อย%_\\'quote",'MiXeD  Space','literal']);
 await q('UPDATE "Borrowers" SET "Borrower Name"=$1,"Description"=$2 WHERE "Row ID"=$3',['ร้อยxxxx','mixed space','plain']);
 await q('UPDATE "Borrowers" SET "Borrower Name"=$1,"Description"=$2 WHERE "Row ID"=$3',['alpha','beta','split']);await q('UPDATE "Borrowers" SET "Borrower Name"=NULL,"Description"=NULL WHERE "Row ID"=$1',['nulls']);
 for(const query of ['%', '_', "\\'",'mixed  space'])for(const list of [store.listBorrowers,store.listCollection])assert.deepEqual((await list(owner,{q:query})).items.map(x=>x.id),['literal']);
 for(const list of [store.listBorrowers,store.listCollection]){assert.equal((await list(owner,{q:'alpha - beta'})).items.length,0);assert.equal((await list(owner,{q:'   '})).items.length,4);assert.equal((await list(owner,{q:"' OR 1=1 --"})).items.length,0)}
});

test('filtered keyset pagination crosses groups without duplicates and rejects a different bound query',async()=>{
 for(let i=0;i<29;i++){const id='match-'+String(i).padStart(2,'0');await borrower(id);await q('UPDATE "Borrowers" SET "Has Active Loan"=$1,"Creation Date"=$2 WHERE "Row ID"=$3',[i<12?true:i<24?false:null,i%3?'2026-01-01':null,id]);await charge('c-'+id,id,i<10?pending:i<20?partial:paid,'2026-10-07',i<20?'100':'0',i<20?null:'2026-10-07')}
 for(const list of [store.listBorrowers,store.listCollection]){const first=await list(owner,{q:'match-',limit:25});assert.equal(first.items.length,25);assert.ok(first.nextCursor);const second=await list(owner,{q:'match-',limit:25,cursor:first.nextCursor});assert.equal(second.items.length,4);assert.equal(second.nextCursor,null);assert.equal(new Set([...first.items,...second.items].map(x=>x.id)).size,29);assert.deepEqual([...first.items,...second.items],(await list(owner,{q:'match-',limit:100})).items);assert.equal((await list(owner,{q:'MATCH-',cursor:first.nextCursor})).status,400)}
});

test('malformed legacy ranks and invalid search reject before SQL; old borrower cursor works but obsolete Collection cursor rejects',async()=>{
 await borrower('a');await borrower('b');await charge('ca','a');await charge('cb','b');const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
 for(const rank of [undefined,null,-1,3]){const before=queries.length;const result=await store.listBorrowers(owner,{cursor:encode({v:2,rank,createdDate:'2026-01-01',id:'a'})});assert.equal(result.status,400);assert.equal(queries.length,before)}
 for(const list of [store.listBorrowers,store.listCollection])for(const query of ['a\n','\u0000','x'.repeat(101),' '.repeat(513)]){const before=queries.length;assert.equal((await list(owner,{q:query})).status,400);assert.equal(queries.length,before)}
 const oldBorrower=encode({v:2,rank:0,createdDate:'2026-01-01',id:'a'});assert.deepEqual((await store.listBorrowers(owner,{cursor:oldBorrower})).items.map(x=>x.id),['b']);assert.equal((await store.listBorrowers(owner,{cursor:oldBorrower,q:'b'})).status,400);
 const oldCollection=encode({v:1,kind:'collection',businessDate:'2026-10-07',rank:0,id:'a'});assert.equal((await store.listCollection(owner,{cursor:oldCollection})).status,400);assert.equal((await store.listCollection(owner,{cursor:oldCollection,q:'b'})).status,400);
});

test('directory hide-only-TRUE contract covers null/false paging search detail and borrower-scoped loans',async()=>{
 await q(`ALTER TABLE "Loans" ADD COLUMN IF NOT EXISTS "Due Date" date, ADD COLUMN IF NOT EXISTS "Close Date" date, ADD COLUMN IF NOT EXISTS "Loan Type" text, ADD COLUMN IF NOT EXISTS "Loan Status" text, ADD COLUMN IF NOT EXISTS "Outstanding Principal" numeric, ADD COLUMN IF NOT EXISTS "Total Principal Received" numeric, ADD COLUMN IF NOT EXISTS "Total Interest Received" numeric, ADD COLUMN IF NOT EXISTS "Total Amount Received" numeric, ADD COLUMN IF NOT EXISTS "Defaulted" boolean, ADD COLUMN IF NOT EXISTS "Auto Charge Enabled" boolean, ADD COLUMN IF NOT EXISTS "Default Loss Amount" numeric`);
 for(let i=0;i<30;i++){const id='visibility-'+String(i).padStart(2,'0');await q('INSERT INTO "Borrowers" VALUES ($1,$2,$3,$4,$5,true,0,1000,NULL)',[id,'ชื่อสังเคราะห์ '+i,'Visibility fixture '+i,i%2?false:null,'2026-01-01']);await q('INSERT INTO "Loans" ("Row ID","Ref Borrowers","Principal Amount","Loan Date","Original Daily Interest Rate","Loan Status") VALUES ($1,$2,12000,$3,2,$4)',['loan-'+id,id,'2026-10-01','ยังไม่ปิดยอด']);await charge('c-'+id,id)}
 await q('INSERT INTO "Borrowers" VALUES ($1,$2,$3,true,$4,true,0,1000,NULL)',['visibility-hidden','ชื่อสังเคราะห์ปิดบัง','Visibility fixture hidden','2026-01-01']);await q('INSERT INTO "Loans" ("Row ID","Ref Borrowers","Principal Amount","Loan Date","Original Daily Interest Rate") VALUES ($1,$2,12000,$3,2)',['loan-visibility-hidden','visibility-hidden','2026-10-01']);await charge('c-hidden','visibility-hidden');
 for(const query of ['', 'visibility fixture']){const first=await store.listBorrowers(owner,{q:query,limit:25});assert.equal(first.ok,true);assert.equal(first.items.length,25);const second=await store.listBorrowers(owner,{q:query,limit:25,cursor:first.nextCursor});assert.equal(second.items.length,5);const ids=[...first.items,...second.items].map(x=>x.id);assert.equal(new Set(ids).size,30);assert.ok(ids.includes('visibility-00'));assert.ok(ids.includes('visibility-01'));assert.ok(!ids.includes('visibility-hidden'))}
 for(const id of ['visibility-00','visibility-01']){assert.equal((await store.getBorrower(owner,id)).ok,true);assert.equal((await store.listLoans(owner,id)).items[0].id,'loan-'+id);assert.equal((await store.getLoan(owner,id,'loan-'+id)).ok,true)}
 assert.equal((await store.getBorrower(owner,'visibility-hidden')).status,404);assert.equal((await store.listLoans(owner,'visibility-hidden')).status,404);assert.equal((await store.getLoan(owner,'visibility-hidden','loan-visibility-hidden')).status,404);assert.equal((await store.getLoan(owner,'visibility-00','loan-visibility-01')).status,404);
 const collectionBefore=(await store.listCollection(owner,{limit:100})).items;assert.equal(collectionBefore.length,31);await q('UPDATE "Borrowers" SET "Hidden Flag"=TRUE WHERE "Row ID"=$1',['visibility-00']);assert.equal((await store.getBorrower(owner,'visibility-00')).status,404);assert.equal((await store.listLoans(owner,'visibility-00')).status,404);assert.equal((await store.getLoan(owner,'visibility-00','loan-visibility-00')).status,404);assert.deepEqual((await store.listCollection(owner,{limit:100})).items,collectionBefore);
 const before=queries.length;assert.equal((await store.listBorrowers('not-owner@example.test')).status,403);assert.equal(queries.length,before);
});


test('Collection sorts within status by borrower name then ID across tied and null-name page boundaries',async()=>{
 const fixtures=[['z','Alpha',pending],['b','Beta',pending],['a','Beta',pending],['n',null,pending],['partial','Alpha',partial],['paid','Alpha',paid],['thai','สมชาย',pending]];
 for(const [id,name,status]of fixtures){await borrower(id);await q('UPDATE "Borrowers" SET "Borrower Name"=$1 WHERE "Row ID"=$2',[name,id]);await charge('charge-'+id,id,status,'2026-10-07',status===paid?'0':'100',status===paid?'2026-10-07':null)}
 const ids=[];let cursor=null;
 do{const page=await store.listCollection(owner,{limit:1,cursor});assert.equal(page.ok,true);ids.push(...page.items.map(x=>x.id));cursor=page.nextCursor}while(cursor);
 assert.deepEqual(ids,['n','z','a','b','thai','partial','paid']);
 assert.deepEqual(ids,(await board()).items.map(x=>x.id));
});

import {readLoanRelated} from '../../services/business/loan-related.mjs';
test('loan-related real SQL pages newest dates before undated ties and preserves direct/allocation payment membership',async()=>{
 await q(`ALTER TABLE "Charges" ADD COLUMN "Principal Due" numeric, ADD COLUMN "Interest Due" numeric, ADD COLUMN "Notes" text;`); // R137: "Repayments"."Ref Payment" and "Payments" are in the shared fixture schema.
 await borrower('related');await borrower('other');
 const fixtures=[['a-old','2026-10-01'],['z-new','2026-10-07'],['b-new','2026-10-07'],['a-null',null],['b-null',null]];
 for(const [id,date]of fixtures){await charge(id,'related',pending,date);await q('INSERT INTO "Payments" ("Row ID","Ref Target Loan","Payment Date","Amount Received") VALUES ($1,$2,$3,1)',[id,'loan-related',date])}
 await charge('excluded','other');await q('INSERT INTO "Payments" ("Row ID","Ref Target Loan","Payment Date","Amount Received") VALUES ($1,$2,$3,1)',['excluded','loan-other','2026-10-08']);
 await q('INSERT INTO "Payments" ("Row ID","Ref Target Loan","Payment Date","Amount Received") VALUES ($1,$2,$3,1)',['allocated','loan-other','2026-10-06']);
 for(let i=0;i<2;i++)await q('INSERT INTO "Repayments" ("Ref Charges","Payment Date","Principal Paid","Interest Paid","Ref Payment") VALUES ($1,$2,1,0,$3)',['a-old','2026-10-06','allocated']);
 const client=await reader.connect();
 try{for(const kind of ['charges','payments']){
  const ids=[];let cursor=null;
  do{const page=await readLoanRelated(client,'loan-related',kind,{limit:1,cursor});ids.push(...page.items.map(x=>x.id));cursor=page.nextCursor}while(cursor);
  assert.deepEqual(ids,kind==='charges'?['b-new','z-new','a-old','a-null','b-null']:['b-new','z-new','allocated','a-old','a-null','b-null']);
  assert.deepEqual(ids,(await readLoanRelated(client,'loan-related',kind,{limit:100})).items.map(x=>x.id));
 }
 assert.equal(await readLoanRelated(client,'missing','charges'),null);
 }finally{client.release()}
});

// R219: a payment that paid charges of two loans lists on each loan the share it applied there (principal + interest of its
// repayments on that loan's charges) with the whole payment as paymentAmount; a one-loan payment keeps Amount Received.
test('loan-related payments list each loan its share of a payment across loans; one-loan payments are unchanged',async()=>{
 await q(`ALTER TABLE "Charges" ADD COLUMN IF NOT EXISTS "Principal Due" numeric, ADD COLUMN IF NOT EXISTS "Interest Due" numeric, ADD COLUMN IF NOT EXISTS "Notes" text;`);
 await borrower('split');await q('INSERT INTO "Loans" VALUES ($1,$2,12000,$3,2)',['loan-split2','split','2026-10-02']);
 await charge('s1','split');await charge('s2','split2');
 const pay=(id,amount,method='Bank Transfer',target=null)=>q('INSERT INTO "Payments" ("Row ID","Ref Target Loan","Payment Date","Amount Received","Payment Method") VALUES ($1,$2,$3,$4,$5)',[id,target,'2026-10-07',amount,method]);
 await pay('offset',100,'Referral Rebate Offset');await repayment('s1','0','50','2026-10-07','offset');await repayment('s2','0','50','2026-10-07','offset');
 await pay('lump',300);await repayment('s1','100','20','2026-10-07','lump');await repayment('s2','0','180','2026-10-07','lump');
 await pay('single',75.5);await repayment('s1','25','25','2026-10-07','single');
 await pay('closing',40,'Cash','loan-split2');
 const client=await reader.connect();
 try{
  const list=async loan=>Object.fromEntries((await readLoanRelated(client,loan,'payments',{limit:100})).items.map(x=>[x.id,[Number(x.amount),x.paymentAmount===null?null:Number(x.paymentAmount)]]));
  assert.deepEqual(await list('loan-split'),{offset:[50,100],lump:[120,300],single:[75.5,null]});
  assert.deepEqual(await list('loan-split2'),{offset:[50,100],lump:[180,300],closing:[40,null]});
 }finally{client.release()}
});

// R110: a future charge part-paid today (the partial last charge of a pay-forward payment) is received money, not a due
// amount: with nothing else today the borrower is not "Partially paid", and a charge due today still is.
test('a future charge part-paid today does not make the borrower Partially paid',async()=>{
 for(const id of ['forward','duepart'])await borrower(id);
 await charge('c-forward','forward',partial,'2026-10-08','50','2026-10-07','50');await repayment('c-forward','0','50');
 await charge('c-duepart','duepart',partial,'2026-10-07','50','2026-10-07','50');await repayment('c-duepart','0','50');
 const result=await board();assert.equal(result.ok,true);
 const row=id=>result.items.find(x=>x.id===id);
 assert.notEqual(row('forward').status,'partially_paid',JSON.stringify(row('forward')));
 assert.equal(Number(row('forward').amountRemaining),0);assert.equal(Number(row('forward').amountCollected),50);
 assert.equal(row('duepart').status,'partially_paid');assert.equal(Number(row('duepart').amountRemaining),50);
});
