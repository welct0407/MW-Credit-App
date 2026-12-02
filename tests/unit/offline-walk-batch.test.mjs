import test from 'node:test';
import assert from 'node:assert/strict';
import {readOfflineDatasetChunk,readOfflineStamp,offlineRequestMemo,markOfflineReference,resolveRecordsScope,resolveCollectionScope} from '../../services/business/offline-dataset-chunks.mjs';
import {bulkReadClient} from '../../services/business/offline-dataset.mjs';
import {readTraversalCursor,encodeTraversalCursor} from '../../services/api/offline-dataset-cursor.mjs';

// R197: a walk fetches a page's rows in batches and shares some reads between the pages of one request (the request memo).
// The memo must never outlive its request or reach another actor's request. The byte comparison with the former fetch
// runs on PostgreSQL (tests/integration/offline-walk-batch-lab.test.mjs).
const actor={issuer:'synthetic',subject:'owner',partnerId:'owner-partner'},row={asOf:'2026-12-02T01:00:00.000Z',businessDate:'2026-12-02'};
/** A cash database of 6 account-days whose balances the test can change between requests. */
function cashClient(){
 const state={closing:'1',lists:0,batches:0,single:0};
 const days=Array.from({length:6},(_,index)=>({accountId:'account-'+Math.floor(index/3),date:'2026-12-0'+(1+index%3)}));
 const summary=date=>[{date,openingBalance:'0',moneyIn:'1',moneyOut:'0',netMovement:'1',closingBalance:state.closing,transactionCount:'0',initialized:true}];
 return {state,client:{query:async(sql,params=[])=>{
  // The same row object on every call, as a driver may hand it out: the stamp must still be a new object per request.
  if(sql.startsWith('SELECT to_char'))return {rows:[row]};
  if(sql.endsWith('ORDER BY "Ref Cash Account" COLLATE "C","Statement Date"')){state.lists++;return {rows:structuredClone(days)}}
  if(sql.includes('ORDER BY "Ref Cash Account" COLLATE "C","Statement Date" LIMIT 1')){state.single++;const [account,date]=params;return {rows:days.filter(day=>account===null||day.accountId>account||day.accountId===account&&day.date>date).slice(0,1)}}
  if(sql.includes('WITH ORDINALITY')){state.batches++;return {rows:JSON.parse(params[0]).map((args,index)=>({batchIndex:index+1,values:sql.includes('"Sort Timestamp"')?[]:summary(args[1])}))}}
  if(sql.includes('"Ref Cash Account"=$1 AND "Statement Date"=$2::date'))return {rows:summary(params[1])};
  if(sql.includes('"Sort Timestamp"'))return {rows:[]};
  throw Error('Unexpected SQL: '+sql.slice(0,80));
 }}};
}
const statementsCursor=who=>encodeTraversalCursor({...readTraversalCursor(null,{actor:who,domain:'cash',...row,phases:3}),phase:2});
const closings=chunk=>chunk.patches.filter(patch=>patch.mode==='replace').map(patch=>patch.value.summary.closingBalance);
test('R197 the stamp is a new object for every request and the request memo belongs to it alone',async()=>{
 const {client}=cashClient(),first=await readOfflineStamp(client),second=await readOfflineStamp(client);
 assert.notEqual(first,second,'a new object each time, even when the driver returns the same row');assert.notEqual(first,row);assert.deepEqual(first,second);
 assert.notEqual(offlineRequestMemo(first),offlineRequestMemo(second));assert.equal(offlineRequestMemo(first),offlineRequestMemo(first));
 offlineRequestMemo(first).set('probe',1);assert.equal(offlineRequestMemo(second).has('probe'),false);
 // The reference mark of the drift guard is per request too.
 markOfflineReference(first);assert.equal(offlineRequestMemo(first).get('reference'),true);assert.equal(offlineRequestMemo(second).has('reference'),false);
});
test('R197 nothing read for one request is served to the next request or to another actor',async()=>{
 const {client,state}=cashClient();
 const one=await readOfflineDatasetChunk(client,actor,'cash',statementsCursor(actor),{deterministicPages:6});
 assert.deepEqual(closings(one),Array(6).fill('1'));assert.equal(state.lists,1,'the list of account-days is read once for the six pages');assert.equal(state.batches,2,'the six statements are read in two batched statements');assert.equal(state.single,0);
 // The data changes; the next request (same actor, same cursor) reads it again.
 state.closing='2';
 const two=await readOfflineDatasetChunk(client,actor,'cash',statementsCursor(actor),{deterministicPages:6});
 assert.deepEqual(closings(two),Array(6).fill('2'),'no statement read ahead for the first request is reused');assert.equal(state.lists,2);
 state.closing='3';const other={...actor,subject:'another-owner'};
 const three=await readOfflineDatasetChunk(client,other,'cash',statementsCursor(other),{deterministicPages:6});
 assert.deepEqual(closings(three),Array(6).fill('3'));assert.equal(state.lists,3);
});
test('R197 the chunks of one request share the memo their caller hands them; the reference fetch reads one by one',async()=>{
 const {client,state}=cashClient(),memo=new Map();
 const first=await readOfflineDatasetChunk(client,actor,'cash',statementsCursor(actor),{deterministicPages:3,memo}),second=await readOfflineDatasetChunk(client,actor,'cash',first.nextCursor,{deterministicPages:3,memo});
 assert.equal(first.patches.filter(patch=>patch.mode==='replace').length,3);assert.equal(second.complete,false);assert.equal(state.lists,1,'one list read for both chunks');
 // Read-ahead never goes past the pages the request may still pack: three statements per chunk, in two batches each.
 assert.equal(state.batches,4);
 const before={...state},reference=await readOfflineDatasetChunk(client,actor,'cash',statementsCursor(actor),{deterministicPages:3,reference:true});
 assert.equal(state.lists,before.lists);assert.equal(state.batches,before.batches);assert.equal(state.single,3,'the former fetch: the next account-day by a LIMIT 1 statement');
 assert.equal(JSON.stringify(reference.patches),JSON.stringify(first.patches));assert.equal(reference.nextCursor,first.nextCursor);
});
test('R197 a single page reads one statement ahead only; a state past the last account-day ends the phase',async()=>{
 const {client,state}=cashClient();
 const page=await readOfflineDatasetChunk(client,actor,'cash',statementsCursor(actor),{singlePage:true});
 assert.equal(page.patches.filter(patch=>patch.mode==='replace').length,1);assert.equal(state.batches,2,'one statement: its summary and its rows');
 let cursor=statementsCursor(actor),pages=0;for(;;){const chunk=await readOfflineDatasetChunk(client,actor,'cash',cursor,{singlePage:true});pages++;if(chunk.complete)break;cursor=chunk.nextCursor;assert.ok(pages<20)}
 assert.equal(pages,7,'six statements and the empty page that ends the phase');
});
test('R197 the bulk client keeps the column order when asked (row_to_json) and is unchanged otherwise',async()=>{
 const seen=[],client={query:async(sql,params)=>{seen.push(sql);return {rows:JSON.parse(params[0]).map((args,index)=>({batchIndex:index+1,values:[{b:args[0],a:1}]}))}}};
 const ordered=bulkReadClient(client,{ordered:true}),plain=bulkReadClient(client);
 const [x,y]=await Promise.all([ordered.query('SELECT $1::text AS b,1 AS a',['one']),ordered.query('SELECT $1::text AS b,1 AS a',['two'])]);
 assert.deepEqual([x.rows[0].b,y.rows[0].b],['one','two']);assert.equal(seen.length,1,'one batched statement for both');
 assert.match(seen[0],/coalesce\(json_agg\(row_to_json\(source\)\),'\[\]'::json\)/);assert.doesNotMatch(seen[0],/to_jsonb\(source\)/);
 await plain.query('SELECT $1::text AS b',['three']);assert.match(seen[1],/coalesce\(jsonb_agg\(to_jsonb\(source\)\),'\[\]'::jsonb\)/);
 await assert.rejects(ordered.query('UPDATE x SET y=1',[]),/Invalid internal bulk read/);
});
// R197 (item 9, a gap found by reading): a loan.rollover journal row names its settlement payment in
// result_json.settlement.paymentId; the payment record reads its original outcome through that link, so a change of the
// journal row must put that payment (its borrower) in the records delta.
test('R197 a journal row reaches the settlement payment of a loan.rollover through result_json settlement.paymentId',async()=>{
 const seen=[],client={query:async(sql,params=[])=>{seen.push(sql);
  if(sql.includes('FROM public.pwa_payment_commands j'))return {rows:params[0].map(key=>({key,borrowers:['SYNTHETIC-BORROWER'],payment:'SYNTHETIC-SETTLEMENT-PAYMENT',expense:null,unassigned:false}))};
  if(sql.includes('"Hidden Flag" IS TRUE'))return {rowCount:0,rows:[]};
  return {rows:[]}}};
 const scope=await resolveRecordsScope(client,[{table:'pwa_payment_commands',key:'00000000-0000-4000-8000-000000000001'}]);
 assert.deepEqual(scope,{borrowers:['SYNTHETIC-BORROWER'],payments:[],expenses:[],dashboard:true});
 const lookup=seen.find(sql=>sql.includes('FROM public.pwa_payment_commands j'));
 assert.match(lookup,/ANY\(ARRAY\[j\.payment_id,j\.result_json->>'paymentId',j\.result_json#>>'\{settlement,paymentId\}',j\.canonical_json::jsonb#>>'\{command,targetId\}'\]\)/);
 // The collection delta resolves through the same lookup.
 seen.length=0;assert.deepEqual(await resolveCollectionScope(client,[{table:'pwa_payment_commands',key:'00000000-0000-4000-8000-000000000001'}]),{borrowers:['SYNTHETIC-BORROWER'],loans:[]});
 assert.ok(seen.some(sql=>sql.includes(`j.result_json#>>'{settlement,paymentId}'`)));
 // The three links the payment record reads (services/business/payments.mjs) are all in the lookup.
 const record=(await import('node:fs')).readFileSync(new URL('../../services/business/payments.mjs',import.meta.url),'utf8');
 for(const link of [`payment_id=$1`,`result_json->>'paymentId'=$1`,`result_json#>>'{settlement,paymentId}'=$1`])assert.ok(record.includes(link),link);
});
// R197 (Chase on 78659f6f): the offline read transaction turns PostgreSQL's JIT off before the dataset readers run, and
// only for that transaction (the lab proves it on a pooled connection under the application role:
// tests/integration/offline-replay-independent.test.mjs).
test('R197 the dataset read sets jit off with SET LOCAL, inside the transaction and before the readers, as the agent-conversations reader does',async()=>{
 const {readFileSync}=await import('node:fs'),read=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
 const store=read('services/payment-command/store.mjs'),start=store.indexOf('async offlineDataset(principal,domain,signal,options={}){'),end=store.indexOf('async management(',start),body=store.slice(start,end);
 assert.ok(start>0&&end>start);
 const jit=body.indexOf(`await client.query('SET LOCAL jit=off')`),delta=body.indexOf('readOfflineDatasetDelta('),chunk=body.indexOf('readOfflineDatasetChunk(');
 assert.ok(jit>0&&jit<delta&&jit<chunk,'SET LOCAL jit=off comes before both dataset readers (protocol 3 and protocol 2)');
 assert.ok(body.indexOf('return run(principal,')<jit,'inside the read transaction that run() opens');
 assert.equal(store.split(`SET LOCAL jit=off`).length-1,1);assert.doesNotMatch(store,/SET (?:SESSION )?jit\s*=|SET jit\b/,'never a session-level setting');
 assert.match(read('services/agent-conversations/read-provider.mjs'),/await client\.query\('SET LOCAL jit=off'\)/,'the same form');
});
