import test from 'node:test';
import assert from 'node:assert/strict';
import {readBorrowerRecord,mutateBorrowerRecord} from '../../services/business/borrowers.mjs';
import {readPaymentLights} from '../../services/business/payment-lights.mjs';
const {paymentLightsState,paymentLightClass,paymentLightIcon,paymentLightWords,paymentLightDateParts,PAYMENT_LIGHTS_MAX}=await import('../../apps/pwa/src/payment-lights.ts');

// R199 (owner, 3 December 2026): the recent payment status lights (Metabase question 369's rule) on the Collection page and
// the Borrower page. The rule itself is proven on PostgreSQL (tests/integration/payment-lights-lab.test.mjs).
const light=(date,status)=>({date,status});
test('the status of each light picks its class, icon and words; the three classes differ',()=>{
 assert.deepEqual(['on_time','late','overdue'].map(paymentLightClass),['payment-light payment-light-on-time','payment-light payment-light-late','payment-light payment-light-overdue']);
 assert.deepEqual(paymentLightIcon,{on_time:'confirm',late:'clock',overdue:'close'});
 assert.deepEqual(['on_time','late','overdue'].map(status=>paymentLightWords(status,false)),['paid on time','paid late','overdue']);
 assert.deepEqual(['on_time','late','overdue'].map(status=>paymentLightWords(status,true)),['ชำระตรงเวลา','ชำระล่าช้า','ค้างชำระ']);
 assert.deepEqual(paymentLightDateParts('28-Nov'),['28','Nov']);assert.deepEqual(paymentLightDateParts('28-พ.ย.'),['28','พ.ย.']);assert.deepEqual(paymentLightDateParts('—'),['—','']);
});
test('fewer than seven dates give fewer lights, oldest first; more than seven keep the latest seven; empty, missing and invalid',()=>{
 const three=[light('2026-11-28','late'),light('2026-11-20','on_time'),light('2026-11-25','overdue')];
 assert.deepEqual(paymentLightsState(three),{kind:'lights',lights:[light('2026-11-20','on_time'),light('2026-11-25','overdue'),light('2026-11-28','late')]});
 const nine=Array.from({length:9},(_,i)=>light('2026-11-1'+i,'on_time'));
 const kept=paymentLightsState(nine);assert.equal(kept.kind,'lights');assert.equal(kept.lights.length,PAYMENT_LIGHTS_MAX);assert.equal(kept.lights[0].date,'2026-11-12');assert.equal(kept.lights[6].date,'2026-11-18');
 assert.deepEqual(paymentLightsState([]),{kind:'empty'});
 // undefined: still loading, else unavailable (no record, a failed read, or a record without the field).
 assert.deepEqual(paymentLightsState(undefined,true),{kind:'loading'});assert.deepEqual(paymentLightsState(undefined,false),{kind:'unavailable'});assert.deepEqual(paymentLightsState(null,false),{kind:'unavailable'});
 // A list with one unreadable entry is unavailable, never a partial row.
 for(const bad of [[light('2026-11-20','paid')],[light('20-11-2026','late')],[{date:'2026-11-20'}],'lights'])assert.deepEqual(paymentLightsState(bad),{kind:'unavailable'});
});
test('the borrower record reads its own lights after the privilege probe, takes a batch read handed to it, and leaves the field out when not allowed',async()=>{
 const client=(ready,seen=[])=>({seen,query:async(sql,params)=>{seen.push({sql,params});
  if(/to_jsonb\(b\)\?'Referral Rebate Rate'/.test(sql)){assert.match(sql,/has_table_privilege\(to_regclass\('public\.reporting_charge_payment_health_v1'\),'SELECT'\) END AS "lightsReady"/);return {rows:[{id:'B-1',termsPresent:false,lightsReady:ready}]}}
  if(/"Total Amount Loaned"/.test(sql))return {rows:[{outstandingPrincipal:'5000.00',referrerUnpaidAmount:'0.00'}]};
  if(/reporting_charge_payment_health_v1 h WHERE h\.borrower_id=\$1 AND h\.history_eligible/.test(sql)){assert.deepEqual(params,['B-1']);return {rows:[{borrowerId:'B-1',date:'2026-11-27',status:'late'},{borrowerId:'B-1',date:'2026-11-28',status:'overdue'}]}}
  return {rows:[]}}});
 const own=client(true);const record=await readBorrowerRecord(own,'B-1');
 assert.deepEqual(record.details.paymentLights,[light('2026-11-27','late'),light('2026-11-28','overdue')]);assert.equal(record.details.outstandingPrincipal,'5000.00');assert.equal('lightsReady' in record,false);
 const denied=client(false);assert.equal('paymentLights' in (await readBorrowerRecord(denied,'B-1')).details,false,'no SELECT on the view: the field is left out');
 assert.equal(denied.seen.some(({sql})=>/WITH daily AS/.test(sql)),false);
 // Handed a batch read (the offline walk): no read of its own; a borrower without eligible dates has [].
 const handed=client(true);const map=new Map([['B-1',[light('2026-11-20','on_time')]]]);
 assert.deepEqual((await readBorrowerRecord(handed,'B-1',false,{paymentLights:map})).details.paymentLights,[light('2026-11-20','on_time')]);
 assert.deepEqual((await readBorrowerRecord(handed,'B-1',false,{paymentLights:new Map()})).details.paymentLights,[]);
 assert.equal('paymentLights' in (await readBorrowerRecord(handed,'B-1',false,{paymentLights:null})).details,false);
 assert.equal(handed.seen.some(({sql})=>/WITH daily AS/.test(sql)),false);
});
test('the batch read probes once, then reads all borrowers (or the listed ones) in one statement',async()=>{
 const seen=[];const answer=ready=>({query:async(sql,params)=>{seen.push({sql,params});if(/AS ready$/.test(sql))return {rows:[{ready}]};return {rows:[{borrowerId:'A',date:'2026-11-01',status:'on_time'},{borrowerId:'A',date:'2026-11-02',status:'late'},{borrowerId:'B',date:'2026-11-02',status:'overdue'}]}}});
 assert.equal(await readPaymentLights(answer(false)),null);assert.equal(seen.length,1);
 const all=await readPaymentLights(answer(true));assert.deepEqual([...all],[['A',[light('2026-11-01','on_time'),light('2026-11-02','late')]],['B',[light('2026-11-02','overdue')]]]);
 assert.match(seen.at(-1).sql,/WHERE true AND h\.history_eligible/);assert.deepEqual(seen.at(-1).params,[]);
 await readPaymentLights(answer(true),['A','B']);assert.match(seen.at(-1).sql,/h\.borrower_id=ANY\(\$1::text\[\]\)/);assert.deepEqual(seen.at(-1).params,[['A','B']]);
});
test('Chase-1: a borrower edit skips the lights on its locked read; the record it returns after the write carries them',async()=>{
 const version='a'.repeat(64),fields={name:'Synthetic borrower',description:null,communicationName:null,instagramUsername:null,city:null,workingLocation:null,address:null,hidden:false,referrerId:null,preferredReceivingAccountId:null,note:null};
 const seen=[];const client={query:async(sql,params)=>{seen.push(sql);
  if(/to_jsonb\(b\)\?'Referral Rebate Rate'/.test(sql))return {rows:[{id:'B-1',...fields,version,termsPresent:false,lightsReady:true}]};
  if(/"Total Amount Loaned"/.test(sql))return {rows:[{outstandingPrincipal:'0.00',referrerUnpaidAmount:'0.00'}]};
  if(/WITH daily AS/.test(sql)){assert.deepEqual(params,['B-1']);return {rows:[{borrowerId:'B-1',date:'2026-11-28',status:'on_time'}]}}
  return {rows:[],rowCount:0}}};
 const result=await mutateBorrowerRecord(client,'edit','B-1',{expectedVersion:version,fields},()=>{});
 assert.equal(result.ok,true,JSON.stringify(result));assert.deepEqual(result.value.item.details.paymentLights,[light('2026-11-28','on_time')]);
 const locked=seen.findIndex(sql=>/FOR UPDATE$/.test(sql)),written=seen.findIndex(sql=>/^UPDATE public\."Borrowers"/.test(sql)),lights=seen.map((sql,i)=>/WITH daily AS/.test(sql)?i:-1).filter(i=>i>=0);
 assert.ok(locked>=0&&written>locked);assert.equal(lights.length,1,'one lights read, not two');assert.ok(lights[0]>written,'after the write, on the returned record');
 // A version conflict answers the locked record, without lights.
 const conflict=await mutateBorrowerRecord(client,'edit','B-1',{expectedVersion:'b'.repeat(64),fields},()=>{});
 assert.equal(conflict.code,'record_conflict');assert.equal('paymentLights' in conflict.item.details,false);
});

test('Chase-1 follow-up: a create replay answers the same body as the original create, lights included',async()=>{
 // The idempotency contract (tests/integration/borrower-domain.test.mjs): a replayed create answers with its locked read,
 // so that read keeps the lights; only an edit or a delete, which discard the locked read, skip them.
 const id='0f8e2c1a-5b3d-4e6f-8a9b-1c2d3e4f5a6b',version='c'.repeat(64),fields={name:'Synthetic borrower',description:null,communicationName:null,instagramUsername:null,city:null,workingLocation:null,address:null,hidden:false,referrerId:null,preferredReceivingAccountId:null,note:null};
 let exists=false;const client={query:async(sql,params)=>{
  if(/^INSERT INTO public\."Borrowers"/.test(sql)){exists=true;return {rows:[],rowCount:1}}
  if(/to_jsonb\(b\)\?'Referral Rebate Rate'/.test(sql))return {rows:exists?[{id,...fields,version,termsPresent:false,lightsReady:true}]:[]};
  if(/"Total Amount Loaned"/.test(sql))return {rows:[{outstandingPrincipal:'0.00',referrerUnpaidAmount:'0.00'}]};
  if(/WITH daily AS/.test(sql)){assert.deepEqual(params,[id]);return {rows:[]}}
  return {rows:[],rowCount:0}}};
 const first=await mutateBorrowerRecord(client,'create',id,{fields},()=>{});
 assert.equal(first.ok,true,JSON.stringify(first));assert.deepEqual(first.value.item.details.paymentLights,[]);
 const replay=await mutateBorrowerRecord(client,'create',id,{fields},()=>{});
 assert.equal(replay.ok,true,JSON.stringify(replay));assert.deepEqual(replay.value,first.value);
});
