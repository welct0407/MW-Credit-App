import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {disposablePool} from '../../scripts/rehearsal/disposable-pool.mjs';
import {seedPaymentFixture} from '../../scripts/rehearsal/payment-fixture.mjs';
import {planApplicationRole,reconcileApplicationRole} from '../../scripts/database/app-role-policy.mjs';
import {attestDisposableApplicationTarget} from '../../services/payment-command/application-target.mjs';
import {createApplicationRoleCommandStore} from '../../services/payment-command/store.mjs';
import {canonicalBorrowerFields} from '../../services/business/borrowers.mjs';
import {OWNER_EMAIL} from '../../services/lib/identity.mjs';
let admin,app,store,proof,fixture;const user='mw_app_dev_c_borrower_fixture';
const principal={ok:true,email:OWNER_EMAIL,subject:'independent-phase5-owner'};
const fields=(name='C borrower '+randomUUID())=>({name,description:'English synthetic',communicationName:'ช่องทางจำลอง',instagramUsername:'synthetic_test',city:'Bangkok',workingLocation:'Synthetic office',address:' line one\nบรรทัดสอง ',hidden:false,referrerId:null,preferredReceivingAccountId:fixture.receivingAccountId,note:' exact ไทย\n '});
before(async()=>{
 admin=await disposablePool(96);await admin.query(`CREATE ROLE ${user} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);await admin.query(`GRANT mw_app_dev TO ${user}`);
 const c=await admin.connect();try{const plan=await planApplicationRole(c,{database:'payment_rehearsal',creators:['postgres']});assert.deepEqual(plan.violations,[]);await reconcileApplicationRole(c,{database:'payment_rehearsal',creators:['postgres']},{apply:true})}finally{c.release()}
 app=new pg.Pool({host:'127.0.0.1',port:Number(process.env.PAYMENT_REHEARSAL_PORT),database:'payment_rehearsal',user,password:'',max:3});
 proof=await attestDisposableApplicationTarget({adminPool:admin,expectedDirectory:process.env.PAYMENT_REHEARSAL_DIRECTORY,runtimeUser:user,expectedVersion:96});
 fixture=await seedPaymentFixture(admin,'C-P5-B');await admin.query('UPDATE "Partners" SET "Login Email"=$1 WHERE "Row ID"=$2',[OWNER_EMAIL,fixture.actorId]);
 const prerequisite=(await admin.query('SELECT a."Active" AS account_active,h."Active" AS holder_active FROM "Cash Accounts" a JOIN "Cash Holders" h ON h."Row ID"=a."Ref Cash Holder" WHERE a."Row ID"=$1',[fixture.receivingAccountId])).rows[0];assert.equal(prerequisite.account_active,true);assert.equal(prerequisite.holder_active,true);
 store=createApplicationRoleCommandStore({pool:app,targetAttestation:proof,ownerTesting:true});
 const role=(await app.query('SELECT current_user AS name,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.name,user);assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
});
after(async()=>{await app?.end();await admin?.end()});
async function create(f=fields()){const id=randomUUID(),r=await store.borrowerRecord(principal,id,'create',{fields:f});assert.equal(r.status,200,JSON.stringify(r));return r.item}
async function assertReadMatchesWrite(read,write){assert.equal(read.status,200);const {asOf,businessDate,...business}=read.item;assert.match(asOf,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);assert.equal(new Date(asOf).toISOString(),asOf);const expectedDay=(await admin.query("SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date::text AS day")).rows[0].day;assert.equal(businessDate,expectedDay);
 // R206: a write response omits details.bcgCategory by design (no matrix view read in the write path, borrowers.mjs);
 // the read carries it (null here: the synthetic borrower is outside the active cohort). Compared without it.
 // R208: and details.closingAmountToday the same way (no quote read in the write path; "0" here, no open loan).
 assert.equal('bcgCategory' in write.details,false,'the write response has no BCG category');assert.equal('closingAmountToday' in write.details,false,'the write response has no closing amount');
 const {bcgCategory:_bcg,closingAmountToday:_closing,...details}=business.details;assert.deepEqual({...business,details},write)}
async function fingerprint(id){return(await admin.query('SELECT to_jsonb(b) AS value FROM "Borrowers" b WHERE "Row ID"=$1',[id])).rows[0]?.value}

test('B-C01 exact nullable and Unicode field roundtrip preserves immutable creation and AI fields',async()=>{
 const f=fields(),item=await create(f);for(const [key,value] of Object.entries(f))assert.deepEqual(item[key],value);
 const cleared={...f,description:null,communicationName:null,instagramUsername:null,city:null,workingLocation:null,address:null,hidden:null,referrerId:null,preferredReceivingAccountId:null,note:null};
 const changed=await store.borrowerRecord(principal,item.id,'edit',{expectedVersion:item.version,fields:cleared});assert.equal(changed.status,200);for(const [key,value] of Object.entries(cleared))assert.deepEqual(changed.item[key],value);assert.equal(changed.item.createdDate,item.createdDate);assert.equal(changed.item.aiCollectionEnabled,item.aiCollectionEnabled);assert.equal(changed.item.id,item.id);
 const read=await store.borrowerRecord(principal,item.id);await assertReadMatchesWrite(read,changed.item);
});

test('B-C02 closed editable fields reject forged identity, AI, date, missing and malformed values without writes',async()=>{
 const f=fields(),item=await create(f),original=await fingerprint(item.id);
 for(const invalid of [{...f,id:randomUUID()},{...f,aiCollectionEnabled:"invalid"},{...f,createdDate:'1900-01-01'},{...f,hidden:'false'},{...f,note:'bad\0note'},{...f,note:'\ud800'},{...f,referrerId:''},{...f,note:'x'.repeat(65537)},Object.fromEntries(Object.entries(f).filter(([key])=>key!=='note'))]){
  assert.throws(()=>canonicalBorrowerFields(invalid));const r=await store.borrowerRecord(principal,item.id,'edit',{expectedVersion:item.version,fields:invalid});assert.equal(r.status,400,JSON.stringify(r));assert.deepEqual(await fingerprint(item.id),original);
 }
});

test('B-C03 self/missing referrer and inactive cash account or holder are rejected atomically',async()=>{
 const item=await create(),original=await fingerprint(item.id),f=fields();
 for(const referrerId of [item.id,'missing-C-referrer']){assert.equal((await store.borrowerRecord(principal,item.id,'edit',{expectedVersion:item.version,fields:{...f,referrerId}})).code,'invalid_reference');assert.deepEqual(await fingerprint(item.id),original)}
 await admin.query('INSERT INTO "Cash Accounts"("Row ID","Ref Cash Holder","Account Label","Bank Name","Active","Default Account") VALUES($1,$2,$3,$4,false,false)',['C-P5-INACTIVE','ch:dad','C synthetic inactive','Synthetic']);
 assert.equal((await store.borrowerRecord(principal,item.id,'edit',{expectedVersion:item.version,fields:{...f,preferredReceivingAccountId:'C-P5-INACTIVE'}})).code,'invalid_reference');
 assert.deepEqual(await fingerprint(item.id),original);
 const holder=(await admin.query('SELECT h."Row ID" AS id,h."Active" AS active FROM "Cash Accounts" a JOIN "Cash Holders" h ON h."Row ID"=a."Ref Cash Holder" WHERE a."Row ID"=$1',[fixture.receivingAccountId])).rows[0];
 try{await admin.query('UPDATE "Cash Holders" SET "Active"=false WHERE "Row ID"=$1',[holder.id]);assert.equal((await store.borrowerRecord(principal,item.id,'edit',{expectedVersion:item.version,fields:f})).code,'invalid_reference')}finally{await admin.query('UPDATE "Cash Holders" SET "Active"=$1 WHERE "Row ID"=$2',[holder.active,holder.id])}
 assert.deepEqual(await fingerprint(item.id),original);
 const referenced=await create();const valid=await store.borrowerRecord(principal,item.id,'edit',{expectedVersion:item.version,fields:{...f,referrerId:referenced.id}});assert.equal(valid.status,200);assert.equal(valid.item.referrerId,referenced.id);
});

test('B-C04 referenced borrower deletion preserves full financial graph and stale delete cannot remove edited row',async()=>{
 const id=fixture.borrowerId,read=await store.borrowerRecord(principal,id),original=await fingerprint(id),loans=(await admin.query('SELECT to_jsonb(l) AS value FROM "Loans" l WHERE "Ref Borrowers"=$1 ORDER BY "Row ID"',[id])).rows;
 const rejected=await store.borrowerRecord(principal,id,'delete',{expectedVersion:read.item.version});assert.equal(rejected.status,422,JSON.stringify(rejected));assert.equal(rejected.code,'record_requires_reconciliation');assert.deepEqual(await fingerprint(id),original);assert.deepEqual((await admin.query('SELECT to_jsonb(l) AS value FROM "Loans" l WHERE "Ref Borrowers"=$1 ORDER BY "Row ID"',[id])).rows,loans);
 const item=await create(),edited=await store.borrowerRecord(principal,item.id,'edit',{expectedVersion:item.version,fields:{...fields(),note:'new note'}});assert.equal(edited.status,200);assert.equal((await store.borrowerRecord(principal,item.id,'delete',{expectedVersion:item.version})).status,409);await assertReadMatchesWrite(await store.borrowerRecord(principal,item.id),edited.item);
});

test('B-C05 simultaneous edits share one CAS winner and normalized duplicate creates never produce two rows',async()=>{
 const item=await create(),one=fields(),two=fields(),responses=await Promise.all([store.borrowerRecord(principal,item.id,'edit',{expectedVersion:item.version,fields:one}),store.borrowerRecord(principal,item.id,'edit',{expectedVersion:item.version,fields:two})]);assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);const winner=responses.find(r=>r.status===200);await assertReadMatchesWrite(await store.borrowerRecord(principal,item.id),winner.item);
 const name='Concurrent C '+randomUUID(),f=fields(name),ids=[randomUUID(),randomUUID()],creates=await Promise.all(ids.map((id,i)=>store.borrowerRecord(principal,id,'create',{fields:{...f,name:i?' '+name.toUpperCase()+' ':name}})));assert.deepEqual(creates.map(r=>r.status).sort(),[200,409]);assert.equal((await admin.query('SELECT count(*)::int AS n FROM "Borrowers" WHERE "Row ID"=ANY($1::text[])',[ids])).rows[0].n,1);
});

test('B-C06 owner, actor mapping and owner-testing boundary deny access without changes',async()=>{
 const item=await create(),original=await fingerprint(item.id);for(const p of [{...principal,ok:false},{...principal,email:'other@example.invalid'},{...principal,subject:''}])assert.equal((await store.borrowerRecord(p,item.id,'edit',{expectedVersion:item.version,fields:fields()})).status,403);
 const disabled=createApplicationRoleCommandStore({pool:app,targetAttestation:proof,ownerTesting:false});assert.equal((await disabled.borrowerRecord(principal,item.id)).status,403);
 try{await admin.query('UPDATE "Partners" SET "Login Email"=$1 WHERE "Row ID"=$2',['unmapped@example.invalid',fixture.actorId]);assert.equal((await store.borrowerRecord(principal,item.id,'edit',{expectedVersion:item.version,fields:fields()})).status,403)}finally{await admin.query('UPDATE "Partners" SET "Login Email"=$1 WHERE "Row ID"=$2',[OWNER_EMAIL,fixture.actorId])}
 assert.deepEqual(await fingerprint(item.id),original);
});




test('B-C07 optional assessment references unlink on deletion while complete existing snapshots survive',async()=>{
 const item=await create(),assessmentId=randomUUID(),labId=randomUUID();
 await admin.query('INSERT INTO "Loan Assessment"("Row ID","Ref Borrower","Proposed Loan Amount","Minimum Daily Profit Rate") VALUES($1,$2,100::money,0.01)',[assessmentId,item.id]);
 await admin.query('INSERT INTO "Loan Assessment SQL Lab"("Row ID","Ref Borrower","Proposed Loan Amount","Minimum Daily Profit Rate","SQL Forecast Start","SQL Forecast End") VALUES($1,$2,100::money,0.01,(CURRENT_TIMESTAMP AT TIME ZONE \'Asia/Bangkok\')::date-1,(CURRENT_TIMESTAMP AT TIME ZONE \'Asia/Bangkok\')::date+10)',[labId,item.id]);
 const snapshots=[];for(const [table,id] of [['Loan Assessment',assessmentId],['Loan Assessment SQL Lab',labId]])snapshots.push((await admin.query(`SELECT to_jsonb(a)-'Ref Borrower' AS value FROM "${table}" a WHERE "Row ID"=$1`,[id])).rows[0].value);
 const removed=await store.borrowerRecord(principal,item.id,'delete',{expectedVersion:item.version});assert.equal(removed.status,200,JSON.stringify(removed));assert.equal((await store.borrowerRecord(principal,item.id)).status,404);
 for(const [index,[table,id]] of [['Loan Assessment',assessmentId],['Loan Assessment SQL Lab',labId]].entries()){const row=(await admin.query(`SELECT "Ref Borrower" AS ref,to_jsonb(a)-'Ref Borrower' AS value FROM "${table}" a WHERE "Row ID"=$1`,[id])).rows[0];assert.equal(row.ref,null);assert.deepEqual(row.value,snapshots[index]);}
});

test('B-C08 first-screen derived metrics and reference labels agree with actual source and prototype formulas',async()=>{
 const f=fields(),referrer=await create();const item=await create({...f,referrerId:referrer.id});let response=await store.borrowerRecord(principal,item.id);assert.equal(response.item.details.referrerName,referrer.name);assert.equal(response.item.details.preferredReceivingAccountLabel,'Synthetic receiving account');assert.equal(response.item.details.coverageDate,null);assert.equal(Number(response.item.details.activeReturn),0);assert.equal(Number(response.item.details.closedReturn),0);
 response=await store.borrowerRecord(principal,fixture.borrowerId);const d=response.item.details;const raw=(await admin.query('SELECT "Total Amount Loaned" AS total,"Total Interest Earned" AS interest,"Total Number of Loans" AS count,"Total Outstanding Principal" AS outstanding,"Active Loan Interest Earned" AS active,"Has Closed Loan" AS closed,"Active Daily Interest" AS daily,(CURRENT_TIMESTAMP AT TIME ZONE \'Asia/Bangkok\')::date::text AS today FROM "Borrowers" WHERE "Row ID"=$1',[fixture.borrowerId])).rows[0];
 assert.equal(Number(d.totalAmountLoaned),Number(raw.total));assert.equal(Number(d.totalInterestEarned),Number(raw.interest));assert.equal(d.totalNumberOfLoans,raw.count);assert.equal(Number(d.activeReturn),Number(raw.outstanding)>0?Number(raw.active)/Number(raw.outstanding):0);assert.equal(Number(d.activeProfit),Number(raw.active)-Number(raw.outstanding));
 // R243: closed loans only; principal repaid on an open loan is not closed loan principal.
 const closed=Number((await admin.query('SELECT coalesce(sum("Principal Amount"::numeric),0) AS value FROM "Loans" WHERE "Ref Borrowers"=$1 AND "Loan Status"=$2',[fixture.borrowerId,'ปิดยอดแล้ว'])).rows[0].value);assert.equal(Number(d.closedPrincipal),closed);assert.equal(Number(d.closedInterest),Number(raw.interest)-Number(raw.active));assert.equal(Number(d.closedReturn),raw.closed&&closed>0?(Number(raw.interest)-Number(raw.active))/closed:0);
 assert.equal(Number(d.totalNumberOfLoans),2);assert.equal(Number(d.outstandingPrincipal),2000);assert.equal(d.coverageDate,null);
 // W5 owner rule: the borrower name is mandatory; a null or blank name is refused before any write.
 for(const name of [null,'','   ']){const id=randomUUID(),refused=await store.borrowerRecord(principal,id,'create',{fields:{...fields(),name}});assert.equal(refused.status,422,JSON.stringify(refused));assert.equal(refused.code,'borrower_name_required');assert.equal(await fingerprint(id),undefined)}
});

// R069: the Referrer picker lists every borrower (the former 25-row cap hid the rest); the safety cap only flags an over-large result.
test('B-C09 referrer options return every matching borrower in name order with nameless rows last and flag truncation only past the safety cap',async()=>{
 const tag='C-ref-'+randomUUID().slice(0,8),ids=[];
 for(let i=0;i<30;i++)ids.push((await create({...fields(`${tag} ${String(29-i).padStart(2,'0')}`),description:`${tag} english ${i}`})).id);
 const nameless='C-P5-NAMELESS-'+randomUUID();await admin.query('INSERT INTO "Borrowers"("Row ID","Borrower Name","Description","Creation Date") VALUES($1,NULL,$2,CURRENT_DATE)',[nameless,`${tag} nameless English`]);
 // The disposable cluster is initialised with --locale=C, so code-point order is the database order.
 const cmp=(x,y)=>x<y?-1:x>y?1:0,ordered=rows=>[...rows].sort((a,b)=>(a.label===null)-(b.label===null)||cmp(a.label??'',b.label??'')||cmp(a.id,b.id));
 const all=await store.borrowerOptions(principal,'');assert.equal(all.status,200,JSON.stringify(all));assert.equal(all.truncated,undefined);
 const total=Number((await admin.query('SELECT count(*) AS n FROM "Borrowers"')).rows[0].n);assert.ok(total>25);assert.equal(all.referrers.length,total);
 for(const id of [...ids,nameless])assert.ok(all.referrers.some(row=>row.id===id),id);
 assert.deepEqual(all.referrers,ordered(all.referrers));assert.equal(all.referrers.at(-1).label,null);
 const found=await store.borrowerOptions(principal,tag.toUpperCase());assert.equal(found.status,200);assert.equal(found.truncated,undefined);
 assert.deepEqual(found.referrers.map(row=>row.id),[...ids].reverse().concat(nameless));assert.equal(found.referrers.at(-1).description,`${tag} nameless English`);
 assert.deepEqual((await store.borrowerOptions(principal,`${tag} English 7`)).referrers.map(row=>row.id),[ids[7]]);
 const bulk='C-bulk-'+randomUUID().slice(0,8);
 await admin.query(`INSERT INTO "Borrowers"("Row ID","Borrower Name","Creation Date") SELECT $1||lpad(g::text,4,'0'),$1||' name '||lpad(g::text,4,'0'),CURRENT_DATE FROM generate_series(1,1001) g`,[bulk]);
 try{const capped=await store.borrowerOptions(principal,bulk);assert.equal(capped.status,200);assert.equal(capped.truncated,true);assert.equal(capped.referrers.length,1000);assert.equal(capped.referrers[0].id,bulk+'0001');assert.equal(capped.referrers.at(-1).id,bulk+'1000')}
 finally{await admin.query('DELETE FROM "Borrowers" WHERE "Row ID" LIKE $1',[bulk+'%'])}
});

test('R120 before V135 (this V96 database) the record carries no referral rebate terms and the version still matches SQL',async()=>{
 const item=await create();for(const key of ['referralRebateRate','referralRebateCap'])assert.equal(Object.hasOwn(item,key),false,key);
 assert.equal(Object.hasOwn(item.details,'referralRebateRateEffective'),false);
 assert.equal(item.version,(await admin.query('SELECT public.pwa_borrower_version_v2($1) AS v',[item.id])).rows[0].v,'the Node mirror equals pwa_borrower_version_v2');
});

// R153 (V148): the borrower's Instagram group chat link through the Node borrower record path. This suite runs at V96, so the
// column is added here with the exact V148 statement (column and check), used, and dropped again; the real V148 command
// path (pwa_submit_operation_v2, pwa_borrower_version_v2 against the Node mirror) is covered in Test-RebateOffset.sql.
// Invented links only.
test('R153 the group chat link: absent before the column; with it a create, keep, change and clear round trip; bad links refused',async()=>{
 const before=await create();assert.equal(Object.hasOwn(before,'igGroupUrl'),false,'before V148 the record carries no link');
 assert.equal(before.version,(await admin.query('SELECT public.pwa_borrower_version_v2($1) AS v',[before.id])).rows[0].v,'the Node mirror equals pwa_borrower_version_v2 without the column');
 await admin.query(`ALTER TABLE public."Borrowers" ADD COLUMN "IG Group URL" text,
 ADD CONSTRAINT borrowers_ig_group_url_check CHECK ("IG Group URL" IS NULL OR "IG Group URL" ~ '^https://((www\\.)?instagram\\.com/direct/|ig\\.me/)[A-Za-z0-9._~%/?=&+-]{1,255}$')`);
 try{
  const link='https://www.instagram.com/direct/t/100000000000001/',other='https://ig.me/j/InventedLink01/';
  const old=(await store.borrowerRecord(principal,before.id)).item;assert.equal(old.igGroupUrl,null,'an existing borrower reads null');assert.notEqual(old.version,before.version,'the column joins the version');
  const f=fields(),id=randomUUID(),created=await store.borrowerRecord(principal,id,'create',{fields:{...f,igGroupUrl:link}});assert.equal(created.status,200,JSON.stringify(created));
  assert.equal(created.item.igGroupUrl,link);assert.equal((await admin.query('SELECT "IG Group URL" AS u FROM "Borrowers" WHERE "Row ID"=$1',[id])).rows[0].u,link);
  // An edit without the key (an earlier client) keeps the link and, with nothing changed, the version.
  const kept=await store.borrowerRecord(principal,id,'edit',{expectedVersion:created.item.version,fields:f});assert.equal(kept.status,200,JSON.stringify(kept));
  assert.equal(kept.item.igGroupUrl,link);assert.equal(kept.item.version,created.item.version);
  const changed=await store.borrowerRecord(principal,id,'edit',{expectedVersion:kept.item.version,fields:{...f,igGroupUrl:other}});assert.equal(changed.status,200);assert.equal(changed.item.igGroupUrl,other);assert.notEqual(changed.item.version,kept.item.version);
  const stale=await store.borrowerRecord(principal,id,'edit',{expectedVersion:kept.item.version,fields:{...f,igGroupUrl:null}});assert.equal(stale.status,409,'an edit on the version before the link change conflicts');
  const original=await fingerprint(id);
  for(const bad of ['http://www.instagram.com/direct/t/100000000000001/','https://www.example.invalid/direct/t/1/','https://user@www.instagram.com/direct/t/1/','','https://ig.me/'+'a'.repeat(256),1]){
   const r=await store.borrowerRecord(principal,id,'edit',{expectedVersion:changed.item.version,fields:{...f,igGroupUrl:bad}});assert.equal(r.status,400,JSON.stringify(bad));
  }
  assert.deepEqual(await fingerprint(id),original,'refused links write nothing');
  const cleared=await store.borrowerRecord(principal,id,'edit',{expectedVersion:changed.item.version,fields:{...f,igGroupUrl:null}});assert.equal(cleared.status,200);assert.equal(cleared.item.igGroupUrl,null);
  const read=await store.borrowerRecord(principal,id);assert.equal(read.item.igGroupUrl,null);assert.equal(read.item.version,cleared.item.version);
  // The column check refuses a bad value written directly.
  await assert.rejects(admin.query('UPDATE "Borrowers" SET "IG Group URL"=$2 WHERE "Row ID"=$1',[id,'https://ig.me/']),error=>error.code==='23514');
 }finally{await admin.query('ALTER TABLE public."Borrowers" DROP COLUMN IF EXISTS "IG Group URL"')}
 const after=(await store.borrowerRecord(principal,before.id)).item;assert.equal(Object.hasOwn(after,'igGroupUrl'),false);assert.equal(after.version,before.version,'without the column the version is as before');
});

// R154 (V149): the group's invite link through the Node borrower record path, as R153: the column is added here with the
// exact V149 statement, used and dropped; the real V149 command path is covered in Test-RebateOffset.sql. Invented links.
test('R154 the group invite link: absent before the column; with it a create, keep, change and clear round trip; bad links refused',async()=>{
 const before=await create();assert.equal(Object.hasOwn(before,'igGroupInviteLink'),false,'before V149 the record carries no invite link');
 await admin.query(`ALTER TABLE public."Borrowers" ADD COLUMN "IG Group Invite Link" text,
 ADD CONSTRAINT borrowers_ig_group_invite_link_check CHECK ("IG Group Invite Link" IS NULL OR "IG Group Invite Link" ~ '^https://ig\\.me/j/[A-Za-z0-9._~%/?=&+-]{1,255}$')`);
 try{
  const invite='https://ig.me/j/AbCdEfGh12345678/',other='https://ig.me/j/ZyXwVuTs98765432';
  const old=(await store.borrowerRecord(principal,before.id)).item;assert.equal(old.igGroupInviteLink,null);assert.equal(Object.hasOwn(old,'igGroupUrl'),false,'the other link stays absent');assert.notEqual(old.version,before.version);
  const f=fields(),id=randomUUID(),created=await store.borrowerRecord(principal,id,'create',{fields:{...f,igGroupInviteLink:invite}});assert.equal(created.status,200,JSON.stringify(created));assert.equal(created.item.igGroupInviteLink,invite);
  const kept=await store.borrowerRecord(principal,id,'edit',{expectedVersion:created.item.version,fields:f});assert.equal(kept.status,200);assert.equal(kept.item.igGroupInviteLink,invite);assert.equal(kept.item.version,created.item.version);
  const changed=await store.borrowerRecord(principal,id,'edit',{expectedVersion:kept.item.version,fields:{...f,igGroupInviteLink:other}});assert.equal(changed.status,200);assert.equal(changed.item.igGroupInviteLink,other);assert.notEqual(changed.item.version,kept.item.version);
  const original=await fingerprint(id);
  for(const bad of ['https://www.instagram.com/direct/t/100000000000001/','http://ig.me/j/AbCdEfGh12345678/','https://ig.me/m/invented_user/','','https://ig.me/j/'+'a'.repeat(256),1]){
   const r=await store.borrowerRecord(principal,id,'edit',{expectedVersion:changed.item.version,fields:{...f,igGroupInviteLink:bad}});assert.equal(r.status,400,JSON.stringify(bad));
  }
  assert.deepEqual(await fingerprint(id),original,'refused links write nothing');
  const cleared=await store.borrowerRecord(principal,id,'edit',{expectedVersion:changed.item.version,fields:{...f,igGroupInviteLink:null}});assert.equal(cleared.status,200);assert.equal(cleared.item.igGroupInviteLink,null);
  await assert.rejects(admin.query('UPDATE "Borrowers" SET "IG Group Invite Link"=$2 WHERE "Row ID"=$1',[id,'https://ig.me/j/']),error=>error.code==='23514');
 }finally{await admin.query('ALTER TABLE public."Borrowers" DROP COLUMN IF EXISTS "IG Group Invite Link"')}
 const after=(await store.borrowerRecord(principal,before.id)).item;assert.equal(Object.hasOwn(after,'igGroupInviteLink'),false);assert.equal(after.version,before.version);
});

// R210 (V161): the AI Messages flag through the Node borrower record path, as R154: the column is added here with the
// exact V161 statement, used and dropped; the real V161 command path (pwa_submit_operation_v2, the version hash, replay)
// is covered in Test-RebateOffset.sql. Synthetic rows only.
test('R210 AI Messages: absent before the column; with it false by default, set alone, kept by other edits; null refused; stale conflicts',async()=>{
 const before=await create();assert.equal(Object.hasOwn(before,'aiMessagesEnabled'),false,'before V161 the record carries no AI Messages flag');
 await admin.query('ALTER TABLE public."Borrowers" ADD COLUMN "AI Messages Enabled" boolean NOT NULL DEFAULT false');
 try{
  const old=(await store.borrowerRecord(principal,before.id)).item;assert.equal(old.aiMessagesEnabled,false,'an existing borrower is false');assert.notEqual(old.version,before.version,'the flag is part of the version');
  const f=fields(),id=randomUUID(),created=await store.borrowerRecord(principal,id,'create',{fields:{...f,aiCollectionEnabled:true}});assert.equal(created.status,200,JSON.stringify(created));
  assert.equal(created.item.aiMessagesEnabled,false,'a create without the key is false');assert.equal(created.item.aiCollectionEnabled,true);
  const on=await store.borrowerRecord(principal,id,'edit',{expectedVersion:created.item.version,fields:{...f,aiMessagesEnabled:true}});assert.equal(on.status,200,JSON.stringify(on));
  assert.equal(on.item.aiMessagesEnabled,true);assert.equal(on.item.aiCollectionEnabled,true,'AI Collection is kept');assert.notEqual(on.item.version,created.item.version);
  const collectionOff=await store.borrowerRecord(principal,id,'edit',{expectedVersion:on.item.version,fields:{...f,aiCollectionEnabled:false}});assert.equal(collectionOff.status,200);
  assert.equal(collectionOff.item.aiMessagesEnabled,true,'an edit without the key keeps AI Messages');assert.equal(collectionOff.item.aiCollectionEnabled,false);
  const kept=await store.borrowerRecord(principal,id,'edit',{expectedVersion:collectionOff.item.version,fields:f});assert.equal(kept.status,200);assert.equal(kept.item.aiMessagesEnabled,true);assert.equal(kept.item.version,collectionOff.item.version);
  const original=await fingerprint(id);
  for(const bad of [null,'true',1,0,{},[true]])assert.throws(()=>canonicalBorrowerFields({...f,aiMessagesEnabled:bad}),/invalid_request/,JSON.stringify(bad));
  for(const bad of [null,'true',1])assert.equal((await store.borrowerRecord(principal,id,'edit',{expectedVersion:kept.item.version,fields:{...f,aiMessagesEnabled:bad}})).status,400,JSON.stringify(bad));
  const stale=await store.borrowerRecord(principal,id,'edit',{expectedVersion:on.item.version,fields:{...f,aiMessagesEnabled:false}});assert.equal(stale.status,409,'an edit on an earlier version conflicts');
  assert.deepEqual(await fingerprint(id),original,'refused and stale edits write nothing');
  const createdOn=await store.borrowerRecord(principal,randomUUID(),'create',{fields:{...fields(),aiMessagesEnabled:true}});assert.equal(createdOn.status,200);assert.equal(createdOn.item.aiMessagesEnabled,true);
  await assert.rejects(admin.query('UPDATE "Borrowers" SET "AI Messages Enabled"=NULL WHERE "Row ID"=$1',[id]),error=>error.code==='23502');
 }finally{await admin.query('ALTER TABLE public."Borrowers" DROP COLUMN IF EXISTS "AI Messages Enabled"')}
 const after=(await store.borrowerRecord(principal,before.id)).item;assert.equal(Object.hasOwn(after,'aiMessagesEnabled'),false);assert.equal(after.version,before.version);
});

// R189 (owner, 28 November 2026): the unpaid charges of a borrower whose open loans all have auto charge disabled (NULL
// counts as disabled): current (Charge Date up to today, Bangkok) and total (future-dated recorded charges included),
// from Amount Remaining. Any auto-charged open loan, or no open loan, gives null for both. Synthetic rows only.
test('R189 unpaid charges: current and total for all-manual open loans; null with an auto-charged open loan or only closed loans',async()=>{
 const today="(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date",tag='C-R189-'+randomUUID().slice(0,8);
 const unpaid=async id=>{const r=await store.borrowerRecord(principal,id);assert.equal(r.status,200,JSON.stringify(r));return [r.item.details.unpaidChargesCurrent,r.item.details.unpaidChargesTotal]};
 const loan=(id,borrower,auto,status='ยังไม่ปิดยอด')=>admin.query(`INSERT INTO "Loans"("Row ID","Ref Borrowers","Ref Disbursed From Cash Account","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled","Close Date") VALUES($1,$2,$3,${today}-20,1000::money,$4,'กำหนดวันชำระ',$5,CASE WHEN $4='ปิดยอดแล้ว' THEN ${today}-1 END)`,[id,borrower,fixture.lendingAccountId,status,auto]);
 const charge=(id,loanId,days,principalDue,interestDue)=>admin.query(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES($1,$2,${today}+$3::integer,$4::numeric::money,$5::numeric::money)`,[id,loanId,days,principalDue,interestDue]);
 const repay=(chargeId,loanId,principalPaid,interestPaid)=>admin.query(`INSERT INTO "Repayments"("Row ID","Payment Date","Principal Paid","Interest Paid","Notes","Ref Loans","Ref Charges","Created By") VALUES($1,${today},$2::numeric::money,$3::numeric::money,'R189 synthetic',$4,$5,$6)`,[chargeId+'-R',principalPaid,interestPaid,loanId,chargeId,OWNER_EMAIL]);
 const manual=(await create()).id;assert.deepEqual(await unpaid(manual),[null,null],'no loan: null');
 const L1=tag+'-L1';await loan(L1,manual,false);assert.deepEqual(await unpaid(manual),['0.00','0.00'],'a manual open loan with no charge: zero');
 await charge(tag+'-PAST',L1,-3,100,10);// 110 current
 await charge(tag+'-LATE',L1,-5,200,20);await repay(tag+'-LATE',L1,50,0);// overdue and part paid: 170 current
 await charge(tag+'-PAID',L1,-1,40,4);await repay(tag+'-PAID',L1,40,4);// fully paid: 0
 await charge(tag+'-TODAY',L1,0,0,15);// due today: current
 await charge(tag+'-NEXT',L1,2,0,15);await charge(tag+'-LATER',L1,5,300,30);// future-dated: total only
 assert.equal(Number((await admin.query('SELECT "Amount Remaining" AS v FROM "Charges" WHERE "Row ID"=$1',[tag+'-LATE'])).rows[0].v),170,'Amount Remaining follows the repayment');
 assert.deepEqual(await unpaid(manual),['295.00','640.00']);
 // A NULL flag counts as disabled.
 const L2=tag+'-L2';await loan(L2,manual,null);await charge(tag+'-L2C',L2,-2,10,0);assert.deepEqual(await unpaid(manual),['305.00','650.00'],'NULL auto charge is manual');
 // One auto-charged open loan hides both; switching it to manual shows them again (its own charges count too).
 const L3=tag+'-L3';await loan(L3,manual,true);await charge(tag+'-L3C',L3,-1,5,0);assert.deepEqual(await unpaid(manual),[null,null],'an auto-charged open loan: null');
 await admin.query('UPDATE "Loans" SET "Auto Charge Enabled"=false WHERE "Row ID"=$1',[L3]);assert.deepEqual(await unpaid(manual),['310.00','655.00']);
 // A closed loan, auto-charged or not, is out of scope; a borrower with only closed loans reads null.
 const closedOnly=(await create()).id,L4=tag+'-L4';await loan(L4,closedOnly,false,'ปิดยอดแล้ว');await charge(tag+'-L4C',L4,-2,10,0);
 assert.deepEqual(await unpaid(closedOnly),[null,null],'only closed loans: null');
 const L5=tag+'-L5';await loan(L5,manual,true,'ปิดยอดแล้ว');assert.deepEqual(await unpaid(manual),['310.00','655.00'],'a closed auto-charged loan does not hide the lines');
 // Fully paid charges read zero, not null.
 const paid=(await create()).id,L6=tag+'-L6';await loan(L6,paid,false);await charge(tag+'-L6C',L6,-1,30,3);await repay(tag+'-L6C',L6,30,3);await charge(tag+'-L6F',L6,3,0,0);
 assert.deepEqual(await unpaid(paid),['0.00','0.00'],'fully paid: zero');
});
