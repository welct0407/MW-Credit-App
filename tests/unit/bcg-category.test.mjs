import test from 'node:test';
import assert from 'node:assert/strict';
import {readBorrowerRecord,mutateBorrowerRecord} from '../../services/business/borrowers.mjs';
import {bcgCategoryCode,readBcgCategories,BCG_STATEMENT_MS} from '../../services/business/bcg-category.mjs';
const {bcgBadge,bcgLabels,keepBcgCategory,keepBcgDetails}=await import('../../apps/pwa/src/bcg-category.ts');

// R206 (owner, 4 December 2026): the borrower's BCG category (Metabase question 378's quadrant) on the borrower page and
// the Collection pane. The rule itself is proven on PostgreSQL (tests/integration/bcg-category-lab.test.mjs).
test('the quadrant code: the four quadrants, Unclassified and unknown text as unclassified, no quadrant as null',()=>{
 assert.deepEqual(['Star','Cash Cow','Question Mark','Dog','Unclassified'].map(bcgCategoryCode),['star','cash_cow','question_mark','dog','unclassified']);
 for(const text of ['star','Cash cow','Outside active cohort','','constructor','toString'])assert.equal(bcgCategoryCode(text),'unclassified',text);
 assert.equal(bcgCategoryCode(null),null);assert.equal(bcgCategoryCode(undefined),null);
});
test('the badge labels in English and Thai (text only, R207: the icon names the code); nothing for null, omitted or unknown values',()=>{
 const en=Object.keys(bcgLabels).map(code=>bcgBadge(code,false)),th=Object.keys(bcgLabels).map(code=>bcgBadge(code,true));
 assert.deepEqual(en.map(badge=>[badge.category,badge.label]),[['star','Star'],['cash_cow','Cash Cow'],['question_mark','Question Mark'],['dog','Dog'],['unclassified','Unclassified']]);
 // Echo BCG-UX-5: ดาวรุ่ง for Star (one line in bcgLabels).
 assert.deepEqual(th.map(badge=>badge.label),['ดาวรุ่ง','วัวเงินสด','เครื่องหมายคำถาม','สุนัข','ยังไม่จัดกลุ่ม']);
 for(const badge of [...en,...th])assert.doesNotMatch(badge.label+badge.name,/\p{Extended_Pictographic}/u,'no emoji: '+badge.label);
 assert.equal(bcgBadge('cash_cow',false).name,'BCG category: Cash Cow');assert.equal(bcgBadge('cash_cow',true).name,'กลุ่ม BCG: วัวเงินสด');
 for(const value of [null,undefined,'','Star','cow','constructor','toString',1,{},['star']])assert.equal(bcgBadge(value,false),null,String(value));
});
// A client recording each statement: the probe answers ready, the view read answers rows or throws.
const client=({ready=true,rows=[],fail=null}={})=>{const seen=[];return {seen,query:async(sql,params)=>{seen.push({sql,params});
 if(/to_jsonb\(b\)\?'Referral Rebate Rate'/.test(sql))return {rows:[{id:'B-1',termsPresent:false,lightsReady:false,...(/AS "bcgReady"/.test(sql)?{bcgReady:ready}:{})}]};
 if(/"Total Amount Loaned"/.test(sql))return {rows:[{outstandingPrincipal:'5000.00',referrerUnpaidAmount:'0.00'}]};
 if(/AS ready$/.test(sql))return {rows:[{ready}]};
 if(/FROM public\.reporting_borrower_matrix_v3 m/.test(sql)){if(fail)throw fail;return {rows}}
 return {rows:[]}}}};
const statements=seen=>seen.map(({sql})=>sql).filter(sql=>/SAVEPOINT|statement_timeout|reporting_borrower_matrix_v3 m/.test(sql)).map(sql=>sql.replace(/ WHERE .*/,' WHERE …'));
test('the batch read probes, then reads the view once behind the fence; null without SELECT or on failure',async()=>{
 const denied=client({ready:false});assert.equal(await readBcgCategories(denied),null);assert.equal(denied.seen.length,1);
 const all=client({rows:[{borrowerId:'A',quadrant:'Star'},{borrowerId:'B',quadrant:'Dog'},{borrowerId:'C',quadrant:'Unclassified'},{borrowerId:'D',quadrant:'New'}]});
 assert.deepEqual([...await readBcgCategories(all)],[['A','star'],['B','dog'],['C','unclassified'],['D','unclassified']]);
 // Rolled back on success too: the SET LOCAL ends with the savepoint, so the request keeps its own statement timeout.
 assert.deepEqual(statements(all.seen),['SAVEPOINT bcg',`SET LOCAL statement_timeout='${BCG_STATEMENT_MS}ms'`,'SELECT m.borrower_id AS "borrowerId",m.quadrant FROM public.reporting_borrower_matrix_v3 m','ROLLBACK TO SAVEPOINT bcg','RELEASE SAVEPOINT bcg']);
 assert.equal(BCG_STATEMENT_MS,2000);
 const listed=client({rows:[{borrowerId:'A',quadrant:'Cash Cow'}]});assert.deepEqual([...await readBcgCategories(listed,['A','Z'])],[['A','cash_cow']]);
 assert.match(listed.seen.at(-3).sql,/WHERE m\.borrower_id=ANY\(\$1::text\[\]\)$/);assert.deepEqual(listed.seen.at(-3).params,[['A','Z']]);
 const failing=client({fail:Object.assign(Error('canceling statement due to statement timeout'),{code:'57014'})});
 assert.equal(await readBcgCategories(failing),null,'a failure is never thrown');
 assert.deepEqual(statements(failing.seen).slice(-2),['ROLLBACK TO SAVEPOINT bcg','RELEASE SAVEPOINT bcg']);
 // A cancelled offline read is the request's own end, not the view's failure: rethrown.
 await assert.rejects(readBcgCategories(client({fail:Error('offline_read_cancelled')})),/offline_read_cancelled/);
});
test('the borrower record reads its own category after the probe, takes a Map handed to it, and leaves the field out',async()=>{
 const own=client({rows:[{borrowerId:'B-1',quadrant:'Question Mark'}]});assert.equal((await readBorrowerRecord(own,'B-1')).details.bcgCategory,'question_mark');
 assert.equal('bcgReady' in (await readBorrowerRecord(own,'B-1')),false);
 assert.match(own.seen.find(({sql})=>/reporting_borrower_matrix_v3 m/.test(sql)).sql,/WHERE m\.borrower_id=ANY/);
 assert.equal((await readBorrowerRecord(client({rows:[]}),'B-1')).details.bcgCategory,null,'outside the cohort: null');
 assert.equal('bcgCategory' in (await readBorrowerRecord(client({ready:false}),'B-1')).details,false,'no SELECT on the view: left out');
 const failed=client({fail:Object.assign(Error('boom'),{code:'XX000'})}),record=await readBorrowerRecord(failed,'B-1');
 assert.equal(record.id,'B-1');assert.equal('bcgCategory' in record.details,false,'a failed view read: left out, the record still answers');
 const handed=client();
 assert.equal((await readBorrowerRecord(handed,'B-1',false,{bcgCategory:new Map([['B-1','dog']])})).details.bcgCategory,'dog');
 assert.equal((await readBorrowerRecord(handed,'B-1',false,{bcgCategory:new Map()})).details.bcgCategory,null);
 assert.equal('bcgCategory' in (await readBorrowerRecord(handed,'B-1',false,{bcgCategory:null})).details,false);
 assert.equal(handed.seen.some(({sql})=>/SAVEPOINT bcg|AS "bcgReady"/.test(sql)),false,'handed: no probe and no read of its own');
});
test('a borrower write never reads the category (no probe, no savepoint), nor in the record it answers',async()=>{
 const seen=[];const writer={query:async sql=>{seen.push(sql);
  if(/to_jsonb\(b\)\?'Referral Rebate Rate'/.test(sql))return {rows:[{id:'B-1',termsPresent:false,lightsReady:false,version:'a'.repeat(64),name:'Old'}]};
  if(/"Total Amount Loaned"/.test(sql))return {rows:[{referrerUnpaidAmount:'0.00'}]};
  if(/^SELECT 1 FROM public\."Borrowers"/.test(sql))return {rows:[],rowCount:0};
  return {rows:[],rowCount:1}}};
 const fields={name:'New',description:null,communicationName:null,instagramUsername:null,city:null,workingLocation:null,address:null,hidden:false,referrerId:null,preferredReceivingAccountId:null,note:null};
 const result=await mutateBorrowerRecord(writer,'edit','B-1',{expectedVersion:'a'.repeat(64),fields},()=>{});
 assert.equal(result.ok,true,JSON.stringify(result));assert.equal('bcgCategory' in result.value.item.details,false);
 assert.equal(seen.some(sql=>/reporting_borrower_matrix_v3|SAVEPOINT bcg/.test(sql)),false);
});
test('a record answered without the field keeps the category known for the same borrower; null or a new code replaces it',()=>{
 const known={id:'B-1',version:'a',details:{bcgCategory:'dog',outstandingPrincipal:'1.00'}};
 // A write response (no matrix read) or a read whose view read failed: the badge stays.
 const saved=keepBcgCategory({id:'B-1',version:'b',details:{outstandingPrincipal:'2.00'}},known);
 assert.deepEqual(saved,{id:'B-1',version:'b',details:{outstandingPrincipal:'2.00',bcgCategory:'dog'}});
 // An explicit null (outside the cohort) hides it; a new code replaces it; the answered record is returned as is.
 const outside={id:'B-1',details:{bcgCategory:null}},moved={id:'B-1',details:{bcgCategory:'star'}};
 assert.equal(keepBcgCategory(outside,known),outside);assert.equal(keepBcgCategory(moved,known),moved);
 // Another borrower, no previous record, or a previous record without the field: nothing is carried.
 const other={id:'B-2',details:{}};assert.equal(keepBcgCategory(other,known),other);assert.equal('bcgCategory' in keepBcgCategory(other,known).details,false);
 const fresh={id:'B-1',details:{}};assert.equal(keepBcgCategory(fresh,null),fresh);assert.equal(keepBcgCategory(fresh,{id:'B-1',details:{}}),fresh);
 // A previous explicit null is carried as null (still hidden); details-level, as the Collection pane holds them.
 assert.deepEqual(keepBcgDetails({a:1},{bcgCategory:null}),{a:1,bcgCategory:null});assert.deepEqual(keepBcgDetails({a:1},{bcgCategory:'cash_cow'}),{a:1,bcgCategory:'cash_cow'});
 assert.deepEqual(keepBcgDetails({a:1},undefined),{a:1});assert.equal(keepBcgDetails(null,{bcgCategory:'dog'}),null);
});
