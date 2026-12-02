import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {readOfflineDatasetDelta} from '../../services/business/offline-dataset-delta.mjs';
import {canonicalDeltaValue} from '../../services/api/offline-dataset-delta.mjs';
import {applyDatasetPatch as apply,deltaMovesRows,datasetDigests} from '../../services/lib/offline-dataset-digest.mjs';

// R078 protocol v4 equality proof on a disposable PostgreSQL database migrated through V97 (never DEV or PROD).
// MW_V4_LAB_URL=postgres://postgres@127.0.0.1:5498/loan_manager_dev node --test tests/integration/offline-delta-v4-equality-lab.test.mjs
// For each change a client holding the previous bundle applies the server's answer (a v4 delta, or the walk the
// server falls back to); the result must equal a fresh full walk of the same database, row for row.
const url=process.env.MW_V4_LAB_URL;
const lab=url?new URL(url):null;
const disposable=!!lab&&['127.0.0.1','localhost'].includes(lab.hostname)&&lab.pathname==='/loan_manager_dev';
const actor={issuer:'synthetic',subject:'owner',partnerId:'lab-partner'};
const plain=value=>JSON.parse(JSON.stringify(canonicalDeltaValue(value)));
const rr=async(client,work)=>{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');try{return await work()}finally{await client.query('ROLLBACK')}};
const sha256=text=>createHash('sha256').update(text).digest('hex');
/** The client's reconciliation request for a stored bundle (R078); the server answers match, mismatch(keys), stale or changed. */
const reconcile=async(client,domain,state)=>rr(client,async()=>readOfflineDatasetDelta(client,actor,domain,{reconcile:true,sourceVersion:state.sourceVersion,digests:await datasetDigests(state.data,sha256)}));
async function walk(client,domain='records'){
 const data={};let cursor=null,changes=null,sourceVersion=null;
 for(let step=0;step<800;step++){
  const response=await rr(client,()=>readOfflineDatasetDelta(client,actor,domain,{cursor,need:[],sourceVersion:null,acceptChanged:true}));
  const chunk=await rr(client,()=>readOfflineDatasetDelta(client,actor,domain,{cursor,need:[...new Set(response.patches.flatMap(patch=>patch.refs))],sourceVersion:null,acceptChanged:true}));
  assert.deepEqual(chunk.patches,response.patches);changes??=response.changes??null;
  for(const patch of response.patches)apply(data,{...patch,value:patch.mode==='append'||patch.mode==='upsert'?patch.refs.map(ref=>chunk.values[ref]):chunk.values[patch.refs[0]]});
  if(response.complete){sourceVersion=response.sourceVersion;break}
  cursor=response.nextCursor;
 }
 return {data:plain(data),sourceVersion,changes};
}
/** What a client does with the server's answer to its previous bundle. */
async function refresh(client,state){
 const response=await rr(client,()=>readOfflineDatasetDelta(client,actor,'records',{cursor:null,need:[],sourceVersion:state.sourceVersion,acceptChanged:true,since:state.changes}));
 if(response.unchanged)return {kind:'unchanged',state};
 if(response.schemaVersion!==4)return {kind:'walk',state:await walk(client)};
 const fetched=await rr(client,()=>readOfflineDatasetDelta(client,actor,'records',{cursor:null,need:[...new Set(response.patches.flatMap(patch=>patch.refs))],sourceVersion:state.sourceVersion,acceptChanged:true,since:state.changes}));
 const hydrated=response.patches.map(patch=>({...patch,value:patch.mode==='append'||patch.mode==='upsert'?patch.refs.map(ref=>fetched.values[ref]):fetched.values[patch.refs[0]]}));
 // The client walks instead of applying a delta that moved rows between owners.
 if(deltaMovesRows(state.data,hydrated))return {kind:'walk (rows moved)',state:await walk(client)};
 const data=structuredClone(state.data);
 for(const patch of hydrated)apply(data,patch);
 return {kind:'delta',keys:[...new Set(response.patches.map(patch=>patch.key))],state:{data:plain(data),sourceVersion:response.sourceVersion,changes:response.changes}};
}
const rowId=row=>row?.id??row?.borrowerId+'/'+row?.month??JSON.stringify(row);
/** Differences by key and row id; row order is reported separately (a client re-sorts for display). */
function differences(left,right){
 const out=[];
 for(const key of new Set([...Object.keys(left),...Object.keys(right)])){
  const a=left[key],b=right[key];
  if(JSON.stringify(a)===JSON.stringify(b))continue;
  if(Array.isArray(a)&&Array.isArray(b)){
   const index=list=>new Map(list.map(row=>[rowId(row),JSON.stringify(row)]));const ia=index(a),ib=index(b);
   const rows=[...new Set([...ia.keys(),...ib.keys()])].filter(id=>ia.get(id)!==ib.get(id));
   const fields=rows.slice(0,1).flatMap(rowKey=>{const x=JSON.parse(ia.get(rowKey)??'{}'),y=JSON.parse(ib.get(rowKey)??'{}');return Object.keys({...x,...y}).filter(field=>JSON.stringify(x[field])!==JSON.stringify(y[field]))});
   out.push(rows.length?`${key}: ${rows.length} rows differ (${rows.slice(0,3).join(', ')}; fields ${fields.join('/')})`:`${key}: order only`);
  }else if(a&&b&&typeof a==='object'&&!Array.isArray(a)){
   out.push(`${key}: `+Object.keys({...a,...b}).filter(field=>JSON.stringify(a[field])!==JSON.stringify(b[field])).map(field=>field+(Array.isArray(a[field])&&Array.isArray(b[field])&&[...a[field]].map(row=>JSON.stringify(row)).sort().join()===[...b[field]].map(row=>JSON.stringify(row)).sort().join()?' (order only)':' (content)')).join(','));
  }else out.push(`${key}: differs`);
 }
 return out;
}
test('a client holding the previous bundle ends equal to a fresh full walk after each kind of change',{skip:!disposable&&'set MW_V4_LAB_URL to a disposable 127.0.0.1 loan_manager_dev'},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 try{
  const q=(sql,params)=>client.query(sql,params);
  if(!(await q(`SELECT 1 FROM public."Cash Accounts" WHERE "Row ID"='CI-DAD'`)).rowCount)await q(readFileSync(new URL('../../scripts/database/Test-CashAccountFixtures.sql',import.meta.url),'utf8').replace(/^\\.*$/gm,''));
  if(!(await q('SELECT 1 FROM public."Statistics"')).rowCount)await q(`INSERT INTO "Statistics"("Row ID","Statistics ID") VALUES ('lab-statistics','lab')`);
  const id=randomUUID().slice(0,8),A='EQ-A-'+id,B='EQ-B-'+id,C='EQ-C-'+id,LA='EQ-LA-'+id,LB='EQ-LB-'+id,partner='EQ-P-'+id;
  await q(`INSERT INTO "Partners"("Row ID","Partner Role") VALUES ($1,'A')`,[partner]);
  await q(`INSERT INTO "Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES ($1,$2,current_date,'Contribution',100000::money)`,['EQ-CP-'+id,partner]);
  for(const [borrower,name] of [[A,'Alpha'],[B,'Bravo'],[C,'Charlie']])await q(`INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES ($1,$2)`,[borrower,name+' '+id]);
  await q(`UPDATE "Borrowers" SET "Ref Referrer"=$1 WHERE "Row ID"=$2`,[A,C]);
  for(const [loan,borrower] of [[LA,A],[LB,B]]){
   await q(`INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled") VALUES ('CI-LISA',$1,$2,current_date-10,100::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false)`,[loan,borrower]);
   for(const day of [3,2,1])await q(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES ($1,$2,current_date-$3::int,30::money,5::money)`,[`EQ-CH-${loan}-${day}`,loan,day]);
  }
  // R159: a closing payment embeds the referral rebates of its loan (closeRebates: state, settlement, offset, the payee's
  // owed total, referrer labels). Referrer R refers X and Y; X's loan is closed with a V3 rebate to R. Closing a loan and
  // its rebate are a data fixture here (replica mode, still logged), not the close command.
  const R='EQ-RR-'+id,X='EQ-RX-'+id,Y='EQ-RY-'+id,LX='EQ-RLX-'+id,LY='EQ-RLY-'+id,PX='EQ-RPX-'+id,PY='EQ-RPY-'+id,PO='EQ-RPO-'+id,E1='EQ-RE1-'+id,E2='EQ-RE2-'+id,ST=randomUUID();
  const replica=async work=>{await q('BEGIN');await q('SET LOCAL session_replication_role=replica');try{await work();await q('COMMIT')}catch(error){await q('ROLLBACK');throw error}};
  const closingPayment=(payment,borrower,amount)=>q(`INSERT INTO "Payments"("Ref Received By Cash Account","Row ID","Status","Ref Borrower","Amount Received","Payment Date","Allocation Method") VALUES ('CI-DAD',$1,'Processed',$2,$3::numeric::money,current_date,'Loan Close')`,[payment,borrower,amount]);
  const rebate=(expense,loan,amount,referred)=>q(`INSERT INTO "Business Expenses"("Row ID","Expense Date","Expense Category","Amount","Ref Payee Borrower","Ref Related Loan","Ref Related Borrower","Source Key","Rebate Rate","Rebate Cap","Source Type","Rule Version","Allocation Basis","Partner A Share","Partner B Share","Partner A Expense","Partner B Expense") VALUES ($1,current_date,'Referral Rebate',$2::numeric::money,$3,$4,$5,'REFERRAL_REBATE:'||$4,0.1,100,'Referral Rebate','REFERRAL_REBATE_V3','Equal',0.5,0.5,$2::numeric::money,0::money)`,[expense,amount,R,loan,referred]);
  await replica(async()=>{
   for(const [borrower,name] of [[R,'Romeo'],[X,'Xray'],[Y,'Yankee']])await q(`INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES ($1,$2)`,[borrower,name+' '+id]);
   await q(`UPDATE "Borrowers" SET "Ref Referrer"=$1 WHERE "Row ID"=ANY($2)`,[R,[X,Y]]);
   for(const [loan,borrower] of [[LX,X],[LY,Y]])await q(`INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled") VALUES ('CI-LISA',$1,$2,current_date-10,100::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false)`,[loan,borrower]);
   await closingPayment(PX,X,100);await q(`UPDATE "Loans" SET "Ref Closing Payment"=$1 WHERE "Row ID"=$2`,[PX,LX]);await rebate(E1,LX,10,X);
  });
  let state=await walk(client);
  assert.ok(state.data.payments.find(payment=>payment.id===PX)?.closeRebates?.length,'the closing payment carries its rebate');
  const scenarios=[
   ['payment on A',async()=>q(`INSERT INTO "Payments"("Ref Received By Cash Account","Row ID","Status","Ref Borrower","Amount Received","Payment Date","Allocation Method") VALUES ('CI-DAD',$1,'Processing',$2,50::money,current_date,'Lump Sum')`,['EQ-PAY1-'+id,A])],
   ['rename referrer A (C refers to A)',async()=>q(`UPDATE "Borrowers" SET "Borrower Name"='Alpha renamed '||$2 WHERE "Row ID"=$1`,[A,id])],
   ['loan reassigned from B to C',async()=>q(`UPDATE "Loans" SET "Ref Borrowers"=$2 WHERE "Row ID"=$1`,[LB,C])],
   // The service refuses this edit; a data repair under replica mode (still logged, V97 ENABLE ALWAYS) is the valid fixture.
   ['payment moved from A to B (repair under replica mode)',async()=>{await q('BEGIN');await q('SET LOCAL session_replication_role=replica');await q(`UPDATE "Payments" SET "Ref Borrower"=$2 WHERE "Row ID"=$1`,['EQ-PAY1-'+id,B]);await q('COMMIT')}],
   ['payment target loan changed (repair under replica mode)',async()=>{await q('BEGIN');await q('SET LOCAL session_replication_role=replica');await q(`UPDATE "Payments" SET "Ref Target Loan"=$2 WHERE "Row ID"=$1`,['EQ-PAY1-'+id,LB]);await q('COMMIT')}],
   ['charge edited',async()=>q(`UPDATE "Charges" SET "Interest Due"=7::money WHERE "Row ID"=$1`,[`EQ-CH-${LA}-1`])],
   ['new borrower',async()=>q(`INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES ($1,'Delta '||$2)`,['EQ-D-'+id,id])],
   ['borrower hidden',async()=>q(`UPDATE "Borrowers" SET "Hidden Flag"=true WHERE "Row ID"=$1`,['EQ-D-'+id])],
   ['expense linked to a loan',async()=>q(`INSERT INTO "Business Expenses"("Row ID","Expense Date","Amount","Ref Related Loan","Ref Related Borrower","Ref Paid By Cash Account","Expense Category") VALUES ($1,current_date,10::money,$2,$3,'CI-LISA','Other')`,['EQ-EX-'+id,LA,A])],
   ['receipt attached to a payment',async()=>q(`UPDATE "Payments" SET "Uploaded Receipt"='manual-receipts/x/y.png',"Uploaded Receipt At"=now() WHERE "Row ID"=$1`,['EQ-PAY1-'+id])],
   ['two borrowers in one delta',async()=>{await q(`UPDATE "Borrowers" SET "Borrower Note"='n1' WHERE "Row ID"=$1`,[A]);await q(`UPDATE "Borrowers" SET "Borrower Note"='n2' WHERE "Row ID"=$1`,[B])}],
   ['expense payee changed to B',async()=>q(`UPDATE "Business Expenses" SET "Ref Payee Borrower"=$2 WHERE "Row ID"=$1`,['EQ-EX-'+id,B])],
   ['contribution (dashboard only)',async()=>q(`INSERT INTO "Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES ($1,$2,current_date,'Contribution',500::money)`,['EQ-CP2-'+id,partner])],
   ['rename borrower named by an expense',async()=>q(`UPDATE "Borrowers" SET "Borrower Name"='Alpha again '||$2 WHERE "Row ID"=$1`,[A,id])],
   ['referrer cleared on C',async()=>q(`UPDATE "Borrowers" SET "Ref Referrer"=NULL WHERE "Row ID"=$1`,[C])],
   ['referrer set to B on C',async()=>q(`UPDATE "Borrowers" SET "Ref Referrer"=$2 WHERE "Row ID"=$1`,[C,B])],
   // R155: a borrower detail of the referrer (isReferrer) and of an expense payee (expensesOwedAmount) depends on other rows.
   ['new borrower referred by C',async()=>q(`INSERT INTO "Borrowers"("Row ID","Borrower Name","Ref Referrer") VALUES ($1,'Echo '||$2,$3)`,['EQ-E-'+id,id,C])],
   ['pending expense with payee C',async()=>q(`INSERT INTO "Business Expenses"("Row ID","Expense Date","Amount","Ref Payee Borrower","Expense Category","Source Type") VALUES ($1,current_date,25::money,$2,'Other','Manual')`,['EQ-EXP-'+id,C])],
   ['pending expense of payee C paid',async()=>q(`UPDATE "Business Expenses" SET "Ref Paid By Cash Account"='CI-LISA' WHERE "Row ID"=$1`,['EQ-EXP-'+id])],
   ['rename B (referrer of C, payee of expense)',async()=>q(`UPDATE "Borrowers" SET "Borrower Name"='Bravo renamed '||$2 WHERE "Row ID"=$1`,[B,id])],
   ['repayment on A paid via payment of B',async()=>q(`INSERT INTO "Repayments"("Row ID","Ref Loans","Ref Charges","Ref Payment","Payment Date","Principal Paid","Interest Paid") VALUES ($1,$2,$3,$4,current_date,1::money,1::money)`,['EQ-R2-'+id,LA,`EQ-CH-${LA}-3`,'EQ-PAY1-'+id])],
   ['direct repayment row on B charge',async()=>q(`INSERT INTO "Repayments"("Row ID","Ref Loans","Ref Charges","Payment Date","Principal Paid","Interest Paid") VALUES ($1,$2,$3,current_date,1::money,1::money)`,['EQ-R-'+id,LA,`EQ-CH-${LA}-2`])],
   ['repayment on A with payment of B (repair under replica mode)',async()=>{await q('BEGIN');await q('SET LOCAL session_replication_role=replica');await q(`INSERT INTO "Repayments"("Row ID","Ref Loans","Ref Charges","Ref Payment","Payment Date","Principal Paid","Interest Paid") VALUES ($1,$2,$3,$4,current_date,1::money,1::money)`,['EQ-R3-'+id,LA,`EQ-CH-${LA}-3`,'EQ-PAY1-'+id]);await q('COMMIT')}],
   // R159: each change below leaves an earlier closing payment's closeRebates stale unless the delta re-reads it.
   ['second referred loan of R closes (new rebate, owed total of R)',async()=>replica(async()=>{await closingPayment(PY,Y,100);await q(`UPDATE "Loans" SET "Ref Closing Payment"=$1 WHERE "Row ID"=$2`,[PY,LY]);await rebate(E2,LY,7,Y)})],
   ['rebate of X settled',async()=>replica(async()=>{await q(`INSERT INTO pwa_rebate_settlements(id,payee_borrower_id,settlement_date,amount,paid_by_cash_holder,paid_by_cash_account,payment_method,created_by) VALUES ($1,$2,current_date,10,'ch:lisa','CI-LISA','Cash','lab')`,[ST,R]);await q(`UPDATE "Business Expenses" SET "Ref Rebate Settlement"=$1 WHERE "Row ID"=$2`,[ST,E1])})],
   ['rebate of Y offset by a payment of R',async()=>replica(async()=>{await closingPayment(PO,R,3);await q(`UPDATE "Business Expenses" SET "Ref Offset Payment"=$1 WHERE "Row ID"=$2`,[PO,E2])})],
   ['rename referrer R (named by closing payments)',async()=>q(`UPDATE "Borrowers" SET "Borrower Name"='Romeo renamed '||$2 WHERE "Row ID"=$1`,[R,id])],
   ['offset payment amount changed',async()=>replica(()=>q(`UPDATE "Payments" SET "Amount Received"=4::money WHERE "Row ID"=$1`,[PO]))],
   ['settlement of the rebate of X removed',async()=>replica(async()=>{await q(`UPDATE "Business Expenses" SET "Ref Rebate Settlement"=NULL WHERE "Row ID"=$1`,[E1]);await q(`DELETE FROM pwa_rebate_settlements WHERE id=$1`,[ST])})],
   // R161: the DM button reads the held borrower record (instagramUsername, aiCollectionEnabled); an edit of either reaches it.
   ['Instagram Username edited (R161 DM link source)',async()=>q(`UPDATE "Borrowers" SET "Instagram Username"='@invented.r161' WHERE "Row ID"=$1`,[X])],
   ['AI collection turned off (R161 DM link source)',async()=>q(`UPDATE "Borrowers" SET "AI Collection Enabled"=false WHERE "Row ID"=$1`,[X])],
   ['Daily Analytics refreshed (dashboard)',async()=>q('SELECT refresh_daily_analytics(current_date-1,current_date)')],
   ['TRUNCATE Daily Analytics (marker, dashboard re-read)',async()=>q('TRUNCATE "Daily Analytics"')],
   ['cash account label (expect walk)',async()=>q(`UPDATE "Cash Accounts" SET "Account Label"='Renamed '||$2 WHERE "Row ID"=$1`,['CI-DAD',id])],
   ['payment deleted',async()=>q(`DELETE FROM "Payments" WHERE "Row ID"=$1`,['EQ-PAY1-'+id])],
   ['TRUNCATE Payment Allocations CASCADE (marker -> walk)',async()=>q('TRUNCATE "Payment Allocations" CASCADE')],
  ];
  const report=[];
  for(const [label,change] of scenarios){
   try{await change()}catch(error){report.push(`${label}: change refused (${error.message.slice(0,60)})`);continue}
   const result=await refresh(client,state),fresh=await walk(client),diff=differences(result.state.data,fresh.data);
   // Equal data reconciles to a match, whichever way the client got it (delta, walk or unchanged).
   const recon=await reconcile(client,'records',result.state);
   if(recon.result!=='match')report.push(`${label}: RECONCILE MISMATCH ${recon.result} ${JSON.stringify(recon.keys)}`);
   report.push(`${label}: ${result.kind}${result.keys?' ['+result.keys.join(',')+']':''} ${diff.length?'MISMATCH '+diff.join('; '):'equal'}`);
   state=result.kind==='unchanged'?state:result.state;
   if(diff.length)state=fresh;
  }
  console.log(report.join('\n'));
  assert.ok(report.every(line=>!line.includes('MISMATCH')),'\n'+report.join('\n'));
 }finally{await client.end()}
});

test('a transaction that commits after the cursor was taken is still delivered by the next delta',{skip:!disposable&&'set MW_V4_LAB_URL to a disposable 127.0.0.1 loan_manager_dev'},async()=>{
 const client=new pg.Client({connectionString:url}),slow=new pg.Client({connectionString:url}),quick=new pg.Client({connectionString:url});
 await Promise.all([client.connect(),slow.connect(),quick.connect()]);
 try{
  if(!(await client.query(`SELECT 1 FROM public."Cash Accounts" WHERE "Row ID"='CI-DAD'`)).rowCount)await client.query(readFileSync(new URL('../../scripts/database/Test-CashAccountFixtures.sql',import.meta.url),'utf8').replace(/^\\.*$/gm,''));
  if(!(await client.query('SELECT 1 FROM public."Statistics"')).rowCount)await client.query(`INSERT INTO "Statistics"("Row ID","Statistics ID") VALUES ('lab-statistics','lab')`);
  const id=randomUUID().slice(0,8),A='LT-A-'+id,B='LT-B-'+id,L='LT-L-'+id;
  for(const [borrower,name] of [[A,'Late A'],[B,'Late B']])await client.query(`INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES ($1,$2)`,[borrower,name+' '+id]);
  await client.query(`INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled") VALUES ('CI-LISA',$1,$2,current_date-10,100::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false)`,[L,A]);
  await client.query(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES ($1,$2,current_date-1,30::money,5::money)`,['LT-CH-'+id,L]);
  const s0=await walk(client);
  // The slow transaction logs its change first (lower seq) and commits last; the quick one commits in between.
  await slow.query('BEGIN');await slow.query(`UPDATE "Charges" SET "Interest Due"=9::money WHERE "Row ID"=$1`,['LT-CH-'+id]);
  await quick.query(`UPDATE "Borrowers" SET "Borrower Note"='quick' WHERE "Row ID"=$1`,[B]);
  const s1=await refresh(client,s0);assert.equal(s1.kind,'delta');
  await slow.query('COMMIT');
  const s2=await refresh(client,s1.state),fresh=await walk(client);
  assert.equal(s2.kind,'delta');assert.ok(s2.keys.includes('charges'),'the late commit arrives with the next delta');
  assert.deepEqual(differences(s2.state.data,fresh.data).filter(line=>!line.endsWith('order only')),[]);
 }finally{await Promise.all([client.end(),slow.end(),quick.end()])}
});

/** One corrupted item on the phone side, per top-level key of every domain; the server names exactly that key and a full walk heals it. */
const mutations={
 leaf:(data,key)=>{const target=Array.isArray(data[key])?data[key][0]:data[key];const flip=holder=>{for(const name of Object.keys(holder).sort()){const value=holder[name];if(typeof value==='string'&&name!=='asOf'){holder[name]=value+'~';return true}if(typeof value==='number'){holder[name]=value+1;return true}if(typeof value==='boolean'){holder[name]=!value;return true}if(value&&typeof value==='object'&&flip(value))return true}return false};return !!target&&typeof target==='object'&&flip(target)},
 dropRow:(data,key)=>{if(!Array.isArray(data[key])||!data[key].length)return false;data[key].shift();return true},
 swapRows:(data,key)=>{if(!Array.isArray(data[key])||data[key].length<2||JSON.stringify(data[key][0])===JSON.stringify(data[key][1]))return false;[data[key][0],data[key][1]]=[data[key][1],data[key][0]];return true},
};
test('a corrupted item in any key of any domain is named by reconciliation and healed by a walk',{skip:!disposable&&'set MW_V4_LAB_URL to a disposable 127.0.0.1 loan_manager_dev'},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 try{
  if(!(await client.query(`SELECT 1 FROM public."Cash Accounts" WHERE "Row ID"='CI-DAD'`)).rowCount)await client.query(readFileSync(new URL('../../scripts/database/Test-CashAccountFixtures.sql',import.meta.url),'utf8').replace(/^\\.*$/gm,''));
  if(!(await client.query('SELECT 1 FROM public."Statistics"')).rowCount)await client.query(`INSERT INTO "Statistics"("Row ID","Statistics ID") VALUES ('lab-statistics','lab')`);
  if(!(await client.query(`SELECT 1 FROM public."Partners" WHERE "Row ID"='lab-partner'`)).rowCount)await client.query(`INSERT INTO "Partners"("Row ID","Partner Role","Partner Name") VALUES ('lab-partner','B','Lab partner')`);
  const id=randomUUID().slice(0,8),A='CR-A-'+id,B='CR-B-'+id,L='CR-L-'+id;
  for(const [borrower,name] of [[A,'Corrupt A'],[B,'Corrupt B']])await client.query(`INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES ($1,$2)`,[borrower,name+' '+id]);
  await client.query(`INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled") VALUES ('CI-LISA',$1,$2,current_date-10,100::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false)`,[L,A]);
  for(const day of [2,1])await client.query(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES ($1,$2,current_date-$3::int,30::money,5::money)`,[`CR-CH-${day}-${id}`,L,day]);
  await client.query(`INSERT INTO "Payments"("Ref Received By Cash Account","Row ID","Status","Ref Borrower","Amount Received","Payment Date","Allocation Method") VALUES ('CI-DAD',$1,'Processing',$2,20::money,current_date,'Lump Sum')`,['CR-PAY-'+id,A]);
  const lines=[];
  for(const domain of ['records','collection','cash','management']){
   const state=await walk(client,domain);assert.equal((await reconcile(client,domain,state)).result,'match',domain+' matches before any corruption');
   for(const key of Object.keys(state.data).sort())for(const [name,mutate] of Object.entries(mutations)){
    const corrupt=structuredClone(state.data);if(!mutate(corrupt,key))continue;
    const answer=await reconcile(client,domain,{...state,data:corrupt});
    assert.equal(answer.result,'mismatch',`${domain}.${key} ${name}`);assert.deepEqual(answer.keys,[key],`${domain}.${key} ${name}`);
    lines.push(`${domain}.${key}.${name}`);
   }
   // Healing: the client's forced walk produces data the server matches again.
   const healed=await walk(client,domain);assert.equal((await reconcile(client,domain,healed)).result,'match',domain+' matches after the healing walk');
  }
  console.log(lines.length+' corruptions detected: '+lines.filter(line=>line.startsWith('records.payments')||line.startsWith('records.loans')||line.startsWith('records.borrowers')).join(', '));
  assert.ok(lines.some(line=>line.startsWith('records.payments.leaf')),'a records detail row was corrupted and detected');
 }finally{await client.end()}
});

// R196 (owner, 2 December 2026): walk chunks carry their values and are packed by budget for an inline client; the need
// path keeps the page counts. Whatever the packing, a client must end with the same bundle and the same digests.
/** A whole walk as a client stores it: inline values where the answer carries them, the rest by need requests. */
async function walkBy(client,domain,request={},options={}){
 const data={};let cursor=null,sourceVersion=null,changes=null,chunks=0,needs=0,inline=0;
 for(let step=0;step<3000;step++){
  const ask=need=>rr(client,()=>readOfflineDatasetDelta(client,actor,domain,{cursor,need,sourceVersion:null,acceptChanged:true,...request},options));
  const response=await ask([]),refs=[...new Set(response.patches.flatMap(patch=>patch.refs))],values={...response.values};chunks++;inline+=Object.keys(values).length;changes??=response.changes??null;
  for(let missing=refs.filter(ref=>!(ref in values));missing.length;missing=refs.filter(ref=>!(ref in values))){const fetched=await ask(missing.slice(0,2048));needs++;assert.deepEqual(fetched.patches,response.patches,domain+': the need answer repeats the manifest');const before=Object.keys(values).length;Object.assign(values,fetched.values);assert.ok(Object.keys(values).length>before,domain+': the need answer brings values')}
  for(const patch of response.patches)apply(data,{...patch,value:patch.mode==='append'||patch.mode==='upsert'?patch.refs.map(ref=>values[ref]):values[patch.refs[0]]});
  if(response.complete){sourceVersion=response.sourceVersion;break}
  cursor=response.nextCursor;
 }
 return {data:plain(data),sourceVersion,changes,chunks,needs,inline};
}
test('R196 every domain ends with the same bundle and digests by need (page counts), inline one page per chunk and inline with a huge budget',{skip:!disposable&&'set MW_V4_LAB_URL to a disposable 127.0.0.1 loan_manager_dev'},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 try{
  const q=(sql,params)=>client.query(sql,params);
  if(!(await q(`SELECT 1 FROM public."Cash Accounts" WHERE "Row ID"='CI-DAD'`)).rowCount)await q(readFileSync(new URL('../../scripts/database/Test-CashAccountFixtures.sql',import.meta.url),'utf8').replace(/^\\.*$/gm,''));
  if(!(await q('SELECT 1 FROM public."Statistics"')).rowCount)await q(`INSERT INTO "Statistics"("Row ID","Statistics ID") VALUES ('lab-statistics','lab')`);
  if(!(await q(`SELECT 1 FROM public."Partners" WHERE "Row ID"='lab-partner'`)).rowCount)await q(`INSERT INTO "Partners"("Row ID","Partner Role","Partner Name") VALUES ('lab-partner','B','Lab partner')`);
  // Enough rows for several pages in every packing: 30 borrowers, each with a loan, three charges and a payment.
  const id=randomUUID().slice(0,8);
  for(let n=0;n<30;n++){const borrower=`PK-B-${id}-${n}`,loan=`PK-L-${id}-${n}`;
   await q(`INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES ($1,$2)`,[borrower,'Pack '+id+' '+n]);
   await q(`INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled") VALUES ('CI-LISA',$1,$2,current_date-10,100::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false)`,[loan,borrower]);
   for(const day of [3,2,1])await q(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES ($1,$2,current_date-$3::int,30::money,5::money)`,[`PK-CH-${id}-${n}-${day}`,loan,day]);
   await q(`INSERT INTO "Payments"("Ref Received By Cash Account","Row ID","Status","Ref Borrower","Amount Received","Payment Date","Allocation Method") VALUES ('CI-DAD',$1,'Processing',$2,20::money,current_date,'Lump Sum')`,[`PK-PAY-${id}-${n}`,borrower]);
  }
  const huge={milliseconds:600000,pages:100000,values:1e9,bytes:1e12},report=[];
  for(const domain of ['records','collection','cash','management']){
   const legacy=await walkBy(client,domain),single=await walkBy(client,domain,{inlineValues:true},{walkBudget:{milliseconds:0}}),packed=await walkBy(client,domain,{inlineValues:true}),wide=await walkBy(client,domain,{inlineValues:true},{walkBudget:huge});
   assert.equal(legacy.inline,0,domain+': a client that does not declare inlineValues gets none');assert.ok(legacy.needs>=1,domain);
   for(const [name,walk] of [['one page per chunk',single],['default budget',packed],['huge budget',wide]]){
    assert.deepEqual(differences(walk.data,legacy.data),[],domain+' '+name);assert.deepEqual(walk.data,legacy.data,domain+' '+name);assert.equal(walk.sourceVersion,legacy.sourceVersion,domain+' '+name);
    assert.deepEqual(await datasetDigests(walk.data,sha256),await datasetDigests(legacy.data,sha256),domain+' '+name);
    assert.equal((await reconcile(client,domain,walk)).result,'match',domain+' '+name+' reconciles');
   }
   // The default budget stays under the inline caps (no need round); so does one page per chunk.
   assert.equal(single.needs,0,domain);assert.equal(packed.needs,0,domain);assert.ok(single.chunks>=packed.chunks&&packed.chunks>=wide.chunks,domain+' chunks '+[single.chunks,packed.chunks,wide.chunks]);
   report.push(`${domain}: need ${legacy.chunks} chunks + ${legacy.needs} need, one-page ${single.chunks}, default ${packed.chunks}, huge ${wide.chunks} (${wide.needs} need)`);
  }
  console.log(report.join('; '));
 }finally{await client.end()}
});
test('R196 a delta gives the same bundle with its values inline (one request) and by need, and both equal a fresh walk',{skip:!disposable&&'set MW_V4_LAB_URL to a disposable 127.0.0.1 loan_manager_dev'},async()=>{
 const client=new pg.Client({connectionString:url});await client.connect();
 try{
  const q=(sql,params)=>client.query(sql,params);
  if(!(await q(`SELECT 1 FROM public."Cash Accounts" WHERE "Row ID"='CI-DAD'`)).rowCount)await q(readFileSync(new URL('../../scripts/database/Test-CashAccountFixtures.sql',import.meta.url),'utf8').replace(/^\\.*$/gm,''));
  if(!(await q('SELECT 1 FROM public."Statistics"')).rowCount)await q(`INSERT INTO "Statistics"("Row ID","Statistics ID") VALUES ('lab-statistics','lab')`);
  // Six borrowers with 20 charges each change in one window: a delta of several hundred values, inside the limits
  // (8 borrowers) and far above the old inline count for one borrower's rows alone.
  const id=randomUUID().slice(0,8),borrowers=Array.from({length:6},(_,n)=>`IN-B-${id}-${n}`);
  for(const [n,borrower] of borrowers.entries()){const loan=`IN-L-${id}-${n}`;
   await q(`INSERT INTO "Borrowers"("Row ID","Borrower Name") VALUES ($1,$2)`,[borrower,'Inline '+id+' '+n]);
   await q(`INSERT INTO "Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Status","Loan Type","Auto Charge Enabled") VALUES ('CI-LISA',$1,$2,current_date-30,100::money,'ยังไม่ปิดยอด','กำหนดวันชำระ',false)`,[loan,borrower]);
   for(let day=20;day>=1;day--)await q(`INSERT INTO "Charges"("Row ID","Ref Loans","Charge Date","Principal Due","Interest Due") VALUES ($1,$2,current_date-$3::int,3::money,1::money)`,[`IN-CH-${id}-${n}-${day}`,loan,day]);
  }
  const before=await walk(client);
  for(const borrower of borrowers)await q(`UPDATE "Borrowers" SET "Borrower Note"='inline '||$2 WHERE "Row ID"=$1`,[borrower,id]);
  const request={cursor:null,need:[],sourceVersion:before.sourceVersion,acceptChanged:true,since:before.changes};
  const manifest=await rr(client,()=>readOfflineDatasetDelta(client,actor,'records',request)),inline=await rr(client,()=>readOfflineDatasetDelta(client,actor,'records',{...request,inlineValues:true}));
  assert.equal(manifest.schemaVersion,4,'a delta, not a walk');assert.equal(inline.schemaVersion,4);assert.deepEqual(inline.patches,manifest.patches,'the same manifest');assert.deepEqual(manifest.values,{});
  const refs=[...new Set(manifest.patches.flatMap(patch=>patch.refs))];assert.ok(refs.length>100,'values in the delta: '+refs.length);
  assert.deepEqual(Object.keys(inline.values).sort(),[...refs].sort(),'every value travels inline: no need request');
  const fetched={};for(let offset=0;offset<refs.length;offset+=2048)Object.assign(fetched,(await rr(client,()=>readOfflineDatasetDelta(client,actor,'records',{...request,need:refs.slice(offset,offset+2048)}))).values);
  const applied=values=>{const data=structuredClone(before.data);for(const patch of manifest.patches)apply(data,{...patch,value:patch.mode==='append'||patch.mode==='upsert'?patch.refs.map(ref=>values[ref]):values[patch.refs[0]]});return plain(data)};
  const byNeed=applied(fetched),byInline=applied(inline.values),fresh=await walk(client);
  assert.deepEqual(byInline,byNeed);assert.deepEqual(differences(byInline,fresh.data),[]);
  assert.equal((await reconcile(client,'records',{data:byInline,sourceVersion:inline.sourceVersion})).result,'match');
  console.log('delta of '+refs.length+' values: inline in one request, '+Math.ceil(refs.length/2048)+' need request(s) otherwise');
 }finally{await client.end()}
});
