import test from 'node:test';import assert from 'node:assert/strict';
import {readCollection,projectCollection} from '../../services/api/collection-read-contract.mjs';
import {readOwnerPaymentDraft,readPaymentDraft,decodeDraftCursor} from '../../services/payment-command/draft.mjs';
import {readFileSync} from 'node:fs';
import {collectionStatusLine,collectionStatusParts,collectionStatusText,sincePaymentText} from '../../apps/pwa/src/collection-status-text.ts';
test('Collection group projection uses full filtered window before cursor and limit, preserving unavailable',async()=>{let sql,params;const row={id:'B',rank:0,overdue_days:null,sort_days:0,borrower_name:'Thai',borrower_description:'English',amount_due:'100',amount_remaining:'100',amount_collected:'0',prepaid_today:'0',prepaid_only:false,group_remaining:'25000',group_collected:'2850'};const client={query:async(q,p)=>{if(q.includes('CURRENT_TIMESTAMP AS'))return{rows:[{businessDate:'2026-10-10',asOf:'2026-10-10T00:00:00Z'}]};if(q.startsWith('SELECT EXISTS'))return{rows:[{invalid:false}]};if(q.includes('pwa_group_chat_summaries'))return{rows:[{allowed:false}]};/* R146: no summary grant here */if(q.includes("a.attname = 'IG Group"))return{rows:[{allowed:false}]};/* R158: no group link grant here */if(q.includes('borrower_ig_accounts'))return{rows:[{allowed:false}]};/* R226: no account grant here */sql=q;params=p;return{rows:[row,{...row,id:'C'}]}}};const result=await readCollection(client,{limit:1,after:{businessDate:'2026-10-10',rank:0,days:0,name:'Alpha',id:'A'},query:'%_'});assert.equal(result.items.length,1);assert.equal(result.items[0].groupRemaining,'25000');assert.equal(result.items[0].groupCollected,'2850');assert.match(sql,/sum\(amount_collected::numeric\) OVER \(PARTITION BY rank\)/);assert.ok(sql.indexOf('AS group_collected')<sql.indexOf('SELECT * FROM totals WHERE'));assert.equal(projectCollection({...row,rank:4,group_collected:null}).groupCollected,null);assert.ok(result.nextCursor);assert.match(sql,/filtered AS \(SELECT \* FROM summaries WHERE/);assert.match(sql,/sum\(amount_remaining::numeric\) OVER \(PARTITION BY rank\)/);assert.ok(sql.indexOf('OVER (PARTITION BY rank)')<sql.indexOf('SELECT * FROM totals WHERE'));assert.match(sql,/count\(\*\) FILTER \(WHERE amount_remaining IS NULL\)/);assert.deepEqual(params,['2026-10-10',null,0,'A',2,'%_','Alpha',0]);assert.equal(projectCollection({...row,group_remaining:null}).groupRemaining,null)});
// R231 (owner): the payment draft no longer reads or returns the borrower's preferred receiving account; the receiving
// account always starts empty and is filled only by hand or by slip recognition.
test('R231 draft carries no preferred receiving account and does not read the borrower column',async()=>{for(const fixture of [false,true]){let selectedBorrower=false;const client={query:async(q,p)=>{if(q.includes(' AS day'))return{rows:[{day:'2026-10-10',instant:'2026-10-10T00:00:00Z'}]};if(q.includes('AS description FROM public."Borrowers"')){selectedBorrower=true;assert.doesNotMatch(q,/Preferred Receiving/);assert.deepEqual(p,['borrower']);return{rows:[{name:'Thai',description:'English',preferred_account:'B'}]}}if(q.includes('AS blocked'))return{rows:[{blocked:false}]};if(q.startsWith('SELECT EXISTS'))return{rows:[{invalid:false}]};if(q.includes('Account Label')){assert.match(q,/a\."Active" IS TRUE AND h\."Active" IS TRUE/);return{rows:[{id:'A',label:'Alpha'},{id:'B',label:'Beta'}]}}return{rows:[]}}};const result=fixture?await readPaymentDraft(client,{borrowerId:'borrower',chargeIds:[],cashAccountIds:['A','B']}):await readOwnerPaymentDraft(client,'borrower');assert.ok(selectedBorrower);assert.equal(Object.hasOwn(result,'preferredReceivingAccountId'),false);assert.deepEqual(result.accounts.map(row=>row.id),['A','B'])}});

test('receiving display uses latest-first global keyset, binds cursor version, and leaves auto-assignment separate',async()=>{const base={v:3,borrowerId:'B',scope:'all',businessDate:'2026-10-10',chargeDate:'2026-10-09',id:'C'};const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');assert.deepEqual(decodeDraftCursor(encode(base),'B','all'),base);assert.throws(()=>decodeDraftCursor(encode({...base,v:2}),'B','all'));assert.throws(()=>decodeDraftCursor(encode(base),'other','all'));let pageSql,params;const client={query:async(q,p)=>{if(q.includes(' AS day'))return{rows:[{day:base.businessDate,instant:'2026-10-10T00:00:00Z'}]};if(q.includes('AS description FROM public."Borrowers"'))return{rows:[{name:'Name',description:'English',preferred_account:null}]};if(q.includes('AS blocked'))return{rows:[{blocked:false}]};if(q.startsWith('SELECT EXISTS'))return{rows:[{invalid:false}]};if(q.includes('LIMIT $6')){pageSql=q;params=p;}return{rows:[]}}};await readOwnerPaymentDraft(client,'B',{scope:'all',limit:25,cursor:encode(base)});assert.match(pageSql,/ORDER BY c\."Charge Date" DESC,c\."Row ID" COLLATE "C" DESC LIMIT \$6/);assert.match(pageSql,/c\."Charge Date"<\$3::date/);assert.match(pageSql,/COLLATE "C"<\$4::text/);assert.equal(params[2],'2026-10-09');assert.equal(params[3],'C');assert.equal(params[5],26);});
test('R102 the board orders by rank, then the long overdue days key, then name and id, and resumes inside the group',async()=>{let sql,params;const client={query:async(q,p)=>{if(q.includes('CURRENT_TIMESTAMP AS'))return{rows:[{businessDate:'2026-10-10',asOf:'2026-10-10T00:00:00Z'}]};if(q.startsWith('SELECT EXISTS'))return{rows:[{invalid:false}]};if(q.includes('pwa_group_chat_summaries'))return{rows:[{allowed:false}]};/* R146: no summary grant here */if(q.includes("a.attname = 'IG Group"))return{rows:[{allowed:false}]};/* R158: no group link grant here */if(q.includes('borrower_ig_accounts'))return{rows:[{allowed:false}]};/* R226: no account grant here */sql=q;params=p;return{rows:[{id:'L19',rank:3,overdue_days:19,sort_days:19,borrower_name:'Zed',borrower_description:null,amount_due:'1',amount_remaining:'1',amount_collected:'0',prepaid_today:'0',prepaid_only:false,group_remaining:'2',group_collected:'0'},{id:'L23',rank:3,overdue_days:23,sort_days:23,borrower_name:'Amy',borrower_description:null,amount_due:'1',amount_remaining:'1',amount_collected:'0',prepaid_today:'0',prepaid_only:false,group_remaining:'2',group_collected:'0'}]}}};const result=await readCollection(client,{limit:1,after:{businessDate:'2026-10-10',rank:3,days:10,name:'Bob',id:'L10'}});assert.match(sql,/ORDER BY rank, sort_days, COALESCE\(borrower_name, ''\) COLLATE "C" ASC, id COLLATE "C" ASC/);assert.match(sql,/rank = \$3 AND \(sort_days > \$8::integer OR \(sort_days = \$8::integer AND/);assert.deepEqual([params[2],params[7],params[6],params[3]],[3,10,'Bob','L10']);const next=JSON.parse(Buffer.from(result.nextCursor,'base64url').toString());assert.deepEqual([next.v,next.rank,next.days,next.name,next.id],[7,3,19,'Zed','L19'])});
// R183: the overdue group resumes by the same keyset: its days key, name, id. R190: the key is any count from 0 (a weekly
// loan 1 day late can be 12 days since a payment) and 2147483647 for a row without a usable count, which sorts last.
const NO_COUNT=2147483647;
test('R183/R190 the board resumes inside the overdue group by its days key, then name and id; the next cursor carries the row\'s key',async()=>{let sql,params;const row=(id,days,name)=>({id,rank:2,overdue_days:3,sort_days:days,since_last_payment_days:days===NO_COUNT?null:days,never_paid:days===NO_COUNT?null:false,borrower_name:name,borrower_description:null,amount_due:'1',amount_remaining:'1',amount_collected:'0',prepaid_today:'0',prepaid_only:false,group_remaining:'3',group_collected:'0'});
 const client={query:async(q,p)=>{if(q.includes('CURRENT_TIMESTAMP AS'))return{rows:[{businessDate:'2026-10-10',asOf:'2026-10-10T00:00:00Z'}]};if(q.startsWith('SELECT EXISTS'))return{rows:[{invalid:false}]};if(q.includes('pwa_group_chat_summaries'))return{rows:[{allowed:false}]};if(q.includes("a.attname = 'IG Group"))return{rows:[{allowed:false}]};if(q.includes('borrower_ig_accounts'))return{rows:[{allowed:false}]};/* R226: no account grant here */if(q.includes('has_column_privilege'))return{rows:[{allowed:true}]};sql=q;params=p;return{rows:[row('O3',3,'Zed'),row('O12',12,'Amy')]}}};
 const result=await readCollection(client,{limit:1,after:{businessDate:'2026-10-10',rank:2,days:0,name:'Bob',id:'O0'}});
 assert.match(sql,/CASE WHEN rank = 3 THEN since_days WHEN rank = 2 THEN CASE WHEN since_days >= 0 THEN since_days ELSE 2147483647 END ELSE 0 END AS sort_days/);
 assert.match(sql,/ORDER BY rank, sort_days, COALESCE\(borrower_name, ''\) COLLATE "C" ASC, id COLLATE "C" ASC/);assert.match(sql,/rank = \$3 AND \(sort_days > \$8::integer OR \(sort_days = \$8::integer AND/);
 assert.deepEqual([params[2],params[7],params[6],params[3]],[2,0,'Bob','O0']);
 assert.deepEqual(result.items.map(item=>[item.id,item.status,item.sinceLastPaymentDays]),[['O3','overdue',3]]);
 const next=JSON.parse(Buffer.from(result.nextCursor,'base64url').toString());assert.deepEqual([next.v,next.rank,next.days,next.name,next.id],[7,2,3,'Zed','O3']);
 // R190: a page ending at 8 or more days resumes there (the R183 cap of 7 is gone), and that cursor is accepted back.
 const eight=await readCollection({query:async(q,p)=>{const value=await client.query(q,p);return q===sql?{rows:[row('O8',8,'Amy'),row('O12',12,'Bea')]}:value}},{limit:1,after:null});
 const eightCursor=JSON.parse(Buffer.from(eight.nextCursor,'base64url').toString());assert.deepEqual([eightCursor.v,eightCursor.rank,eightCursor.days],[7,2,8]);
 assert.deepEqual(eight.items.map(item=>[item.id,item.sinceLastPaymentDays]),[['O8',8]]);
 await readCollection(client,{limit:1,after:{businessDate:'2026-10-10',rank:2,days:12,name:'Bea',id:'O12'}});
 assert.deepEqual([params[2],params[7],params[6],params[3]],[2,12,'Bea','O12']);
 // A page ending on a row without a usable count resumes from the sentinel key.
 const last=await readCollection({query:async(q,p)=>{const value=await client.query(q,p);return q===sql?{rows:[row('ON',NO_COUNT,'Amy'),row('ONb',NO_COUNT,'Bea')]}:value}},{limit:1,after:null});
 assert.deepEqual(JSON.parse(Buffer.from(last.nextCursor,'base64url').toString()).days,NO_COUNT);
 assert.deepEqual(last.items.map(item=>[item.id,item.sinceLastPaymentDays,item.neverPaid]),[['ON',null,null]]);
});

// R190 (COL-LATE-01 to 03, Echo's strings): the status line of an Overdue or Long overdue tile, "<status> · N days late ·
// <last payment>". Long overdue uses the short payment form, Overdue the full one; "today", "yesterday" and "never paid"
// are the same in both; no usable payment count leaves the payment part out, no usable overdueDays the late part.
test('R190 tile status line: status, days late and last payment in English and Thai',()=>{
 const line=(row,thai=false)=>collectionStatusLine(row,thai);
 assert.equal(line({status:'overdue',overdueDays:1,sinceLastPaymentDays:12,neverPaid:false}),'Overdue · 1 day late · paid 12 days ago');
 assert.equal(line({status:'overdue',overdueDays:20,sinceLastPaymentDays:1,neverPaid:false}),'Overdue · 20 days late · paid yesterday');
 assert.equal(line({status:'overdue',overdueDays:3,sinceLastPaymentDays:0,neverPaid:false}),'Overdue · 3 days late · paid today');
 assert.equal(line({status:'overdue',overdueDays:3,sinceLastPaymentDays:-2,neverPaid:false}),'Overdue · 3 days late · paid today');
 assert.equal(line({status:'overdue',overdueDays:1,sinceLastPaymentDays:8,neverPaid:true}),'Overdue · 1 day late · never paid');
 assert.equal(line({status:'long_overdue',overdueDays:9,sinceLastPaymentDays:10,neverPaid:false}),'Long overdue · 9 days late · paid 10d ago');
 assert.equal(line({status:'long_overdue',overdueDays:12,sinceLastPaymentDays:12,neverPaid:true}),'Long overdue · 12 days late · never paid');
 assert.equal(line({status:'long_overdue',overdueDays:12,sinceLastPaymentDays:null,neverPaid:null}),'Long overdue · 12 days late');
 assert.equal(line({status:'long_overdue',overdueDays:12}),'Long overdue · 12 days late','a cached row without the payment fields');
 assert.equal(line({status:'overdue',overdueDays:5,sinceLastPaymentDays:Number.NaN,neverPaid:false}),'Overdue · 5 days late');
 assert.equal(line({status:'overdue',sinceLastPaymentDays:4,neverPaid:false}),'Overdue · paid 4 days ago','no usable overdueDays leaves out the late part');
 assert.equal(line({status:'overdue',overdueDays:5,sinceLastPaymentDays:2.5,neverPaid:false}),'Overdue · 5 days late','a fraction is no count');
 for(const bad of [0,-1,1.5,Number.NaN,Number.POSITIVE_INFINITY,'3'])assert.equal(line({status:'overdue',overdueDays:bad,sinceLastPaymentDays:2,neverPaid:false}),'Overdue · paid 2 days ago',String(bad));
 assert.equal(line({status:'overdue',overdueDays:null}),'Overdue');assert.equal(line({status:'long_overdue'}),'Long overdue');
 assert.equal(line({status:'long_overdue',overdueDays:45,sinceLastPaymentDays:52,neverPaid:false},true),'เกินกำหนดนาน · ช้า 45 วัน · ชำระ 52 วันก่อน');
 assert.equal(line({status:'overdue',overdueDays:1,sinceLastPaymentDays:12,neverPaid:false},true),'เกินกำหนด · ช้า 1 วัน · ชำระล่าสุด 12 วันก่อน');
 assert.equal(line({status:'overdue',overdueDays:2,sinceLastPaymentDays:1,neverPaid:false},true),'เกินกำหนด · ช้า 2 วัน · ชำระล่าสุดเมื่อวาน');
 assert.equal(line({status:'long_overdue',overdueDays:7,sinceLastPaymentDays:0,neverPaid:false},true),'เกินกำหนดนาน · ช้า 7 วัน · ชำระล่าสุดวันนี้');
 assert.equal(line({status:'long_overdue',overdueDays:7,sinceLastPaymentDays:14,neverPaid:true},true),'เกินกำหนดนาน · ช้า 7 วัน · ยังไม่เคยชำระ');
 // Each part is its own entry (the tile renders one no-wrap span per part); other statuses are the status word alone.
 assert.deepEqual(collectionStatusParts({status:'overdue',overdueDays:1,sinceLastPaymentDays:12,neverPaid:false},false),['Overdue','1 day late','paid 12 days ago']);
 assert.deepEqual(collectionStatusParts({status:'not_paid',overdueDays:3,sinceLastPaymentDays:2,neverPaid:false},false),['Not paid']);
 assert.equal(sincePaymentText({sinceLastPaymentDays:10,neverPaid:false},false,true),'paid 10d ago');
 // A malformed or older cached row with a missing or unknown status (the e2e catch-all fixture's Borrowers-shaped row) gets
 // an empty label and never throws, in the heading (collectionStatusText) and in the line; a non-object row too.
 for(const status of [undefined,null,'','unknown','toString','__proto__','constructor',3]){
  for(const thai of [false,true]){assert.equal(collectionStatusText(status,thai),'',String(status));assert.equal(collectionStatusLine({status,overdueDays:3,sinceLastPaymentDays:2,neverPaid:false},thai),'',String(status));}
  assert.deepEqual(collectionStatusParts({status},false),[''],String(status));
 }
 assert.equal(collectionStatusLine({id:'b',displayName:'Borrower row without status'},false),'');
 for(const row of [null,undefined,'row',7])assert.deepEqual(collectionStatusParts(row,false),[''],String(row));
 assert.equal(collectionStatusText('fully_paid',true),'ชำระครบ');
 // CollectionRecords renders the parts as .collection-tile-status-part spans; live-style.css keeps each on one line.
 const records=readFileSync(new URL('../../apps/pwa/src/CollectionRecords.tsx',import.meta.url),'utf8'),css=readFileSync(new URL('../../apps/pwa/src/live-style.css',import.meta.url),'utf8');
 assert.match(records,/<span className="collection-tile-status-part">\{part\}<\/span>/);assert.match(css,/\.collection-tile-status-part\{white-space:nowrap\}/);
});

// R104: each next projected charge of the first scope=all draft carries its loan's version (pwa_loan_version_v2), the
// expectedVersion that books it from Upcoming Charges; a missing or malformed version makes the draft unavailable.
test('R104 draft upcoming rows carry bookVersion, the loan version that books the next projected charge',async()=>{
 const draft=async version=>{let sql='';const client={query:async q=>{if(q.includes(' AS day'))return{rows:[{day:'2026-10-10',instant:'2026-10-10T00:00:00Z'}]};if(q.includes('AS description FROM public."Borrowers"'))return{rows:[{name:'Thai',description:'English',preferred_account:null}]};if(q.includes('AS blocked'))return{rows:[{blocked:false}]};if(q.includes('to_regprocedure'))return{rows:[{present:true}]};if(q.startsWith('SELECT EXISTS'))return{rows:[{invalid:false}]};if(q.includes('pwa_next_projected_charge_v1')){sql=q;return{rows:[{loanId:'L1',id:'cg8:2:L1:2026-10-14',chargeDate:'2026-10-14',principalRemaining:'0',interestRemaining:'70',principal:'1000',loanDate:'2026-10-07',rate:'1',bookVersion:version}]}}if(q.includes('Account Label'))return{rows:[{id:'A',label:'Alpha'}]};return{rows:[]}}};return {result:await readOwnerPaymentDraft(client,'borrower',{scope:'all'}),sql}};
 const version='0123456789abcdef'.repeat(4),{result,sql}=await draft(version);
 assert.match(sql,/public\.pwa_loan_version_v2\(p\.loan_id\) AS "bookVersion"/);
 assert.deepEqual(result.upcoming.map(row=>[row.id,row.loanId,row.chargeDate,row.principalRemaining,row.interestRemaining,row.bookVersion]),[['cg8:2:L1:2026-10-14','L1','2026-10-14','0','70',version]]);
 for(const bad of [null,'A'.repeat(64),'a'.repeat(63)])await assert.rejects(draft(bad),/Draft unavailable/);
});

// R104 V117: the first scope=all draft also returns `bookable` (pwa_next_bookable_charge_v1, no one-ahead gate) in the same
// row shape with bookVersion; `upcoming` (Pay ahead) stays the V112 read. Either malformed makes the draft unavailable.
test('R104 V117 draft bookable rows come from the bookable read, separate from upcoming, with a validated bookVersion',async()=>{
 const version='fedcba9876543210'.repeat(4),row=(date,v)=>({loanId:'L1',id:'cg8:2:L1:'+date,chargeDate:date,principalRemaining:'0',interestRemaining:'70',principal:'1000',loanDate:'2026-10-07',rate:'1',bookVersion:v});
 const draft=async({upcoming=[],bookable=[]}={},options={scope:'all'})=>{const sql=[];const client={query:async(q,p)=>{if(q.includes(' AS day'))return{rows:[{day:'2026-10-10',instant:'2026-10-10T00:00:00Z'}]};if(q.includes('AS description FROM public."Borrowers"'))return{rows:[{name:'Thai',description:'English',preferred_account:null}]};if(q.includes('AS blocked'))return{rows:[{blocked:false}]};if(q.includes('to_regprocedure')){sql.push(p[0]);return{rows:[{present:true}]}}if(q.startsWith('SELECT EXISTS'))return{rows:[{invalid:false}]};if(q.includes('public.pwa_next_bookable_charge_v1($1'))return{rows:bookable};if(q.includes('public.pwa_next_projected_charge_v1($1'))return{rows:upcoming};if(q.includes('Account Label'))return{rows:[{id:'A',label:'Alpha'}]};return{rows:[]}}};return {result:await readOwnerPaymentDraft(client,'borrower',options),sql}};
 // A loan with a booked 10-14 charge: Pay ahead offers nothing, Upcoming Charges may record 10-21 next.
 const {result,sql}=await draft({bookable:[row('2026-10-21',version)]});
 assert.deepEqual(sql,['public.pwa_next_projected_charge_v1(text,date)','public.pwa_next_bookable_charge_v1(text,date)']);
 assert.deepEqual(result.upcoming,[]);
 assert.deepEqual(result.bookable,[{id:'cg8:2:L1:2026-10-21',loanId:'L1',chargeDate:'2026-10-21',loanDisplayKey:'Thai - English-฿1,000-07/10-1%',amountRemaining:'70',principalRemaining:'0',interestRemaining:'70',lateChargeRemaining:'0',bookVersion:version}]);
 for(const bad of [row('2026-10-21',null),row('2026-10-21','A'.repeat(64)),row('2026-10-10',version),{...row('2026-10-21',version),interestRemaining:'70.5'}])await assert.rejects(draft({bookable:[bad]}),/Draft unavailable/);
 assert.equal((await draft({bookable:[row('2026-10-21',version)]},{scope:'due'})).result.bookable,undefined,'only the first scope=all page carries it');
});
