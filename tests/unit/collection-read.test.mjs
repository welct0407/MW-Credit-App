import test from 'node:test';import assert from 'node:assert/strict';
import {createReadHandler} from '../../services/api/read-handler.mjs';
import {createBorrowerReadStore} from '../../services/api/borrower-read-store.mjs';
import {encodeCollectionCursor,decodeCollectionCursor,projectCollection,collectionCte} from '../../services/api/collection-read-contract.mjs';
const config={ownerEmail:'owner@example.test',origins:['https://client.example.test']};
const board={kind:'collection',businessDate:'2026-10-07',rank:0,days:0,name:'Name',id:'a'};const child={kind:'collection-charges',businessDate:'2026-10-07',parentId:'p',chargeDate:'2026-10-07',id:'c'};
test('Collection canonical cursor rejects kind parent date rank extra-field and obsolete substitution',()=>{const b=encodeCollectionCursor(board),c=encodeCollectionCursor(child);assert.equal(decodeCollectionCursor(b,'collection').id,'a');assert.equal(decodeCollectionCursor(c,'collection-charges','p').id,'c');for(const [cursor,kind,parent] of [[b,'collection-charges','p'],[c,'collection'],[c,'collection-charges','other'],[b+'=','collection'],[Buffer.from(JSON.stringify({...board,v:2})).toString('base64url'),'collection'],[Buffer.from(JSON.stringify({...board,v:4,days:undefined,queryHash:JSON.parse(Buffer.from(b,'base64url').toString()).queryHash})).toString('base64url'),'collection'],[Buffer.from(JSON.stringify({...board,v:3,queryHash:JSON.parse(Buffer.from(b,'base64url').toString()).queryHash})).toString('base64url'),'collection'],[Buffer.from(JSON.stringify({...board,v:1,extra:true})).toString('base64url'),'collection']])assert.throws(()=>decodeCollectionCursor(cursor,kind,parent));for(const value of [{...board,businessDate:'0000-01-01'},{...child,chargeDate:'0000-01-01'},{...board,rank:5},{...board,days:undefined},{...board,days:3},{...board,rank:1,days:1},{...board,rank:4,days:8},{...board,rank:2,days:2147483648},{...board,rank:2,days:-1},{...board,rank:2,days:1.5},{...board,rank:3,days:0},{...board,rank:3,days:-8},{...board,rank:3,days:8.5},{...board,businessDate:'2026-02-30'},{...child,chargeDate:null}])assert.throws(()=>encodeCollectionCursor(value))});
async function request(handler,url,method='GET'){let status,body;await handler({method,url,headers:{authorization:'Bearer synthetic'}},{setHeader(){},set statusCode(v){status=v},end(v){body=v?JSON.parse(v):null}});return{status,body}}
test('Collection auth denial and invalid HTTP inputs never call business store',async()=>{let calls=0;const store={listCollection:async()=>{calls++;return{ok:true}},getCollectionCharges:async()=>{calls++;return{ok:true}}};for(const code of ['sign_in_required','session_invalid','access_denied']){const h=createReadHandler({config,store,verifyPrincipal:async()=>({ok:false,status:code==='access_denied'?403:401,code})});for(const url of ['/api/collection','/api/collection/p/charges'])assert.equal((await request(h,url)).body.code,code)}const h=createReadHandler({config,store,verifyPrincipal:async()=>({ok:true,email:config.ownerEmail})});for(const url of ['/api/collection?businessDate=2026-01-01','/api/collection?status=paid','/api/collection?limit=2&limit=3','/api/collection?limit=-1','/api/collection/%ZZ/charges','/api/collection/p/charges?cursor=a&cursor=b'])assert.equal((await request(h,url)).status,400);assert.equal((await request(h,'/api/collection','POST')).status,405);assert.equal(calls,0)});
test('Collection invalid bounded store requests reject without database connection and projections exclude extras',async()=>{let connects=0;const store=createBorrowerReadStore({config,pool:{connect:async()=>{connects++;throw Error()}}});for(const options of [{limit:0},{limit:101},{limit:1.5},{cursor:'%%%'}])assert.equal((await store.listCollection(config.ownerEmail,options)).status,400);assert.equal((await store.getCollectionCharges(config.ownerEmail,'other',{cursor:encodeCollectionCursor(child)})).status,400);assert.equal(connects,0);const value=projectCollection({id:'a',rank:3,overdue_days:12,borrower_name:'Name',borrower_description:'English',amount_due:'0',amount_collected:'-1.01',amount_remaining:null,prepaid_today:'100.25',prepaid_only:true,privateBank:'never'});assert.equal(value.amountCollected,'-1.01');assert.equal(value.prepaidToday,'100.25');assert.equal(value.prepaidOnly,true);assert.equal(JSON.stringify(value).includes('never'),false);assert.equal(Object.keys(value).length,9);assert.equal(value.status,'long_overdue');assert.equal(value.overdueDays,12);for(const bad of [{prepaid_only:null},{prepaid_only:'true'},{prepaid_today:'x'},{overdue_days:undefined},{overdue_days:0},{overdue_days:-3},{overdue_days:'8'},{overdue_days:1.5},{rank:5}])assert.throws(()=>projectCollection({id:'a',rank:3,overdue_days:null,borrower_name:'Name',amount_due:'0',amount_collected:'0',amount_remaining:'0',prepaid_today:'0',prepaid_only:false,...bad}),/Invalid collection/)});
test('R102/R137/R190 Collection status order puts long_overdue between overdue and fully_paid; cursor v7 carries rank 4 and the long overdue days key',async()=>{const {collectionStatuses,LONG_OVERDUE_SINCE_PAYMENT_DAYS,LONG_OVERDUE_CHARGE_DAYS,OVERDUE_NO_COUNT_SORT_DAYS,NON_CASH_PAYMENT_METHODS,collectionCte,collectionCteFor}=await import('../../services/api/collection-read-contract.mjs');assert.deepEqual(collectionStatuses,['not_paid','partially_paid','overdue','long_overdue','fully_paid']);assert.equal(LONG_OVERDUE_SINCE_PAYMENT_DAYS,8);assert.equal(LONG_OVERDUE_CHARGE_DAYS,7);assert.equal(OVERDUE_NO_COUNT_SORT_DAYS,2147483647);assert.deepEqual(NON_CASH_PAYMENT_METHODS,['Referral Rebate Offset','Net-off at Disbursement']);
 // R137/R190: rank 3 = an unpaid charge 7 or more days past its date and 8 or more days since the last payment, else since
 // the first charge; rank 2 = any other unpaid past-due charge. The no-grant fallback (paymentSource false) has the same arms.
 for(const cte of [collectionCte,collectionCteFor(true),collectionCteFor(true,false),collectionCteFor(false,false)]){
  assert.match(cte,/WHEN count\(\*\) FILTER \(WHERE charge_date <= \$1::date - 7 AND payment_status <> 'ชำระแล้ว'\) > 0\s+AND \$1::date - COALESCE\(last_paid, first_due\) >= 8 THEN 3\s+WHEN count\(\*\) FILTER \(WHERE charge_date < \$1::date AND payment_status <> 'ชำระแล้ว'\) > 0 THEN 2/);
  assert.match(cte,/\(\$1::date - min\(charge_date\) FILTER \(WHERE charge_date < \$1::date AND payment_status <> 'ชำระแล้ว'\)\)::integer AS overdue_days/);
 }
 assert.match(collectionCte,/p\."Payment Method" IS DISTINCT FROM 'Referral Rebate Offset' AND p\."Payment Method" IS DISTINCT FROM 'Net-off at Disbursement'/);
 assert.match(collectionCte,/JOIN public\."Payments" p ON p\."Row ID" = r\."Ref Payment"/);assert.match(collectionCte,/r\."Payment Date" <= \$1::date/);
 assert.match(collectionCte,/NOT starts_with\(fc\."Row ID", 'df10:'\)/);assert.doesNotMatch(collectionCte,/charge_date < \$1::date - 7\b/);
 assert.match(collectionCte,/AS overdue_days/);const cursor=encodeCollectionCursor({...board,rank:4});assert.equal(JSON.parse(Buffer.from(cursor,'base64url').toString()).v,7);assert.equal(decodeCollectionCursor(cursor,'collection').rank,4);const long=encodeCollectionCursor({...board,rank:3,days:19});assert.deepEqual([decodeCollectionCursor(long,'collection').rank,decodeCollectionCursor(long,'collection').days],[3,19]);assert.match(collectionCte,/CASE WHEN rank = 3 THEN since_days WHEN rank = 2 THEN CASE WHEN since_days >= 0 THEN since_days ELSE 2147483647 END ELSE 0 END AS sort_days/);const none=projectCollection({id:'b',rank:4,overdue_days:null,borrower_name:'N',amount_due:'0',amount_collected:'0',amount_remaining:'0',prepaid_today:'0',prepaid_only:false});assert.equal(none.status,'fully_paid');assert.equal(none.overdueDays,null)});
test('R137/R190 projection: a long overdue row carries sinceLastPaymentDays (8 or more) with neverPaid and is 7 or more days late; absent for an older source',()=>{
 const base={id:'a',borrower_name:'N',amount_due:'0',amount_collected:'0',amount_remaining:'0',prepaid_today:'0',prepaid_only:false};
 const long=projectCollection({...base,rank:3,overdue_days:20,since_last_payment_days:10,never_paid:false});
 assert.deepEqual([long.status,long.overdueDays,long.sinceLastPaymentDays,long.neverPaid],['long_overdue',20,10,false]);
 assert.deepEqual([projectCollection({...base,rank:3,overdue_days:9,since_last_payment_days:9,never_paid:true}).neverPaid],[true]);
 // R190: the smallest long overdue row is 7 days late and 8 days since a payment.
 const edge=projectCollection({...base,rank:3,overdue_days:7,since_last_payment_days:8,never_paid:false});
 assert.deepEqual([edge.status,edge.overdueDays,edge.sinceLastPaymentDays,edge.neverPaid],['long_overdue',7,8,false]);
 assert.equal('sinceLastPaymentDays' in projectCollection({...base,rank:3,overdue_days:7}),false);
 const overdue=projectCollection({...base,rank:2,overdue_days:20,since_last_payment_days:null,never_paid:null});assert.deepEqual([overdue.sinceLastPaymentDays,overdue.neverPaid],[null,null]);
 assert.equal('sinceLastPaymentDays' in projectCollection({...base,rank:2,overdue_days:3}),false);
 for(const bad of [{rank:3,overdue_days:20,since_last_payment_days:7,never_paid:false},{rank:3,overdue_days:20,since_last_payment_days:null,never_paid:null},{rank:3,overdue_days:20,since_last_payment_days:10,never_paid:null},{rank:3,overdue_days:20,since_last_payment_days:8.5,never_paid:true},{rank:2,overdue_days:3,since_last_payment_days:null,never_paid:false},
  // R190: a long overdue row is 7 or more days late (6, or no overdue charge, is refused, with or without the payment pair).
  {rank:3,overdue_days:6,since_last_payment_days:12,never_paid:false},{rank:3,overdue_days:null,since_last_payment_days:12,never_paid:false},{rank:3,overdue_days:6},{rank:3,overdue_days:null}])
  assert.throws(()=>projectCollection({...base,...bad}),/Invalid collection/,JSON.stringify(bad));
});
test('R182/R190 projection: an overdue row carries sinceLastPaymentDays from 0 with neverPaid, or null for both; other ranks stay null',()=>{
 const base={id:'a',borrower_name:'N',amount_due:'0',amount_collected:'0',amount_remaining:'0',prepaid_today:'0',prepaid_only:false};
 // R190: 8 or more is an overdue row too when its oldest charge is less than 7 days late (a weekly loan: 1 day late, paid 12 days ago).
 for(const [since,never] of [[0,false],[7,false],[7,true],[1,true],[8,false],[12,false],[12,true],[400,false],[null,null]]){
  const row=projectCollection({...base,rank:2,overdue_days:9,since_last_payment_days:since,never_paid:never});
  assert.deepEqual([row.status,row.sinceLastPaymentDays,row.neverPaid],['overdue',since,never]);
 }
 for(const bad of [{rank:2,overdue_days:null,since_last_payment_days:12,never_paid:false},{rank:2,overdue_days:null,since_last_payment_days:null,never_paid:null},{rank:2,since_last_payment_days:-1,never_paid:false},{rank:2,since_last_payment_days:1.5,never_paid:false},
  {rank:2,since_last_payment_days:'3',never_paid:false},{rank:2,since_last_payment_days:3,never_paid:null},{rank:2,since_last_payment_days:3,never_paid:'no'},{rank:2,since_last_payment_days:3},
  {rank:2,since_last_payment_days:null,never_paid:true},{rank:0,since_last_payment_days:0,never_paid:false},{rank:1,since_last_payment_days:3,never_paid:false},
  {rank:4,since_last_payment_days:0,never_paid:false},{rank:0,since_last_payment_days:null,never_paid:true}])
  assert.throws(()=>projectCollection({...base,overdue_days:bad.rank===2?9:null,...bad}),/Invalid collection/,JSON.stringify(bad));
 // R190: the SQL emits the pair on ranks 2 and 3 whenever the count is 0 or more, so a df10:-only borrower (no first charge)
 // or a first charge after the business date (negative) stays null and cannot fail the board; such an overdue row sorts last.
 assert.match(collectionCte,/CASE WHEN rank IN \(2, 3\) AND since_days >= 0 THEN since_days END AS since_last_payment_days/);
 assert.match(collectionCte,/CASE WHEN rank IN \(2, 3\) AND since_days >= 0 THEN never_paid END AS never_paid/);
 assert.match(collectionCte,/CASE WHEN rank = 3 THEN since_days WHEN rank = 2 THEN CASE WHEN since_days >= 0 THEN since_days ELSE 2147483647 END ELSE 0 END AS sort_days/);
});
test('R110 Collection status counts only charges dated by the business date (a future charge part-paid today is not partly paid)',async()=>{
 const {collectionCte}=await import('../../services/api/collection-read-contract.mjs');
 const rank=collectionCte.slice(collectionCte.indexOf('CASE WHEN count(*)'),collectionCte.indexOf('AS rank'));
 assert.match(rank,/charge_date <= \$1::date AND payment_status IN \('รอชำระ', 'ชำระบางส่วน'\)\) = 0 THEN 4/);
 assert.match(rank,/charge_date <= \$1::date AND payment_status = 'ชำระบางส่วน'\) > 0/);
 const status=[...rank.matchAll(/FILTER \(WHERE ([^)]*)\)/g)].map(m=>m[1]).filter(where=>/payment_status (?:IN|=|<>)/.test(where));
 assert.ok(status.length===6&&status.every(where=>/charge_date (?:<|<=) \$1::date/.test(where)),'every status test is limited to charges due by today');
});
test('R114 COL-2: a borrower paid in advance by a rebate offset gets prepaidSource, only when the reader may read the payment method',async()=>{
 const {readCollection,prepaidSourceSql,prepaidSourceAllowedSql}=await import('../../services/api/collection-read-contract.mjs');
 const row=(id,prepaid)=>({id,rank:4,overdue_days:null,borrower_name:id,amount_due:'0',amount_collected:'0',amount_remaining:'0',prepaid_today:prepaid?'100':'0',prepaid_only:prepaid,prepaid_payment_date:prepaid?'2026-11-01':null});
 const run=async allowed=>{const calls=[];const client={query:async(sql,args)=>{calls.push(sql);
   if(sql.includes('CURRENT_TIMESTAMP AS "asOf"'))return {rows:[{asOf:'2026-11-02T01:00:00Z',businessDate:'2026-11-02'}]};
   if(sql.includes('AS invalid'))return {rows:[{invalid:false}]};
   if(sql===prepaidSourceAllowedSql)return {rows:[{allowed}]};
   if(sql===prepaidSourceSql){assert.deepEqual(args,['2026-11-02',['a','b']]);return {rows:[{id:'b'}]};}
   return {rows:[row('a',true),row('b',true),row('c',false)]};}};
  return {value:await readCollection(client,{limit:10,after:null}),calls};};
 const granted=await run(true);
 assert.deepEqual(granted.value.items.map(item=>item.prepaidSource??null),[null,'rebate_offset',null]);
 assert.equal(granted.value.items[1].prepaidPaymentDate,'2026-11-01','the date stays');
 const without=await run(false);
 assert.deepEqual(without.value.items.map(item=>item.prepaidSource??null),[null,null,null],'no grant: the caption falls back to the date');
 assert.equal(without.calls.includes(prepaidSourceSql),false);
 assert.match(prepaidSourceSql,/p\."Payment Method"/);assert.match(prepaidSourceSql,/r\."Ref Payment"/);
});
// R146: the group chat summary on the collection read. Invented text only.
// R149: the reading user's own seen value (V147) on each list item. Invented ids only.
test('R149 list items carry chatSeenAt for the reader\'s Partner only; the field is omitted without a Partner id, the table or the grant',async()=>{
 const {readCollection,groupChatAllowedSql,groupChatListSql,groupChatSeenAllowedSql,groupChatSeenListSql,GROUP_CHAT_SEEN_COLUMNS}=await import('../../services/api/collection-read-contract.mjs');
 const row=id=>({id,rank:0,overdue_days:null,borrower_name:id,amount_due:'100',amount_collected:'0',amount_remaining:'100',prepaid_today:'0',prepaid_only:false,prepaid_payment_date:null});
 const run=async({summaries=true,seen=true,options={}}={})=>{const calls=[],args=[];const client={query:async(sql,params)=>{calls.push(sql);
   if(sql.includes('CURRENT_TIMESTAMP AS "asOf"'))return {rows:[{asOf:'2026-11-12T08:00:00Z',businessDate:'2026-11-12'}]};
   if(sql.includes('AS invalid'))return {rows:[{invalid:false}]};
   if(sql===groupChatAllowedSql)return {rows:[{allowed:summaries}]};
   if(sql===groupChatListSql)return {rows:[{id:'a',last_message_at:new Date('2026-11-12T07:05:00Z')},{id:'b',last_message_at:new Date('2026-11-12T06:00:00Z')}]};
   if(sql===groupChatSeenAllowedSql){if(seen==='missing')return {rows:[]};return {rows:[{allowed:seen}]};}
   if(sql===groupChatSeenListSql){args.push(params);return {rows:[{id:'a',seen_last_message_at:new Date('2026-11-12T07:05:00Z')}]};}
   if(sql.includes('pwa_group_chat_seen'))throw Object.assign(Error('permission denied for table pwa_group_chat_seen'),{code:'42501'});
   if(sql.includes('AS allowed'))return {rows:[{allowed:false}]};
   if(sql.endsWith('SELECT * FROM summaries'))return {rows:[row('a')]};
   if(sql.includes('SELECT id, loan_id, payment_status'))return {rows:[]};
   return {rows:[row('a'),row('b')]};}};
  return {value:await readCollection(client,{limit:10,after:null,partnerId:'P-SYNTHETIC',...options}),calls,args};};
 const list=await run();
 assert.deepEqual(list.value.items.map(item=>[item.id,item.chatSummaryAt,item.chatSeenAt]),[['a','2026-11-12T07:05:00.000Z','2026-11-12T07:05:00.000Z'],['b','2026-11-12T06:00:00.000Z',null]]);
 assert.deepEqual(list.args,[[['a','b'],'P-SYNTHETIC']],'only the reading user\'s rows, for the listed borrowers');
 // Omitted, never a failure: no Partner id (a caller that does not know the reader), table missing, grant missing.
 for(const [name,input] of [['no partner',{options:{partnerId:undefined}}],['empty partner',{options:{partnerId:''}}],['no grant',{seen:false}],['no table',{seen:null}],['no row',{seen:'missing'}]]){
  const without=await run(input);
  assert.deepEqual(without.value.items.map(item=>['chatSeenAt' in item,item.chatSummaryAt]),[[false,'2026-11-12T07:05:00.000Z'],[false,'2026-11-12T06:00:00.000Z']],name);
  assert.equal(without.calls.includes(groupChatSeenListSql),false,name);
 }
 // No readable summaries: nothing to mark, and the seen table is not consulted.
 const none=await run({summaries:false});assert.deepEqual(none.value.items.map(item=>['chatSeenAt' in item,item.chatSummaryAt]),[[false,null],[false,null]]);assert.equal(none.calls.includes(groupChatSeenAllowedSql),false);
 // The detail envelope is unchanged (the card needs no seen value).
 const detail=await run({options:{borrowerId:'a'}});assert.equal('chatSeenAt' in detail.value.borrower,false);assert.equal(detail.calls.includes(groupChatSeenListSql),false);
 // Guard and query shape: existence plus SELECT on each column read; the Partner is a bound parameter; no clock.
 assert.match(groupChatSeenAllowedSql,/to_regclass\('public\.pwa_group_chat_seen'\)/);assert.match(groupChatSeenAllowedSql,/has_column_privilege\(t\.oid, c\.name, 'SELECT'\)/);
 assert.deepEqual(GROUP_CHAT_SEEN_COLUMNS,['borrower_id','partner_id','seen_last_message_at']);
 for(const column of GROUP_CHAT_SEEN_COLUMNS){assert.ok(groupChatSeenAllowedSql.includes(`'${column}'`),column);assert.ok(groupChatSeenListSql.includes('t.'+column),column);}
 assert.match(groupChatSeenListSql,/t\.partner_id = \$2/);assert.doesNotMatch(groupChatSeenListSql,/now\(\)|CURRENT_|interval|clock_timestamp/i);
});
test('R149 the read store passes the mapped Partner id of the signed-in email to the collection list',async()=>{
 const {createBorrowerReadStore}=await import('../../services/api/borrower-read-store.mjs');
 const {groupChatAllowedSql,groupChatListSql,groupChatSeenAllowedSql,groupChatSeenListSql}=await import('../../services/api/collection-read-contract.mjs');
 const row=id=>({id,rank:0,overdue_days:null,borrower_name:id,amount_due:'100',amount_collected:'0',amount_remaining:'100',prepaid_today:'0',prepaid_only:false,prepaid_payment_date:null});
 const seenArgs=[];const client={release(){},query:async(sql,params)=>{
  if(sql.includes('current_database()'))return {rows:[{database:'synthetic_db',principal:'synthetic_reader'}]};
  if(sql.includes('"Login Email"'))return {rows:[{id:'P-MAPPED'}]};
  if(sql.includes('CURRENT_TIMESTAMP AS "asOf"'))return {rows:[{asOf:'2026-11-12T08:00:00Z',businessDate:'2026-11-12'}]};
  if(sql.includes('AS invalid'))return {rows:[{invalid:false}]};
  if(sql===groupChatAllowedSql||sql===groupChatSeenAllowedSql)return {rows:[{allowed:true}]};
  if(sql===groupChatListSql)return {rows:[{id:'a',last_message_at:new Date('2026-11-12T07:05:00Z')}]};
  if(sql===groupChatSeenListSql){seenArgs.push(params);return {rows:[{id:'a',seen_last_message_at:new Date('2026-11-12T07:00:00Z')}]};}
  if(sql.includes('AS allowed'))return {rows:[{allowed:false}]};
  if(/^(BEGIN|COMMIT|ROLLBACK|SET)/.test(sql))return {rows:[]};
  return {rows:[row('a')]};}};
 const store=createBorrowerReadStore({pool:{connect:async()=>client},config:{database:'synthetic_db',dbUser:'synthetic_reader',ownerEmail:'synthetic@example.invalid'}});
 const list=await store.listCollection('synthetic@example.invalid',{});
 assert.equal(list.ok,true,JSON.stringify(list));assert.deepEqual(seenArgs,[[['a'],'P-MAPPED']]);assert.equal(list.items[0].chatSeenAt,'2026-11-12T07:00:00.000Z');
});
test('R146 list items carry chatSummaryAt and the detail envelope groupChat; a reader without the grant gets null and no failure',async()=>{
 const {readCollection,groupChatAllowedSql,groupChatListSql,groupChatDetailSql,GROUP_CHAT_COLUMNS,projectGroupChat}=await import('../../services/api/collection-read-contract.mjs');
 const row=id=>({id,rank:0,overdue_days:null,borrower_name:id,amount_due:'100',amount_collected:'0',amount_remaining:'100',prepaid_today:'0',prepaid_only:false,prepaid_payment_date:null});
 const stored={borrower_id:'a',shared_group:false,headline_th:'ผู้กู้ขอเลื่อนจ่ายเป็นวันศุกร์',headline_en:'Borrower asks to pay on Friday.',
  points:[{speaker:{role:'borrower',borrowerId:'a'},th:'เงินเดือนออกช้า',en:'Salary is late.'},{speaker:{role:'partner'},th:'ตกลง',en:'Agreed.'}],
  last_speaker_role:'referrer',last_speaker_borrower_id:'x',message_count:12,last_message_at:new Date('2026-11-12T07:05:00Z'),generated_at:'2026-11-12T07:32:00.000Z'};
 const run=async(allowed,options={limit:10,after:null})=>{const calls=[];const client={query:async(sql,args)=>{calls.push(sql);
   if(sql.includes('CURRENT_TIMESTAMP AS "asOf"'))return {rows:[{asOf:'2026-11-12T08:00:00Z',businessDate:'2026-11-12'}]};
   if(sql.includes('AS invalid'))return {rows:[{invalid:false}]};
   if(sql===groupChatAllowedSql){if(allowed==='missing')return {rows:[]};return {rows:[{allowed}]};}
   if(sql===groupChatListSql){assert.deepEqual(args,[['a','b']]);return {rows:[{id:'a',last_message_at:new Date('2026-11-12T07:05:00Z')}]};}
   if(sql===groupChatDetailSql){assert.deepEqual(args,['a']);return {rows:options.none?[]:[stored]};}
   if(sql.includes('pwa_group_chat_summaries'))throw Object.assign(Error('permission denied for table pwa_group_chat_summaries'),{code:'42501'});
   if(sql.includes('AS allowed'))return {rows:[{allowed:false}]};
   if(sql.endsWith('SELECT * FROM summaries'))return {rows:[row('a')]};
   if(sql.includes('SELECT id, loan_id, payment_status'))return {rows:[]};
   return {rows:[row('a'),row('b')]};}};
  return {value:await readCollection(client,options),calls};};
 // List: the summary's last substantive message time, null where there is none.
 const list=await run(true);
 assert.deepEqual(list.value.items.map(item=>[item.id,item.chatSummaryAt]),[['a','2026-11-12T07:05:00.000Z'],['b',null]]);
 assert.equal('groupChat' in list.value,false);
 // Detail: headline in both languages, points, last speaker, times, count and the shared flag.
 const detail=await run(true,{limit:10,after:null,borrowerId:'a'});
 assert.deepEqual(detail.value.groupChat,{headline:{th:stored.headline_th,en:stored.headline_en},points:stored.points,lastSpeaker:{role:'referrer',borrowerId:'x'},
  lastMessageAt:'2026-11-12T07:05:00.000Z',generatedAt:'2026-11-12T07:32:00.000Z',messageCount:12,shared:false});
 assert.deepEqual(Object.keys(detail.value),['businessDate','asOf','timezone','borrower','groupChat','items','nextCursor']);
 assert.equal((await run(true,{limit:10,after:null,borrowerId:'a',none:true})).value.groupChat,null,'no summary: null');
 // No grant (false), no table or an older database (no row): nulls, the table is never queried, nothing fails.
 for(const allowed of [false,'missing',null]){
  const without=await run(allowed);assert.deepEqual(without.value.items.map(item=>item.chatSummaryAt),[null,null]);assert.equal(without.calls.includes(groupChatListSql),false);
  const one=await run(allowed,{limit:10,after:null,borrowerId:'a'});assert.equal(one.value.groupChat,null);assert.equal(one.calls.includes(groupChatDetailSql),false);assert.equal(one.value.borrower.id,'a');
 }
 // The guard: the table must exist and every selected column must be readable; no age filter on the server.
 assert.match(groupChatAllowedSql,/to_regclass\('public\.pwa_group_chat_summaries'\)/);assert.match(groupChatAllowedSql,/has_column_privilege\(t\.oid, c\.name, 'SELECT'\)/);
 for(const column of GROUP_CHAT_COLUMNS){assert.ok(groupChatAllowedSql.includes(`'${column}'`),column);assert.ok(groupChatDetailSql.includes('g.'+column),column);}
 for(const sql of [groupChatListSql,groupChatDetailSql])assert.doesNotMatch(sql,/now\(\)|CURRENT_|interval|clock_timestamp/i);
 const contract=JSON.parse((await import('node:fs')).readFileSync(new URL('../../scripts/production/reader-capability-contract.json',import.meta.url),'utf8')).columnSelect.pwa_group_chat_summaries;
 assert.deepEqual([...contract].sort(),[...GROUP_CHAT_COLUMNS].sort(),'the reader contract grants exactly the columns the read selects');
 // A row that is not the V146 shape is dropped (display only), never an error.
 assert.equal(projectGroupChat(undefined),null);
 for(const bad of [{points:'x'},{last_speaker_role:'owner'},{last_speaker_role:'borrower',last_speaker_borrower_id:null},{points:[{speaker:{role:'partner'},th:1,en:'x'}]},{points:Array(5).fill(stored.points[1])},
   {last_message_at:'not a time'},{message_count:'12'},{shared_group:null},{headline_th:null}])assert.equal(projectGroupChat({...stored,...bad}),null,JSON.stringify(bad));
 assert.deepEqual(projectGroupChat({...stored,points:[],last_speaker_role:'business',last_speaker_borrower_id:null,shared_group:true}).lastSpeaker,{role:'business'});
});
// R158 (owner, 14 November 2026: open the group from the Collection page header, even with no conversation): every
// collection item, on the board and as the detail's borrower, carries chatUrl and chatInviteUrl, each only when its column
// exists and is granted (pg_attribute guards, never has_column_privilege by name) and its value matches its rule; the group
// chat summary no longer carries links. Invented links only.
test('R158 collection items carry chatUrl and chatInviteUrl with or without a summary; the summary carries no link',async()=>{
 const {readCollection,groupChatAllowedSql,groupChatDetailSql,groupChatListSql,igGroupUrlAllowedSql,igGroupUrlSql,igGroupInviteAllowedSql,igGroupInviteSql,markGroupLinks,validIgGroupUrl,validIgGroupInviteLink}=await import('../../services/api/collection-read-contract.mjs');
 const row=id=>({id,rank:0,overdue_days:null,borrower_name:id,amount_due:'100',amount_collected:'0',amount_remaining:'100',prepaid_today:'0',prepaid_only:false,prepaid_payment_date:null});
 const stored={borrower_id:'a',shared_group:false,headline_th:'สรุป',headline_en:'Summary.',points:[],last_speaker_role:'partner',last_speaker_borrower_id:null,message_count:3,last_message_at:'2026-11-12T07:05:00.000Z',generated_at:'2026-11-12T07:32:00.000Z'};
 const web='https://www.instagram.com/direct/t/100000000000001/',invite='https://ig.me/j/AbCdEfGh12345678/';
 const run=async({options={limit:10,after:null},urls={a:web,b:'http://www.instagram.com/direct/t/1/'},invites={a:invite,b:'https://ig.me/j/ZyXwVuTs98765432',c:'https://ig.me/m/invented_user/'},urlAllowed=true,inviteAllowed=true,summary=false}={})=>{const calls=[];const client={query:async(sql,args)=>{calls.push([sql,args]);
   if(sql.includes('CURRENT_TIMESTAMP AS "asOf"'))return {rows:[{asOf:'2026-11-12T08:00:00Z',businessDate:'2026-11-12'}]};
   if(sql.includes('AS invalid'))return {rows:[{invalid:false}]};
   if(sql===groupChatAllowedSql)return {rows:[{allowed:true}]};
   if(sql===groupChatListSql)return {rows:summary?[{id:'a',last_message_at:new Date('2026-11-12T07:05:00Z')}]:[]};
   if(sql===groupChatDetailSql)return {rows:summary?[stored]:[]};
   if(sql===igGroupUrlAllowedSql)return urlAllowed==='missing'?{rows:[]}:{rows:[{allowed:urlAllowed}]};
   if(sql===igGroupInviteAllowedSql)return inviteAllowed==='missing'?{rows:[]}:{rows:[{allowed:inviteAllowed}]};
   if(sql===igGroupUrlSql)return {rows:args[0].filter(id=>urls[id]).map(id=>({id,url:urls[id]}))};
   if(sql===igGroupInviteSql)return {rows:args[0].filter(id=>invites[id]).map(id=>({id,url:invites[id]}))};
   if(sql.includes('AS allowed'))return {rows:[{allowed:false}]};
   if(sql.endsWith('SELECT * FROM summaries'))return {rows:[row('a')]};
   if(sql.includes('SELECT id, loan_id, payment_status'))return {rows:[]};
   return {rows:[row('a'),row('b'),row('c')]};}};
  return {value:await readCollection(client,options),calls};};
 // The board, no summary at all: each item with what it validly has (b's http link and c's ig.me/m link are left out).
 const board=(await run()).value.items;
 assert.deepEqual(board.map(item=>[item.id,item.chatUrl,item.chatInviteUrl]),[['a',web,invite],['b',undefined,'https://ig.me/j/ZyXwVuTs98765432'],['c',undefined,undefined]]);
 assert.equal(Object.hasOwn(board[1],'chatUrl'),false);assert.equal(Object.hasOwn(board[2],'chatInviteUrl'),false);
 assert.deepEqual(board.map(item=>item.chatSummaryAt),[null,null,null],'no summary, the links still ride');
 // One read per guard and column for the page, never per item.
 const calls=(await run()).calls;assert.equal(calls.filter(([sql])=>sql===igGroupUrlSql).length,1);assert.deepEqual(calls.find(([sql])=>sql===igGroupInviteSql)[1],[['a','b','c']]);
 // The detail: the borrower carries the links with no summary (groupChat null) and with one; groupChat never has links.
 for(const summary of [false,true]){
  const detail=(await run({options:{limit:10,after:null,borrowerId:'a'},summary})).value;
  assert.equal(detail.borrower.chatUrl,web);assert.equal(detail.borrower.chatInviteUrl,invite);
  if(summary){assert.equal(detail.groupChat.headline.en,'Summary.');for(const key of ['url','inviteUrl'])assert.equal(Object.hasOwn(detail.groupChat,key),false,key)}else assert.equal(detail.groupChat,null);
 }
 // A column missing (an older database) or not granted: its key is left out, never a failure; the other link still rides.
 for(const [options,present] of [[{urlAllowed:false},'chatInviteUrl'],[{urlAllowed:'missing'},'chatInviteUrl'],[{inviteAllowed:false},'chatUrl'],[{inviteAllowed:'missing'},'chatUrl']]){
  const [item]=(await run(options)).value.items,absent=present==='chatUrl'?'chatInviteUrl':'chatUrl';
  assert.equal(Object.hasOwn(item,absent),false,JSON.stringify(options));assert.ok(item[present],JSON.stringify(options));
 }
 const denied=await run({urlAllowed:false,inviteAllowed:false});assert.equal(denied.calls.some(([sql])=>sql===igGroupUrlSql||sql===igGroupInviteSql),false,'not granted: the columns are never selected');
 assert.deepEqual(await markGroupLinks({query:async()=>{throw Error('no query for no items')}},[]),[]);
 // The guards and reads: pg_attribute first, the alias the reader contract grants.
 for(const sql of [igGroupUrlAllowedSql,igGroupInviteAllowedSql]){assert.match(sql,/FROM pg_attribute a/);assert.match(sql,/has_column_privilege\(a\.attrelid, a\.attnum, 'SELECT'\)/);assert.match(sql,/to_regclass\('public\."Borrowers"'\)/)}
 assert.match(igGroupUrlSql,/b\."IG Group URL"/);assert.match(igGroupInviteSql,/b\."IG Group Invite Link"/);
 const contract=JSON.parse((await import('node:fs')).readFileSync(new URL('../../scripts/production/reader-capability-contract.json',import.meta.url),'utf8')).columnSelect.Borrowers;
 for(const column of ['IG Group URL','IG Group Invite Link'])assert.ok(contract.includes(column),column);
 assert.equal(validIgGroupUrl(undefined),false);assert.equal(validIgGroupInviteLink(web),false);
});

// R161: collection items and borrower list rows carry chatDmUrl only when both columns ("AI Collection Enabled",
// "Instagram Username") exist and are granted, the flag is true (in SQL) and the username gives a handle. Invented handles.
test('R161 chatDmUrl rides the read service\'s collection items and borrower list rows under the column guards, the flag and the handle rule; never the offline walk',async()=>{
 const {readCollection,markGroupLinks,igGroupUrlAllowedSql,igGroupInviteAllowedSql,aiCollectionAllowedSql,igUsernameAllowedSql,igGroupUrlSql,igDmSql}=await import('../../services/api/collection-read-contract.mjs');
 assert.match(igDmSql,/b\."AI Collection Enabled" IS TRUE/);assert.match(igDmSql,/b\."Instagram Username" AS username/);
 for(const sql of [aiCollectionAllowedSql,igUsernameAllowedSql]){assert.match(sql,/FROM pg_attribute a/);assert.match(sql,/to_regclass\('public\."Borrowers"'\)/)}
 assert.match(aiCollectionAllowedSql,/a\.attname = 'AI Collection Enabled'/);assert.match(igUsernameAllowedSql,/a\.attname = 'Instagram Username'/);
 const web='https://www.instagram.com/direct/t/100000000000001/';
 // a: enabled, valid; b: enabled, @handle and a group link; c: not enabled; d: enabled, invalid handle; e: enabled, profile link.
 const borrowers={a:{flag:true,username:'invented.a'},b:{flag:true,username:'@invented_b',url:web},c:{flag:false,username:'invented_c'},d:{flag:true,username:'a b'},e:{flag:null,username:'invented_e'},f:{flag:true,username:'https://www.instagram.com/invented.f/?igsh=x'}};
 const client=({flagAllowed=true,userAllowed=true}={})=>{const calls=[];return {calls,query:async(sql,args)=>{calls.push(sql);
  if(sql===igGroupUrlAllowedSql)return {rows:[{allowed:true}]};
  if(sql===igGroupInviteAllowedSql)return {rows:[{allowed:false}]};
  if(sql===aiCollectionAllowedSql)return flagAllowed==='missing'?{rows:[]}:{rows:[{allowed:flagAllowed}]};
  if(sql===igUsernameAllowedSql)return userAllowed==='missing'?{rows:[]}:{rows:[{allowed:userAllowed}]};
  if(sql===igGroupUrlSql)return {rows:args[0].filter(id=>borrowers[id]?.url).map(id=>({id,url:borrowers[id].url}))};
  if(sql===igDmSql)return {rows:args[0].filter(id=>borrowers[id]?.flag===true).map(id=>({id,username:borrowers[id].username}))};
  // R226: the avatar column guard (markAvatarVersions); this reader has no account columns.
  if(sql.includes("to_regclass('public.borrower_ig_accounts')"))return {rows:[{allowed:false}]};
  throw Error('unexpected '+sql.slice(0,60));}}};
 const items=Object.keys(borrowers).map(id=>({id}));
 const marked=await markGroupLinks(client(),items,{dm:true});
 // Without dm (the offline walk, which stays v12) the username is never read and no item carries chatDmUrl.
 {const c=client(),plain=await markGroupLinks(c,items);assert.equal(plain.some(item=>Object.hasOwn(item,'chatDmUrl')),false);assert.equal(c.calls.includes(igDmSql)||c.calls.includes(aiCollectionAllowedSql),false);assert.equal(plain[1].chatUrl,web)}
 assert.deepEqual(marked.map(item=>[item.id,item.chatDmUrl,item.chatUrl]),[['a','https://ig.me/m/invented.a',undefined],['b','https://ig.me/m/invented_b',web],['c',undefined,undefined],['d',undefined,undefined],['e',undefined,undefined],['f','https://ig.me/m/invented.f',undefined]]);
 for(const item of marked)for(const key of ['username','instagramUsername','aiCollectionEnabled','flag'])assert.equal(Object.hasOwn(item,key),false,key);
 // Either column missing or not granted: no chatDmUrl, the username is never selected, the group link still rides.
 for(const options of [{flagAllowed:false},{flagAllowed:'missing'},{userAllowed:false},{userAllowed:'missing'}]){
  const c=client(options),value=await markGroupLinks(c,items,{dm:true});
  assert.equal(value.some(item=>Object.hasOwn(item,'chatDmUrl')),false,JSON.stringify(options));assert.equal(c.calls.includes(igDmSql),false);assert.equal(value[1].chatUrl,web);
 }
 // The collection board: the same field on its items (one read per page).
 const row=id=>({id,rank:0,overdue_days:null,borrower_name:id,amount_due:'100',amount_collected:'0',amount_remaining:'100',prepaid_today:'0',prepaid_only:false,prepaid_payment_date:null});
 const base=client();const collection={query:async(sql,args)=>{
  if(sql.includes('CURRENT_TIMESTAMP AS "asOf"'))return {rows:[{asOf:'2026-11-12T08:00:00Z',businessDate:'2026-11-12'}]};
  if(sql.includes('AS invalid'))return {rows:[{invalid:false}]};
  if([igGroupUrlAllowedSql,igGroupInviteAllowedSql,aiCollectionAllowedSql,igUsernameAllowedSql,igGroupUrlSql,igDmSql].includes(sql))return base.query(sql,args);
  if(sql.includes('AS allowed'))return {rows:[{allowed:false}]};
  return {rows:['a','c'].map(row)};}};
 const board=(await readCollection(collection,{limit:10,after:null,dm:true})).items;
 assert.deepEqual(board.map(item=>[item.id,item.chatDmUrl]),[['a','https://ig.me/m/invented.a'],['c',undefined]]);assert.equal(base.calls.filter(sql=>sql===igDmSql).length,1);
 // The read service's borrower list and item carry the same fields.
 const store=createBorrowerReadStore({pool:{connect:async()=>({release(){},query:async(sql,args)=>{
  if(sql.includes('current_database()'))return {rows:[{database:'synthetic_db',principal:'synthetic_reader'}]};
  if(sql.includes('"Login Email"'))return {rows:[{id:'P-MAPPED'}]};
  if([igGroupUrlAllowedSql,igGroupInviteAllowedSql,aiCollectionAllowedSql,igUsernameAllowedSql,igGroupUrlSql,igDmSql].includes(sql))return base.query(sql,args);
  if(sql.includes('FROM public."Borrowers" WHERE "Hidden Flag" IS NOT TRUE'))return {rows:(sql.includes('"Row ID" = $1')?[args[0]]:['a','b','c']).map(id=>({id,name:'Synthetic '+id,description:null,totalProfitEarned:null,createdDate:'2026-11-01',hasActiveLoan:true,outstandingPrincipal:'0',note:null}))};
  return {rows:[]};}})},config:{database:'synthetic_db',dbUser:'synthetic_reader',ownerEmail:'synthetic@example.invalid'}});
 const list=await store.listBorrowers('synthetic@example.invalid',{});assert.equal(list.ok,true,JSON.stringify(list));
 assert.deepEqual(list.items.map(item=>[item.id,item.chatDmUrl,item.chatUrl]),[['a','https://ig.me/m/invented.a',undefined],['b','https://ig.me/m/invented_b',web],['c',undefined,undefined]]);
 const item=await store.getBorrower('synthetic@example.invalid','a');assert.equal(item.ok,true,JSON.stringify(item));assert.equal(item.item.chatDmUrl,'https://ig.me/m/invented.a');
});
test('R161 the offline dataset added no DM link (v12; R165 made it v13 for the refresh rows)',async()=>{
 const {OFFLINE_DATASET_SHAPE}=await import('../../services/business/offline-dataset-delta.mjs');assert.equal(OFFLINE_DATASET_SHAPE,'business-offline-v22');
});
// R183 (owner, 23 November 2026, "align with long overdue"): the overdue group sorts by the days its tile shows. R190: any
// count from 0, the sentinel 2147483647 for a row without one; the board cursor is v7 and a v5 or v6 cursor is refused.
test('R190 cursor v7: rank 2 carries 0 to 2147483647 days (the sentinel for a row without a usable count), other ranks stay 0; every v5 and v6 cursor is refused',()=>{
 const base={kind:'collection',businessDate:'2026-10-07',name:'Name',id:'a'};
 for(const days of [0,1,7,8,12,400,2147483647]){const cursor=encodeCollectionCursor({...base,rank:2,days}),parsed=JSON.parse(Buffer.from(cursor,'base64url').toString());
  assert.deepEqual([parsed.v,parsed.rank,parsed.days],[7,2,days]);assert.equal(decodeCollectionCursor(cursor,'collection').days,days);}
 for(const bad of [{rank:2,days:2147483648},{rank:2,days:Number.MAX_SAFE_INTEGER},{rank:2,days:-1},{rank:2,days:2.5},{rank:2,days:'3'},{rank:2},{rank:0,days:1},{rank:1,days:8},{rank:4,days:3},{rank:3,days:0}])
  assert.throws(()=>encodeCollectionCursor({...base,...bad}),/Invalid cursor/,JSON.stringify(bad));
 // A v5 or v6 string is refused in every group: a string from before the release, and the same fields that v7 accepts.
 // R190 moved rows between the overdue and long overdue groups and changed the overdue key, so resuming an older cursor
 // would repeat or skip rows; the offline walk restarts on the refusal (dataset_changed).
 for(const [rank,days] of [[0,0],[1,0],[2,0],[2,3],[2,8],[2,12],[3,8],[3,19],[4,0]])for(const v of [5,6]){
  const current=JSON.parse(Buffer.from(encodeCollectionCursor({...base,rank,days}),'base64url').toString());
  const old=Buffer.from(JSON.stringify({...current,v})).toString('base64url');
  assert.throws(()=>decodeCollectionCursor(old,'collection'),/Invalid cursor/,'v'+v+' rank '+rank+' days '+days);
 }
});
