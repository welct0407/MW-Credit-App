import test from 'node:test';
import assert from 'node:assert/strict';
import {readBorrowerRecord,mutateBorrowerRecord} from '../../services/business/borrowers.mjs';
import {readProposedAccounts,proposedAccountOf,proposedAccountSql,PROPOSED_ACCOUNT_READY,PROPOSED_ACCOUNT_STATEMENT_MS,PROPOSED_ACCOUNT_BATCH_STATEMENT_MS} from '../../services/business/proposed-account.mjs';
import {resolveRecordsScope} from '../../services/business/offline-dataset-chunks.mjs';
import {OFFLINE_DATASET_SHAPE,offlineSourceTables} from '../../services/business/offline-dataset-delta.mjs';
const {proposedAccountView,keepProposedAccount}=await import('../../apps/pwa/src/proposed-account.ts');

// R211 (owner, 5 December 2026): the account (SCB or TTB) proposed by the daily charge generation for the borrower to
// transfer today's due amount into, on the Collection pane after Closing amount today. The rule itself is proven on
// PostgreSQL (scripts/database/Test-PaymentAccountProposals.sql, tests/integration/payment-account-proposal-lab.test.mjs).
const SCB={bank:'SCB',accountId:'CA-SCB',label:'SCB Lisa'};
// A client recording each statement: the probe answers ready, the proposals read answers rows or throws.
const client=({ready=true,rows=[],fail=null}={})=>{const seen=[];return {seen,query:async(sql,params)=>{seen.push({sql,params});
 if(/to_jsonb\(b\)\?'Referral Rebate Rate'/.test(sql))return {rows:[{id:'B-1',termsPresent:false,lightsReady:false,bcgReady:false,closingReady:false,...(/AS "proposalReady"/.test(sql)?{proposalReady:ready}:{})}]};
 if(/"Total Amount Loaned"/.test(sql))return {rows:[{outstandingPrincipal:'5000.00',referrerUnpaidAmount:'0.00'}]};
 if(/'SELECT'\) END AS ready$/.test(sql))return {rows:[{ready}]};
 if(/FROM public\.pwa_payment_account_proposals p/.test(sql)){if(fail)throw fail;return {rows}}
 return {rows:[]}}}};
const statements=seen=>seen.map(({sql})=>sql).filter(sql=>/SAVEPOINT|statement_timeout|pwa_payment_account_proposals p/.test(sql)).map(sql=>/proposals p/.test(sql)?'READ':sql);
test('the statement: today\'s rows (Bangkok business date) with the account label, the bank when the account is gone',()=>{
 const all=proposedAccountSql(false),listed=proposedAccountSql(true);
 assert.match(all,/^SELECT p\.borrower_id AS "borrowerId",p\.bank,p\.cash_account_id AS "accountId",coalesce\(a\."Account Label",p\.bank\) AS label/);
 assert.match(all,/LEFT JOIN public\."Cash Accounts" a ON a\."Row ID"=p\.cash_account_id/);
 assert.match(all,/WHERE p\.business_date=\(CURRENT_TIMESTAMP AT TIME ZONE 'Asia\/Bangkok'\)::date$/);
 assert.doesNotMatch(all,/\$1/);assert.match(listed,/ AND p\.borrower_id=ANY\(\$1::text\[\]\)$/);
 assert.doesNotMatch(all,/INSERT|UPDATE|pwa_propose_payment_accounts_v1/,'read only: the job writes the proposal, never the read');
 assert.match(PROPOSED_ACCOUNT_READY,/has_table_privilege\(to_regclass\('public\.pwa_payment_account_proposals'\),'SELECT'\)/);
});
test('the batch read probes, then reads once behind the fence with the batch budget; null without SELECT or on failure; a cancellation is rethrown',async()=>{
 const denied=client({ready:false});assert.equal(await readProposedAccounts(denied),null);assert.equal(denied.seen.length,1);
 const all=client({rows:[{borrowerId:'A',...SCB},{borrowerId:'B',bank:'TTB',accountId:null,label:'TTB'}]});
 assert.deepEqual([...await readProposedAccounts(all)],[['A',SCB],['B',{bank:'TTB',accountId:null,label:'TTB'}]]);
 assert.deepEqual(statements(all.seen),['SAVEPOINT proposed_account',`SET LOCAL statement_timeout='${PROPOSED_ACCOUNT_BATCH_STATEMENT_MS}ms'`,'READ','ROLLBACK TO SAVEPOINT proposed_account','RELEASE SAVEPOINT proposed_account']);
 const {BUDGET}=await import('../../services/lib/budget.mjs');
 assert.equal(PROPOSED_ACCOUNT_STATEMENT_MS,2000);assert.equal(PROPOSED_ACCOUNT_BATCH_STATEMENT_MS,6000);
 assert.ok(PROPOSED_ACCOUNT_BATCH_STATEMENT_MS<BUDGET.statementMs.command&&BUDGET.statementMs.command<BUDGET.queryMs.command);
 assert.deepEqual(all.seen.find(({sql})=>/proposals p/.test(sql)).params,[]);
 const listed=client({rows:[{borrowerId:'A',...SCB}]});assert.deepEqual([...await readProposedAccounts(listed,['A','Z'])],[['A',SCB]]);
 assert.deepEqual(listed.seen.find(({sql})=>/proposals p/.test(sql)).params,[['A','Z']]);
 const failing=client({fail:Object.assign(Error('canceling statement due to statement timeout'),{code:'57014'})});
 assert.equal(await readProposedAccounts(failing),null,'a failure is never thrown');
 assert.deepEqual(statements(failing.seen).slice(-2),['ROLLBACK TO SAVEPOINT proposed_account','RELEASE SAVEPOINT proposed_account']);
 await assert.rejects(readProposedAccounts(client({fail:Error('offline_read_cancelled')})),/offline_read_cancelled/);
 const outside={query:async sql=>{if(/AS ready$/.test(sql))return {rows:[{ready:true}]};throw Error('SAVEPOINT can only be used in transaction blocks')}};
 assert.equal(await readProposedAccounts(outside),null);
});
test('the option semantics: a Map gives the account (null without a row today), null leaves the field out',()=>{
 const proposals=new Map([['A',SCB]]);
 assert.deepEqual(proposedAccountOf(proposals,'A'),{proposedPaymentAccount:SCB});
 assert.deepEqual(proposedAccountOf(proposals,'Z'),{proposedPaymentAccount:null});assert.deepEqual(proposedAccountOf(null,'A'),{});
});
test('the borrower record reads its own proposal after the probe, takes a Map handed to it, and leaves the field out',async()=>{
 const own=client({rows:[{borrowerId:'B-1',...SCB}]}),record=await readBorrowerRecord(own,'B-1');
 assert.deepEqual(record.details.proposedPaymentAccount,SCB);assert.equal('proposalReady' in record,false);
 assert.ok(own.seen.some(({sql})=>sql===`SET LOCAL statement_timeout='${PROPOSED_ACCOUNT_STATEMENT_MS}ms'`),'one borrower: the 2 s budget');
 assert.deepEqual(own.seen.find(({sql})=>/proposals p/.test(sql)).params,[['B-1']]);
 assert.equal((await readBorrowerRecord(client({rows:[]}),'B-1')).details.proposedPaymentAccount,null,'no row today: null');
 assert.equal('proposedPaymentAccount' in (await readBorrowerRecord(client({ready:false}),'B-1')).details,false,'no SELECT: left out');
 const failed=await readBorrowerRecord(client({fail:Object.assign(Error('boom'),{code:'XX000'})}),'B-1');
 assert.equal(failed.id,'B-1');assert.equal('proposedPaymentAccount' in failed.details,false,'a failed read: left out, the record still answers');
 const handed=client();
 assert.deepEqual((await readBorrowerRecord(handed,'B-1',false,{proposedAccount:new Map([['B-1',SCB]])})).details.proposedPaymentAccount,SCB);
 assert.equal((await readBorrowerRecord(handed,'B-1',false,{proposedAccount:new Map()})).details.proposedPaymentAccount,null);
 assert.equal('proposedPaymentAccount' in (await readBorrowerRecord(handed,'B-1',false,{proposedAccount:null})).details,false);
 assert.equal(handed.seen.some(({sql})=>/SAVEPOINT proposed_account|AS "proposalReady"/.test(sql)),false,'handed: no probe and no read of its own');
});
test('a borrower write never reads the proposal (no probe, no savepoint), nor in the record it answers',async()=>{
 const seen=[];const writer={query:async sql=>{seen.push(sql);
  if(/to_jsonb\(b\)\?'Referral Rebate Rate'/.test(sql))return {rows:[{id:'B-1',termsPresent:false,lightsReady:false,version:'a'.repeat(64),name:'Old'}]};
  if(/"Total Amount Loaned"/.test(sql))return {rows:[{referrerUnpaidAmount:'0.00'}]};
  if(/^SELECT 1 FROM public\."Borrowers"/.test(sql))return {rows:[],rowCount:0};
  return {rows:[],rowCount:1}}};
 const fields={name:'New',description:null,communicationName:null,instagramUsername:null,city:null,workingLocation:null,address:null,hidden:false,referrerId:null,preferredReceivingAccountId:null,note:null};
 for(const [operation,input] of [['edit',{expectedVersion:'a'.repeat(64),fields}],['create',{fields}]]){
  seen.length=0;const result=await mutateBorrowerRecord(writer,operation,operation==='create'?'11111111-1111-4111-8111-111111111111':'B-1',input,()=>{});
  assert.equal(result.ok,operation==='edit',JSON.stringify(result));if(result.ok)assert.equal('proposedPaymentAccount' in result.value.item.details,false);
  assert.equal(seen.some(sql=>/pwa_payment_account_proposals|SAVEPOINT proposed_account|"proposalReady"/.test(sql)),false,operation);
 }
});
test('the offline dataset: shape v20 or later (v21 from R219), the table an optional records source keyed and resolved by its borrower',async()=>{
 assert.equal(OFFLINE_DATASET_SHAPE,'business-offline-v21');
 assert.ok(offlineSourceTables.records.includes('pwa_payment_account_proposals'));
 const seen=[],lookup={query:async(sql,params=[])=>{seen.push({sql,params});
  if(/FROM public\."Borrowers" WHERE "Row ID"=ANY/.test(sql))return {rows:params[0].filter(id=>id!=='GONE').map(key=>({key,borrowers:[key],payment:null,expense:null,unassigned:false}))};
  return {rows:[]}}};
 assert.deepEqual(await resolveRecordsScope(lookup,[{table:'pwa_payment_account_proposals',key:'B-2'},{table:'pwa_payment_account_proposals',key:'B-1'}]),{borrowers:['B-1','B-2'],payments:[],expenses:[],dashboard:true});
 assert.deepEqual(seen[0].params,[['B-1','B-2']]);
 // A row whose borrower is gone (cascade delete) cannot be attributed: the delta refuses and the walk re-reads.
 const refused=[];assert.equal(await resolveRecordsScope(lookup,[{table:'pwa_payment_account_proposals',key:'GONE'}],(...reason)=>{refused.push(reason);return null}),null);
 assert.deepEqual(refused,[['missing_row','pwa_payment_account_proposals']]);
});
test('the PWA view: the label, none for null, unavailable for absent or malformed; a record without the field keeps the known value',()=>{
 assert.deepEqual(proposedAccountView({proposedPaymentAccount:SCB}),{kind:'account',label:'SCB Lisa'});
 assert.deepEqual(proposedAccountView({proposedPaymentAccount:{bank:'TTB',accountId:null,label:' TTB '}}),{kind:'account',label:'TTB'});
 assert.deepEqual(proposedAccountView({proposedPaymentAccount:null}),{kind:'none'});
 for(const details of [{},null,undefined,{proposedPaymentAccount:'SCB'},{proposedPaymentAccount:{bank:'KBANK',label:'K'}},{proposedPaymentAccount:{bank:'SCB',label:''}},{proposedPaymentAccount:{bank:'SCB'}}])
  assert.deepEqual(proposedAccountView(details),{kind:'unavailable'},JSON.stringify(details));
 assert.deepEqual(keepProposedAccount({a:1},{proposedPaymentAccount:SCB}),{a:1,proposedPaymentAccount:SCB});
 assert.deepEqual(keepProposedAccount({a:1},{proposedPaymentAccount:null}),{a:1,proposedPaymentAccount:null});
 const explicit={a:1,proposedPaymentAccount:null};assert.equal(keepProposedAccount(explicit,{proposedPaymentAccount:SCB}),explicit,'an explicit null replaces it');
 const none={a:1};assert.equal(keepProposedAccount(none,undefined),none);assert.equal(keepProposedAccount(none,{}),none);assert.equal(keepProposedAccount(null,{proposedPaymentAccount:SCB}),null);
});
