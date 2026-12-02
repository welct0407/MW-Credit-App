import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {readOfflineDatasetChunk,readOfflineStamp,markOfflineReference,readRecordsTargeted,readCollectionTargeted,readCashTargeted,resolveCashScope,dayTraversal,WALK_PACK} from '../../services/business/offline-dataset-chunks.mjs';
import {offlineDeterministicPages} from '../../services/business/offline-dataset-delta.mjs';

// R197 drift guard (permanent) on a disposable PostgreSQL database at migration head (never DEV or PROD).
// MW_V4_LAB_URL=postgres://postgres@127.0.0.1:5498/loan_manager_dev node --test tests/integration/offline-walk-batch-lab.test.mjs
// R197 fetches a page's rows in batches (read-ahead through the bulk client, the forecast and the list of account-days
// once per request). The reference is the way every page was fetched before: one parent after another through the
// single-row providers, the forecast and the next account-day by a paged statement (markOfflineReference; the same
// row-to-patch code). On one snapshot, for every phase, page and packing of all four domains, the day-change plans and
// the targeted deltas, the patches and the next state must be the same bytes.
const url=process.env.MW_V4_LAB_URL;
const lab=url?new URL(url):null;
const disposable=!!lab&&['127.0.0.1','localhost'].includes(lab.hostname)&&lab.pathname==='/loan_manager_dev';
const skip=!disposable&&'set MW_V4_LAB_URL to a disposable 127.0.0.1 loan_manager_dev';
const actor={issuer:'synthetic',subject:'owner',partnerId:'lab-partner'};
const snapshot=async(client,work)=>{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');try{return await work()}finally{await client.query('ROLLBACK')}};
/** Counts the statements a read sends (the bulk client's batched statement counts once). */
const counting=client=>{const counter={statements:0,query:(...args)=>{counter.statements++;return client.query(...args)}};return counter};
/** R197 type guard: every ordered batched statement (rows through row_to_json) is read a second time through the driver,
 * and the JSON type of each column is compared with the driver's. A column whose types differ would be other bytes than
 * the row-by-row read; the one tolerated column is the payment draft's invalidComponents (a bigint count, read only
 * through Number() and never emitted; services/business/offline-dataset.mjs). */
const typeOf=value=>value===null||value===undefined?null:value instanceof Date?'date':Array.isArray(value)?'array':typeof value;
function typeChecking(client,mismatches,seen){
 return {query:async(sql,params)=>{
  const result=await client.query(sql,params),inner=typeof sql==='string'&&sql.includes('json_agg(row_to_json(source))')?/FROM \((.*)\) source\) AS values FROM jsonb_array_elements/s.exec(sql)?.[1]:null;
  if(inner&&!seen.has(inner)){
   const driver=(await client.query(`SELECT source.* FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS batch(args,ordinality) CROSS JOIN LATERAL (${inner}) source`,params)).rows,json=result.rows.flatMap(row=>row.values);
   if(driver.length&&json.length)seen.add(inner);
   const types=rows=>{const map=new Map();for(const row of rows)for(const [column,value] of Object.entries(row)){const type=typeOf(value);if(type){if(!map.has(column))map.set(column,new Set());map.get(column).add(type)}}return map};
   const a=types(driver),b=types(json);for(const [column,expected] of a){const got=b.get(column);if(got&&[...expected].sort().join()!==[...got].sort().join())mismatches.add(`${column}: ${[...expected].sort().join('|')} through the driver, ${[...got].sort().join('|')} through row_to_json`)}
  }
  return result;
 }};
}
const decode=cursor=>cursor===null?null:JSON.parse(Buffer.from(cursor,'base64url').toString());
/** The first difference of two patch lists by position, key and path (never the values: they may be large). */
const stampless=patches=>JSON.parse(JSON.stringify(patches,(key,value)=>key==='asOf'?null:value));
function sameBytes(actual,expected,label){
 // asOf is the read time of each answer (some providers read the wall clock, so two reads of one snapshot differ): it is
 // envelope metadata, left out of content hashes too (canonicalDeltaValue), and is left out here.
 actual=stampless(actual);expected=stampless(expected);
 if(JSON.stringify(actual)===JSON.stringify(expected))return;
 assert.equal(actual.length,expected.length,label+': number of patches');
 for(const [index,patch] of expected.entries()){const other=actual[index],{value:_a,...head}=other,{value:_b,...wanted}=patch;
  assert.deepEqual(head,wanted,`${label}: patch ${index}`);
  if(JSON.stringify(other.value)!==JSON.stringify(patch.value)){const rows=Array.isArray(patch.value)?patch.value:[patch.value],got=Array.isArray(other.value)?other.value:[other.value],at=rows.findIndex((row,n)=>JSON.stringify(row)!==JSON.stringify(got[n]));
   const fields=rows[at]&&got[at]&&typeof rows[at]==='object'?Object.keys({...rows[at],...got[at]}).filter(field=>JSON.stringify(rows[at][field])!==JSON.stringify(got[at][field])):[];
   assert.fail(`${label}: patch ${index} (${patch.key} ${JSON.stringify(patch.path??[])}) differs at row ${at} of ${rows.length}/${got.length}; fields ${fields.join(', ')||'(row)'}`)}}
 assert.fail(label+': differs');
}
/** The fixture the comparison needs, created once per database (rows are named by the run's id). */
async function fixtures(client){
 const q=(sql,params)=>client.query(sql,params);
 if(!(await q(`SELECT 1 FROM public."Cash Accounts" WHERE "Row ID"='CI-DAD'`)).rowCount)await q(readFileSync(new URL('../../scripts/database/Test-CashAccountFixtures.sql',import.meta.url),'utf8').replace(/^\\.*$/gm,''));
 if(!(await q('SELECT 1 FROM public."Statistics"')).rowCount)await q(`INSERT INTO "Statistics"("Row ID","Statistics ID") VALUES ('lab-statistics','lab')`);
 if(!(await q(`SELECT 1 FROM public."Partners" WHERE "Row ID"='lab-partner'`)).rowCount)await q(`INSERT INTO "Partners"("Row ID","Partner Role","Partner Name") VALUES ('lab-partner','B','Lab partner')`);
 const id=randomUUID().slice(0,8),name=kind=>`WB-${kind}-${id}`;
 await q(`INSERT INTO "Partners"("Row ID","Partner Role") VALUES ($1,'A')`,[name('P')]);
 await q(`INSERT INTO "Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES ($1,$2,current_date,'Contribution',10000000::money)`,[name('C'),name('P')]);
 const borrower=async(kind,loans=1)=>{await q(`INSERT INTO "Borrowers"("Row ID","Borrower Name","Description") VALUES ($1,$2,$3)`,[name(kind),'ลูกค้า '+kind+' '+id,'Batch '+kind]);for(let n=0;n<loans;n++)await q(`INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled") VALUES ('CI-LISA',$1,$2,current_date-400,1000::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false)`,[name(kind+'-L'+n),name(kind)]);return name(kind)};
 // due: charge dates before the business day (Bangkok); future: after it. One charge a day, so the date order is total.
 const charges=(kind,loan,due,future)=>q(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") SELECT $1||'-'||lpad(n::text,4,'0'),$2,CASE WHEN n<=$3 THEN bkk.day-n ELSE bkk.day+(n-$3) END,3::money,1::money FROM generate_series(1,$3::int+$4::int) n,(SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date AS day) bkk`,[name(kind+'-CH'),name(kind+'-L'+loan),due,future]);
 const replica=async work=>{await q('BEGIN');await q('SET LOCAL session_replication_role=replica');try{await work();await q('COMMIT')}catch(error){await q('ROLLBACK');throw error}};
 // No charge at all; exactly 100 in a scope; more than 100 in every scope (and a loan with more than 100 related rows).
 const none=await borrower('NONE',0),hundred=await borrower('HUNDRED');await charges('HUNDRED',0,100,100);
 const many=await borrower('MANY',2);await charges('MANY',0,130,105);
 // An invalid component (a repayment without its principal) on a due charge only, and on a future charge only: fixture
 // rows written with triggers off, as a legacy import left them.
 const dueOnly=await borrower('DUE-INVALID');await charges('DUE-INVALID',0,2,2);
 const futureOnly=await borrower('FUTURE-INVALID');await charges('FUTURE-INVALID',0,2,2);
 await replica(async()=>{
  await q(`INSERT INTO "Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES ($1,$2,$3,current_date,NULL,1::money)`,[name('R-DUE'),name('DUE-INVALID-L0'),name('DUE-INVALID-CH')+'-0001']);
  await q(`INSERT INTO "Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES ($1,$2,$3,current_date,NULL,1::money)`,[name('R-FUTURE'),name('FUTURE-INVALID-L0'),name('FUTURE-INVALID-CH')+'-0003']);
  // A payment without a borrower (an orphan a legacy import left).
  await q(`INSERT INTO "Payments"("Ref Received By Cash Account","Row ID","Status","Ref Borrower","Amount Received","Payment Date","Allocation Method") VALUES ('CI-DAD',$1,'Posted',NULL,20::money,current_date,'Lump Sum')`,[name('PAY-NOBODY')]);
 });
 // A blocked borrower: a payment still processing.
 const blocked=await borrower('BLOCKED');await charges('BLOCKED',0,2,1);
 await replica(()=>q(`INSERT INTO "Payments"("Ref Received By Cash Account","Row ID","Status","Ref Borrower","Amount Received","Payment Date","Allocation Method") VALUES ('CI-DAD',$1,'Processing',$2,20::money,current_date,'Lump Sum')`,[name('PAY-BLOCKED'),blocked]));
 // An ordinary borrower with a posted payment (allocations, repayments, a receipt row).
 const paid=await borrower('PAID');await charges('PAID',0,3,1);
 // The lump-sum trigger posts it against the oldest charges (two charges of 4).
 await q(`INSERT INTO "Payments"("Ref Received By Cash Account","Row ID","Status","Ref Borrower","Amount Received","Payment Date","Allocation Method") VALUES ('CI-DAD',$1,'Processing',$2,8::money,current_date,'Lump Sum')`,[name('PAY-PAID'),paid]);
 assert.equal((await q(`SELECT "Status" AS status FROM public."Payments" WHERE "Row ID"=$1`,[name('PAY-PAID')])).rows[0].status,'Posted');
 // R198: 70 posted payments of one borrower (three pages of 32, so the version read-ahead spans pages), each posted by
 // the lump-sum trigger against the oldest charge, and a daily-interest loan with automatic charges (forecast rows).
 const payer=await borrower('PAYER');await charges('PAYER',0,80,0);
 for(let n=1;n<=70;n++)await q(`INSERT INTO "Payments"("Ref Received By Cash Account","Row ID","Status","Ref Borrower","Amount Received","Payment Date","Allocation Method") VALUES ('CI-DAD',$1,'Processing',$2,4::money,current_date,'Lump Sum')`,[name('PAY-N')+'-'+String(n).padStart(3,'0'),payer]);
 await q(`INSERT INTO "Borrowers"("Row ID","Borrower Name","Description") VALUES ($1,$2,'Batch forecast')`,[name('FORECAST'),'ลูกค้า forecast '+id]);
 await q(`INSERT INTO "Loans"("Row ID","Ref Borrowers","Ref Disbursed From Cash Account","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled","Current Daily Interest","Interest Payment Interval") VALUES($1,$2,'CI-LISA',current_date-7,10000::money,'ยังไม่ปิดยอด','ดอกเบี้ยรายวัน',false,300::money,3)`,[name('FORECAST-L0'),name('FORECAST')]);
 await q(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES ($1,$2,current_date-1,0::money,900::money)`,[name('FORECAST-CH'),name('FORECAST-L0')]);
 await q(`UPDATE "Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"=$1`,[name('FORECAST-L0')]);
 // A statement with a continuation: more than 100 movements of one account on one day.
 await q(`INSERT INTO "Cash Ledger"("Row ID","Movement Date","Movement Type","Amount","Ref From Cash Holder","Ref To Cash Holder","Ref From Cash Account","Ref To Cash Account") SELECT $1||'-'||lpad(n::text,4,'0'),current_date,'Cash Handover',1,(SELECT "Ref Cash Holder" FROM "Cash Accounts" WHERE "Row ID"='CI-DAD'),(SELECT "Ref Cash Holder" FROM "Cash Accounts" WHERE "Row ID"='CI-LISA'),'CI-DAD','CI-LISA' FROM generate_series(1,105) n`,[name('G')]);
 return {id,none,hundred,many,dueOnly,futureOnly,blocked,paid,ledger:Array.from({length:105},(_,n)=>name('G')+'-'+String(n+1).padStart(4,'0'))};
}
let prepared=null;
const prepare=client=>prepared??=fixtures(client);
const domains=['records','collection','cash','management'];
test('R197 every page of every phase is the same bytes fetched in batches and fetched the former way (walks and day-change plans)',{skip},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 try{
  const mismatches=new Set(),templates=new Set(),checked=typeChecking(client,mismatches,templates);
  const f=await prepare(client),report=[],yesterday=new Date(Date.now()+7*3600000-86400000).toISOString().slice(0,10);
  for(const traversal of [...domains,...['records','cash','management'].map(domain=>dayTraversal(domain,yesterday))]){
   // One snapshot for the whole comparison: the reference and the batched read of each page see the same rows.
   await snapshot(client,async()=>{
    let cursor=null,pages=0,ms={reference:0,batched:0},statements={reference:0,batched:0};const phases=new Map();
    for(let step=0;step<5000;step++){
     const old=counting(client),now=counting(checked),t0=performance.now();
     const reference=await readOfflineDatasetChunk(old,actor,traversal,cursor,{singlePage:true,reference:true}),t1=performance.now();
     const batched=await readOfflineDatasetChunk(now,actor,traversal,cursor,{singlePage:true}),t2=performance.now();
     const phase=decode(cursor)?.phase??0,label=`${traversal} phase ${phase} page ${step}`;
     sameBytes(batched.patches,reference.patches,label);assert.equal(batched.nextCursor,reference.nextCursor,label+': next state');assert.equal(batched.complete,reference.complete,label);
     const entry=phases.get(phase)??{reference:0,batched:0,pages:0};entry.reference+=t1-t0;entry.batched+=t2-t1;entry.pages++;phases.set(phase,entry);
     ms.reference+=t1-t0;ms.batched+=t2-t1;statements.reference+=old.statements;statements.batched+=now.statements;pages++;
     if(batched.complete)break;cursor=batched.nextCursor;
    }
    // The lab database is local (a round trip costs nothing); `at 5 ms` adds 5 ms per statement, about a round trip to
    // the shared-core instance, as an estimate of what the batching saves there.
    report.push(`${traversal}: ${pages} pages, ${Math.round(ms.reference)} ms and ${statements.reference} statements before, ${Math.round(ms.batched)} ms and ${statements.batched} statements batched (at 5 ms a round trip: ${Math.round(ms.reference+5*statements.reference)}→${Math.round(ms.batched+5*statements.batched)} ms); phases over 50 ms before: ${[...phases].filter(([,entry])=>entry.reference>50).map(([phase,entry])=>`${phase}: ${Math.round(entry.reference)}→${Math.round(entry.batched)} ms/${entry.pages}p`).join(', ')||'none'}`);
   });
  }
  // The fixture's edge cases are really in the walk (a comparison of two empty results proves nothing).
  await snapshot(client,async()=>{
   const drafts={},related={};let cursor=null,continued=0;
   for(let step=0;step<5000;step++){const chunk=await readOfflineDatasetChunk(client,actor,'records',cursor,{singlePage:true});
    for(const patch of chunk.patches){if(patch.key==='paymentDrafts'&&patch.mode==='replace')drafts[patch.path.join('|')]=patch.value;if(patch.key==='paymentDrafts'&&patch.mode==='append')drafts[patch.path.slice(0,2).join('|')].count=(drafts[patch.path.slice(0,2).join('|')].count??0)+patch.value.length;if(patch.key==='loanRelated')related[patch.path.join('|')]=(related[patch.path.join('|')]??0)+patch.value.length}
    if(chunk.complete)break;cursor=chunk.nextCursor}
   const draft=(borrower,scope)=>drafts[borrower+'|'+scope];
   assert.equal(draft(f.none,'due').count??0,0);assert.equal(draft(f.hundred,'due').count,100);assert.equal(draft(f.hundred,'future').count,100);assert.equal(draft(f.hundred,'all').count,200);
   assert.equal(draft(f.many,'due').count,130);assert.equal(draft(f.many,'future').count,105);assert.equal(draft(f.many,'all').count,235);
   assert.deepEqual([draft(f.dueOnly,'due').draftError,draft(f.dueOnly,'future').draftError,draft(f.dueOnly,'all').draftError],['source_unavailable',undefined,'source_unavailable'],'invalid in due only');
   assert.deepEqual([draft(f.futureOnly,'due').draftError,draft(f.futureOnly,'future').draftError,draft(f.futureOnly,'all').draftError],[undefined,'source_unavailable','source_unavailable'],'invalid in future only');
   for(const scope of ['due','future','all'])assert.equal(draft(f.blocked,scope).draftError,'payment_requires_reconciliation');
   assert.ok(Array.isArray(draft(f.many,'all').upcoming)||draft(f.many,'all').upcoming===undefined);
   assert.ok(Object.entries(related).some(([key,count])=>key.endsWith('|charges')&&count>100),'a loan with more than 100 related rows');
   cursor=null;for(let step=0;step<5000;step++){const chunk=await readOfflineDatasetChunk(client,actor,'cash',cursor,{singlePage:true});if(decode(chunk.nextCursor)?.state?.cursor)continued++;if(chunk.complete)break;cursor=chunk.nextCursor}
   assert.ok(continued>=1,'a statement with a continuation');
   // R198: the forecast phases and the payment pages are not empty (the batch version read spans three pages).
   let forecastEntries=0,forecastEvents=0,paymentRows=0;cursor=null;for(let step=0;step<5000;step++){const chunk=await readOfflineDatasetChunk(client,actor,'collection',cursor,{singlePage:true});for(const patch of chunk.patches)if(patch.key==='borrowerUpcomingByKey'){if(patch.mode==='replace')forecastEntries++;else forecastEvents+=patch.value.length}if(chunk.complete)break;cursor=chunk.nextCursor}
   assert.ok(forecastEntries>=1&&forecastEvents>=1,`forecast entries ${forecastEntries}, events ${forecastEvents}`);
   cursor=null;for(let step=0;step<5000;step++){const chunk=await readOfflineDatasetChunk(client,actor,'records',cursor,{deterministicPages:32});for(const patch of chunk.patches)if(patch.key==='payments'){paymentRows+=patch.value.length;assert.ok(patch.value.every(row=>/^[a-f0-9]{64}$/.test(row.version)))}if(chunk.complete)break;cursor=chunk.nextCursor}
   assert.ok(paymentRows>=70,'payments in the walk: '+paymentRows);
   assert.equal((await client.query(`SELECT 1 FROM public."Payments" WHERE "Ref Borrower" IS NULL`)).rowCount>0,true,'a payment without a borrower');
  });
  // The type guard: batched statements were seen, and no column but the tolerated one changes type on the way.
  assert.ok(templates.size>=5,'batched statement templates checked against the driver: '+templates.size);
  assert.deepEqual([...mismatches].sort(),['invalidComponents: string through the driver, number through row_to_json'],'batched columns whose JSON type differs from the driver type');
  console.log(report.join('\n'));console.log('type guard: '+templates.size+' batched statement templates compared with the driver');
 }finally{await client.end()}
});
// Chase on 78659f6f: PostgreSQL's JIT compiles each batched statement; the service turns it off for the read transaction
// (SET LOCAL jit=off in services/payment-command/store.mjs). Reported, not asserted: a records walk in one snapshot with
// the database's default (JIT on) and with the service's setting.
test('R197 a records walk with the database default (JIT on) and with SET LOCAL jit=off, as the service reads',{skip},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 try{
  await prepare(client);assert.equal((await client.query('SHOW jit')).rows[0].jit,'on','the lab database keeps the PostgreSQL default');
  const walk=async(off,reference)=>snapshot(client,async()=>{if(off)await client.query('SET LOCAL jit=off');const memo=new Map(),t=performance.now();let cursor=null;for(let step=0;step<3000;step++){const chunk=await readOfflineDatasetChunk(client,actor,'records',cursor,{deterministicPages:offlineDeterministicPages.records,...(reference?{reference:true}:{memo})});if(chunk.complete)break;cursor=chunk.nextCursor}return Math.round(performance.now()-t)});
  await walk(true,false);
  const report={'former fetch, JIT on':await walk(false,true),'former fetch, jit=off':await walk(true,true),'batched, JIT on':await walk(false,false),'batched, jit=off (the service)':await walk(true,false)};
  assert.equal((await client.query('SHOW jit')).rows[0].jit,'on','SET LOCAL ended with its transaction');
  console.log('records walk: '+Object.entries(report).map(([name,ms])=>name+' '+ms+' ms').join('; '));
 }finally{await client.end()}
});
test('R197 every packing gives the same chunks batched and the former way, with the request memo shared across the chunks of a request',{skip},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 try{
  await prepare(client);const report=[];
  // Packings whose boundaries do not depend on time: the page counts, and budgets where values, bytes or pages bind.
  const unhurried={...WALK_PACK,milliseconds:600000};
  const packings=domain=>[['page counts',{deterministicPages:offlineDeterministicPages[domain]}],['budget',{budget:unhurried}],['budget, 3 pages',{budget:{...unhurried,pages:3}}],['budget, 300 values',{budget:{...unhurried,values:300}}],['budget, 64 KB',{budget:{...unhurried,bytes:65536}}]];
  for(const domain of domains)for(const [name,packing] of packings(domain)){
   await snapshot(client,async()=>{
    // As the reconciliation walk reads: every chunk of the request in one snapshot, one memo for all of them.
    const memo=new Map(),old=counting(client),now=counting(client);let cursor=null,chunks=0,t={reference:0,batched:0};
    for(let step=0;step<3000;step++){
     const t0=performance.now(),reference=await readOfflineDatasetChunk(old,actor,domain,cursor,{...packing,reference:true}),t1=performance.now(),batched=await readOfflineDatasetChunk(now,actor,domain,cursor,{...packing,memo}),t2=performance.now();
     const label=`${domain} ${name} chunk ${step}`;sameBytes(batched.patches,reference.patches,label);assert.equal(batched.nextCursor,reference.nextCursor,label+': next state');assert.equal(batched.chunksCompleted,reference.chunksCompleted,label+': pages');
     t.reference+=t1-t0;t.batched+=t2-t1;chunks++;if(batched.complete)break;cursor=batched.nextCursor;
    }
    report.push(`${domain} ${name}: ${chunks} chunks, ${Math.round(t.reference)}→${Math.round(t.batched)} ms, ${old.statements}→${now.statements} statements`);
   });
  }
  console.log(report.join('\n'));
 }finally{await client.end()}
});
test('R197 the targeted deltas (records, collection, cash) are the same bytes batched and the former way',{skip},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 try{
  const f=await prepare(client),report=[];
  // Eight borrowers (the limit of a targeted delta), the edge cases among them.
  const borrowers=[f.none,f.hundred,f.many,f.dueOnly,f.futureOnly,f.blocked,f.paid].sort((a,b)=>a<b?-1:a>b?1:0);
  await snapshot(client,async()=>{
   const run=async(name,read)=>{const old=counting(client),now=counting(client),t0=performance.now(),reference=await read(old,markOfflineReference(await readOfflineStamp(client))),t1=performance.now(),batched=await read(now,await readOfflineStamp(client)),t2=performance.now();
    sameBytes(batched,reference,name);report.push(`${name}: ${reference.length} patches, ${Math.round(t1-t0)}→${Math.round(t2-t1)} ms, ${old.statements}→${now.statements} statements`)};
   await run('records delta',(c,stamp)=>readRecordsTargeted(c,actor,stamp,{borrowers,payments:[],expenses:[],dashboard:true}));
   await run('collection delta',(c,stamp)=>readCollectionTargeted(c,actor,stamp,{borrowers}));
   const scope=await resolveCashScope(client,f.ledger.slice(0,3).map(key=>({table:'Cash Ledger',key})));assert.ok(scope?.accountDays.length>=2,'the cash scope names the account-days of the changed ledger rows');
   await run('cash delta',(c,stamp)=>readCashTargeted(c,actor,stamp,scope));
  });
  console.log(report.join('\n'));
 }finally{await client.end()}
});
