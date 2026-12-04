import test from 'node:test';
import assert from 'node:assert/strict';
import {readBorrowerRecord,mutateBorrowerRecord} from '../../services/business/borrowers.mjs';
import {readClosingAmounts,closingAmountOf,closingAmountSql,CLOSING_AMOUNT_STATEMENT_MS,CLOSING_AMOUNT_BATCH_STATEMENT_MS} from '../../services/business/closing-amount.mjs';
const {closingAmountText,keepClosingAmount}=await import('../../apps/pwa/src/closing-amount.ts');

// R208 (owner, 4 December 2026): the amount that closes all the borrower's open loans today on the Collection pane. The
// rule itself is proven on PostgreSQL (tests/integration/closing-amount-lab.test.mjs).
// A client recording each statement: the probe answers ready, the grouped read answers rows or throws.
const client=({ready=true,rows=[],fail=null}={})=>{const seen=[];return {seen,query:async(sql,params)=>{seen.push({sql,params});
 if(/to_jsonb\(b\)\?'Referral Rebate Rate'/.test(sql))return {rows:[{id:'B-1',termsPresent:false,lightsReady:false,bcgReady:false,...(/AS "closingReady"/.test(sql)?{closingReady:ready}:{})}]};
 if(/"Total Amount Loaned"/.test(sql))return {rows:[{outstandingPrincipal:'5000.00',referrerUnpaidAmount:'0.00'}]};
 if(/loan_rollover_calculation_v1\(text,date,numeric\)'\),'EXECUTE'\) END AS ready$/.test(sql))return {rows:[{ready}]};
 if(/FROM public\."Loans" l CROSS JOIN LATERAL/.test(sql)){if(fail)throw fail;return {rows}}
 return {rows:[]}}}};
const statements=seen=>seen.map(({sql})=>sql).filter(sql=>/SAVEPOINT|statement_timeout|FROM public\."Loans" l CROSS JOIN LATERAL/.test(sql)).map(sql=>/Loans/.test(sql)?'READ':sql);
test('the grouped statement: open loans, the quote only for daily interest, the fallback otherwise, one row per borrower',()=>{
 const all=closingAmountSql(false),listed=closingAmountSql(true);
 assert.match(all,/l\."Loan Status"='ยังไม่ปิดยอด'/);assert.match(all,/WHEN l\."Loan Type"='ดอกเบี้ยรายวัน' THEN public\.loan_rollover_calculation_v1\(l\."Row ID",\(CURRENT_TIMESTAMP AT TIME ZONE 'Asia\/Bangkok'\)::date,0\) END/);
 assert.match(all,/WHEN \(q\.quote->>'eligible'\)='true' THEN \(q\.quote->>'settlement'\)::numeric ELSE \(greatest\(0,l\."Principal Amount"/);
 assert.match(all,/NOT starts_with\(c\."Row ID",'df10:'\)/);assert.match(all,/GROUP BY x\."borrowerId"$/);assert.match(all,/^SELECT x\."borrowerId",round\(sum\(x\.amount\)\)::text AS amount FROM/);
 assert.doesNotMatch(all,/\$1/);assert.match(listed,/AND l\."Ref Borrowers"=ANY\(\$1::text\[\]\)\) x GROUP BY/);
});
test('the batch read probes, then reads once behind the fence with the batch budget; null without EXECUTE or on failure; a cancellation is rethrown',async()=>{
 const denied=client({ready:false});assert.equal(await readClosingAmounts(denied),null);assert.equal(denied.seen.length,1);
 const all=client({rows:[{borrowerId:'A',amount:'12500'},{borrowerId:'B',amount:'0'}]});
 assert.deepEqual([...await readClosingAmounts(all)],[['A','12500'],['B','0']]);
 // Rolled back on success too: the SET LOCAL ends with the savepoint, so the request keeps its own statement timeout.
 // The walk and the delta (Chase, Forge): 6 s, under the command statement budget (8 s) and the client query timeout (9 s).
 assert.deepEqual(statements(all.seen),['SAVEPOINT closing_amount',`SET LOCAL statement_timeout='${CLOSING_AMOUNT_BATCH_STATEMENT_MS}ms'`,'READ','ROLLBACK TO SAVEPOINT closing_amount','RELEASE SAVEPOINT closing_amount']);
 const {BUDGET}=await import('../../services/lib/budget.mjs');
 assert.equal(CLOSING_AMOUNT_STATEMENT_MS,2000);assert.equal(CLOSING_AMOUNT_BATCH_STATEMENT_MS,6000);
 assert.ok(CLOSING_AMOUNT_BATCH_STATEMENT_MS<BUDGET.statementMs.command&&BUDGET.statementMs.command<BUDGET.queryMs.command);assert.deepEqual(all.seen.find(({sql})=>/loan_rollover_calculation_v1\(l/.test(sql)).params,[]);
 const listed=client({rows:[{borrowerId:'A',amount:'300'}]});assert.deepEqual([...await readClosingAmounts(listed,['A','Z'])],[['A','300']]);
 assert.deepEqual(listed.seen.find(({sql})=>/loan_rollover_calculation_v1\(l/.test(sql)).params,[['A','Z']]);
 const failing=client({fail:Object.assign(Error('canceling statement due to statement timeout'),{code:'57014'})});
 assert.equal(await readClosingAmounts(failing),null,'a failure is never thrown');
 assert.deepEqual(statements(failing.seen).slice(-2),['ROLLBACK TO SAVEPOINT closing_amount','RELEASE SAVEPOINT closing_amount']);
 await assert.rejects(readClosingAmounts(client({fail:Error('offline_read_cancelled')})),/offline_read_cancelled/);
 // A failing savepoint itself (a client outside a transaction): null, never thrown.
 const outside={query:async sql=>{if(/AS ready$/.test(sql))return {rows:[{ready:true}]};throw Error('SAVEPOINT can only be used in transaction blocks')}};
 assert.equal(await readClosingAmounts(outside),null);
});
test('the option semantics: a Map gives the amount ("0" without an open loan), null leaves the field out',()=>{
 const amounts=new Map([['A','12500']]);
 assert.deepEqual(closingAmountOf(amounts,'A'),{closingAmountToday:'12500'});
 assert.deepEqual(closingAmountOf(amounts,'Z'),{closingAmountToday:'0'});assert.deepEqual(closingAmountOf(null,'A'),{});
});
test('the borrower record reads its own amount after the probe, takes a Map handed to it, and leaves the field out',async()=>{
 const own=client({rows:[{borrowerId:'B-1',amount:'10600'}]}),record=await readBorrowerRecord(own,'B-1');
 assert.equal(record.details.closingAmountToday,'10600');assert.equal('closingReady' in record,false);
 assert.ok(own.seen.some(({sql})=>sql===`SET LOCAL statement_timeout='${CLOSING_AMOUNT_STATEMENT_MS}ms'`),'one borrower: the 2 s budget');
 assert.deepEqual(own.seen.find(({sql})=>/loan_rollover_calculation_v1\(l/.test(sql)).params,[['B-1']]);
 assert.equal((await readBorrowerRecord(client({rows:[]}),'B-1')).details.closingAmountToday,'0','no open loan: "0"');
 assert.equal('closingAmountToday' in (await readBorrowerRecord(client({ready:false}),'B-1')).details,false,'no EXECUTE: left out');
 const failed=await readBorrowerRecord(client({fail:Object.assign(Error('boom'),{code:'XX000'})}),'B-1');
 assert.equal(failed.id,'B-1');assert.equal('closingAmountToday' in failed.details,false,'a failed read: left out, the record still answers');
 const handed=client();
 assert.equal((await readBorrowerRecord(handed,'B-1',false,{closingAmount:new Map([['B-1','42']])})).details.closingAmountToday,'42');
 assert.equal((await readBorrowerRecord(handed,'B-1',false,{closingAmount:new Map()})).details.closingAmountToday,'0');
 assert.equal('closingAmountToday' in (await readBorrowerRecord(handed,'B-1',false,{closingAmount:null})).details,false);
 assert.equal(handed.seen.some(({sql})=>/SAVEPOINT closing_amount|AS "closingReady"/.test(sql)),false,'handed: no probe and no read of its own');
});
test('a borrower write never reads the amount (no probe, no savepoint), nor in the record it answers',async()=>{
 const seen=[];const writer={query:async sql=>{seen.push(sql);
  if(/to_jsonb\(b\)\?'Referral Rebate Rate'/.test(sql))return {rows:[{id:'B-1',termsPresent:false,lightsReady:false,version:'a'.repeat(64),name:'Old'}]};
  if(/"Total Amount Loaned"/.test(sql))return {rows:[{referrerUnpaidAmount:'0.00'}]};
  if(/^SELECT 1 FROM public\."Borrowers"/.test(sql))return {rows:[],rowCount:0};
  return {rows:[],rowCount:1}}};
 const fields={name:'New',description:null,communicationName:null,instagramUsername:null,city:null,workingLocation:null,address:null,hidden:false,referrerId:null,preferredReceivingAccountId:null,note:null};
 for(const [operation,input] of [['edit',{expectedVersion:'a'.repeat(64),fields}],['create',{fields}]]){
  seen.length=0;const result=await mutateBorrowerRecord(writer,operation,operation==='create'?'11111111-1111-4111-8111-111111111111':'B-1',input,()=>{});
  assert.equal(result.ok,operation==='edit',JSON.stringify(result));if(result.ok)assert.equal('closingAmountToday' in result.value.item.details,false);
  assert.equal(seen.some(sql=>/loan_rollover_calculation_v1|SAVEPOINT closing_amount/.test(sql)),false,operation);
 }
});
test('the PWA text: an amount, Unavailable for null or absent; a record without the field keeps the known amount',()=>{
 assert.deepEqual(closingAmountText({closingAmountToday:'12500'}),'12500');assert.equal(closingAmountText({closingAmountToday:'0'}),'0');
 for(const details of [{closingAmountToday:null},{},null,undefined,{closingAmountToday:12500},{closingAmountToday:''},{closingAmountToday:'12.5x'}])assert.equal(closingAmountText(details),null,JSON.stringify(details));
 assert.deepEqual(keepClosingAmount({a:1},{closingAmountToday:'900'}),{a:1,closingAmountToday:'900'});
 assert.deepEqual(keepClosingAmount({a:1},{closingAmountToday:null}),{a:1,closingAmountToday:null});
 const explicit={a:1,closingAmountToday:null};assert.equal(keepClosingAmount(explicit,{closingAmountToday:'900'}),explicit,'an explicit null replaces it');
 const fresh={a:1,closingAmountToday:'5'};assert.equal(keepClosingAmount(fresh,{closingAmountToday:'900'}),fresh);
 const none={a:1};assert.equal(keepClosingAmount(none,undefined),none);assert.equal(keepClosingAmount(none,{}),none);assert.equal(keepClosingAmount(null,{closingAmountToday:'1'}),null);
});
