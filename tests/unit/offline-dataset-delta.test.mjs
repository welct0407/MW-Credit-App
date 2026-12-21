import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {canonicalDeltaValue,deltaValueHash,readDeltaRequest,encodeDeltaChunk,readDeltaCursor,wrapDeltaCursor} from '../../services/api/offline-dataset-delta.mjs';
import {readTraversalCursor,encodeTraversalCursor} from '../../services/api/offline-dataset-cursor.mjs';
import {readOfflineSourceVersion,readOfflineSourceVersions,readOfflineDatasetDelta,offlineSourceTables,offlineDeterministicPages,readChangedRows,shapedVersion,acceptsRowDelta,OFFLINE_DATASET_SHAPE} from '../../services/business/offline-dataset-delta.mjs';
import {readOfflineDatasetChunk,MAX_CHUNK_VALUES} from '../../services/business/offline-dataset-chunks.mjs';
import {createPaymentCommandHandler} from '../../services/payment-command/handler.mjs';

const actor={issuer:'synthetic',subject:'owner',partnerId:'owner-partner'},stamp={asOf:'2026-10-14T01:00:00.000Z',businessDate:'2026-10-14'};
test('PostgreSQL timestamp Date values retain ordinary JSON wire semantics',()=>{
 const value={receiptAt:new Date(stamp.asOf),asOf:new Date(stamp.asOf),nested:[{createdAt:new Date(stamp.asOf)}]};
 assert.deepEqual(canonicalDeltaValue(value),{asOf:null,nested:[{createdAt:stamp.asOf}],receiptAt:stamp.asOf});
 assert.equal(deltaValueHash(value),deltaValueHash(JSON.parse(JSON.stringify(value))));
});
test('delta manifests retain page order, exclude fresh read timestamps and transfer only requested changed values',()=>{
 const before={id:'a',amount:'100',asOf:stamp.asOf},same={asOf:'2026-10-14T02:00:00.000Z',amount:'100',id:'a'},changed={id:'b',amount:'105'};
 assert.equal(deltaValueHash(before),deltaValueHash(same));assert.notEqual(deltaValueHash(before),deltaValueHash({...same,amount:'101'}));
 const input={schemaVersion:2,patches:[{key:'items',mode:'append',value:[same,changed]},{key:'dashboard',mode:'replace',value:{asOf:stamp.asOf,total:'205'}}],complete:false,nextCursor:'next'};
 const manifest=encodeDeltaChunk(input);assert.deepEqual(manifest.values,{});assert.deepEqual(manifest.patches[0].refs,[deltaValueHash(before),deltaValueHash(changed)]);
 const fetched=encodeDeltaChunk(input,[deltaValueHash(changed)]);assert.deepEqual(fetched.values,{[deltaValueHash(changed)]:canonicalDeltaValue(changed)});assert.deepEqual(fetched.patches,manifest.patches);
 assert.equal(JSON.stringify(fetched.values).includes('100'),false);
});
test('delta request and traversal bounds reject malformed, duplicate and oversized inventories',()=>{
 assert.deepEqual(readDeltaRequest({}),{cursor:null,need:[],sourceVersion:null,acceptChanged:false,versions:false,since:null,reconcile:false,digests:null,dates:false,rowDeltas:false,inlineValues:false});
 assert.equal(readDeltaRequest({dates:true}).dates,true);assert.throws(()=>readDeltaRequest({dates:'yes'}),/invalid_request/);
 assert.equal(readDeltaRequest({versions:true}).versions,true);
 assert.equal(readDeltaRequest({acceptChanged:true}).acceptChanged,true);
 for(const input of [null,[],{unknown:1},{acceptChanged:'yes'},{versions:1},{need:['invalid']},{need:['a'.repeat(64),'a'.repeat(64)]},{need:Array.from({length:2049},(_,i)=>i.toString(16).padStart(64,'0'))},{sourceVersion:'old'},{cursor:'+'.repeat(2)},{cursor:'a'.repeat(32769)}])assert.throws(()=>readDeltaRequest(input),/invalid_request/);
 const wrapped=wrapDeltaCursor('inner','a'.repeat(64));assert.deepEqual(readDeltaCursor(wrapped),{v:3,sourceVersion:'a'.repeat(64),inner:'inner'});assert.throws(()=>readDeltaCursor(wrapped+'='),/invalid_request/);
});
test('unchanged source gate runs raw fingerprints only, actor/date changes force a new checkpoint',async()=>{
 let providerReads=0,sql='';const client={query:async query=>{if(query.startsWith('SELECT to_char'))return{rows:[stamp]};if(query.includes('pwa_row_changes'))return{rows:[{available:false}]};if(query.startsWith('SELECT name FROM unnest($1::text[]) name'))return{rows:[{name:'pwa_payment_account_proposals'}]};/* R211: the records guard */if(query.includes('AS fingerprint')){sql=query;return{rows:[{relation:'Loans',fingerprint:'stable'}]}}providerReads++;throw Error('Unexpected provider read')}};
 const source=await readOfflineSourceVersion(client,actor,'records',stamp.businessDate);
 const result=await readOfflineDatasetDelta(client,actor,'records',{cursor:null,need:[],sourceVersion:source});
 assert.equal(result.unchanged,true);assert.equal(result.sourceVersion,source);assert.deepEqual(result.values,{});assert.equal(providerReads,0);
 assert.match(sql,/s\.xmin/);assert.match(sql,/"pwa_payment_commands"/);assert.match(sql,/s\.borrower_id::text\|\|':'\|\|s\.xmin::text[\s\S]*FROM public\."pwa_payment_account_proposals" s/,'R211: keyed by its borrower');assert.doesNotMatch(sql,/pwa_notification|pwa_push|pg_stat|last_seen/i);
 assert.notEqual(source,await readOfflineSourceVersion(client,{...actor,subject:'other'},'records',stamp.businessDate));assert.notEqual(source,await readOfflineSourceVersion(client,actor,'records','2026-10-15'));
});
test('source fingerprint ordering is stable and detects direct updates/deletions independently of journal IDs',async()=>{
 let rows=[{relation:'Loans',fingerprint:'one'},{relation:'Borrowers',fingerprint:'two'}];const client={query:async()=>({rows:[...rows]})};
 const first=await readOfflineSourceVersion(client,actor,'collection',stamp.businessDate);rows.reverse();assert.equal(first,await readOfflineSourceVersion(client,actor,'collection',stamp.businessDate));
 rows=[{relation:'Loans',fingerprint:'one'},{relation:'Borrowers',fingerprint:'updated'}];assert.notEqual(first,await readOfflineSourceVersion(client,actor,'collection',stamp.businessDate));
 rows=[{relation:'Loans',fingerprint:'empty'},{relation:'Borrowers',fingerprint:'two'}];assert.notEqual(first,await readOfflineSourceVersion(client,actor,'collection',stamp.businessDate));
});
test('completion rejects a source mutation during a resumable traversal',async()=>{
 const previous=await readOfflineSourceVersion({query:async()=>({rows:[{relation:'Cash Ledger',fingerprint:'old'}]})},actor,'cash',stamp.businessDate);
 const inner={...readTraversalCursor(null,{actor,domain:'cash',...stamp,phases:3}),phase:2};
 const client={query:async query=>query.startsWith('SELECT to_char')?{rows:[stamp]}:query.includes('AS fingerprint')?{rows:[{relation:'Cash Ledger',fingerprint:'new'}]}:query.includes('Cash Account Daily Summary Recent')?{rows:[]}:(()=>{throw Error('Unexpected SQL')})()};
 await assert.rejects(readOfflineDatasetDelta(client,actor,'cash',{cursor:wrapDeltaCursor(encodeTraversalCursor(inner),previous),need:[],sourceVersion:previous}),/dataset_changed/);
});
test('protocol3 HTTP is authenticated JSON POST while protocol2 remains GET',async()=>{
 let calls=0,last;const handler=createPaymentCommandHandler({origins:['http://127.0.0.1:9876'],verifyPrincipal:async token=>token==='Bearer synthetic'?{ok:true,subject:'owner'}:{ok:false,status:401,code:'sign_in_required'},store:{offlineDataset:async(...args)=>{calls++;last=args;return{ok:true,status:200,schemaVersion:3,complete:true}}}});
 const server=createServer((req,res)=>void handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 try{
  const path='/api/offline-dataset?domain=records&protocol=3',headers={Authorization:'Bearer synthetic','Content-Type':'application/json'};
  assert.equal((await fetch(origin+path,{method:'POST',headers,body:JSON.stringify({cursor:null,need:[],sourceVersion:null})})).status,200);assert.equal(last[3].protocol,3);assert.deepEqual(last[3].input,{cursor:null,need:[],sourceVersion:null});
  assert.equal((await fetch(origin+path,{headers})).status,405);assert.equal((await fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
  assert.equal((await fetch(origin+path+'&cursor=abc',{method:'POST',headers,body:'{}'})).status,400);assert.equal((await fetch(origin+path,{method:'POST',headers,body:'{'})).status,400);assert.equal(calls,1);
  assert.equal((await fetch(origin+'/api/offline-dataset?domain=records&protocol=2',{headers})).status,200);assert.equal(last[3].protocol,2);
 }finally{await new Promise(resolve=>server.close(resolve))}
});

/** Synthetic records fixture: ~40 borrowers, ~60 loans, ~1.5k charges, ~300 payments,
 * answered by SQL shape only. Detail readers that return no row are retained as
 * unavailable by the phase, exactly as orphaned legacy records are. */
function syntheticRecordsClient({fingerprint='stable',onQuery,versions=null}={}){
 const pad=(n)=>'synthetic-'+String(n).padStart(5,'0'),tables={Borrowers:40,Loans:60,Charges:1500,Payments:300,'Business Expenses':12};
 const ids=Object.fromEntries(Object.entries(tables).map(([table,count])=>[table,Array.from({length:count},(_,i)=>table.slice(0,2).toLowerCase()+pad(i))]));
 const idPage=(table,after,limit)=>ids[table].filter(id=>after===null||id>after).slice(0,limit).map(id=>({id}));
 const filler=id=>({id,notes:'x'.repeat(160),version:'f'.repeat(64)});
 const inner=(sql,args)=>{
  if(/pwa_\w+_version_v\d\(/.test(sql)&&!/FROM public\./.test(sql))return [{version:'f'.repeat(64)}];
  if(/pwa_effective_payment_plan/.test(sql))return [{value:null}];
  if(/WHERE \w+\."Row ID"=\(batch\.args->>0\)/.test(sql))return [filler(args[0])];
  return [];
 };
 return {query:async(sql,params=[])=>{onQuery?.(sql,params);
  if(sql.startsWith('SELECT to_char'))return {rows:[stamp]};
  if(sql.includes('pwa_row_changes'))return {rows:[{available:false}]};
  // R198 (V157): the batch version function. versions: null = a database before V157 (absent); else {of(id), single(id)}.
  if(sql.includes(`to_regprocedure('public.pwa_payment_versions_v1(text[])')`))return {rows:[{available:!!versions}]};
  if(/^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT) offline_payment_versions$/.test(sql)){onQuery?.('@'+sql.split(' offline')[0],[]);return {rows:[]}}
  if(sql.startsWith('SELECT id,version FROM public.pwa_payment_versions_v1($1::text[])'))return {rows:params[0].map(id=>({id,version:versions.of(id)}))};
  if(sql==='SELECT public.pwa_payment_version_v2($1) version')return {rows:[{version:versions?versions.single(params[0]):'f'.repeat(64)}]};
  if(sql.startsWith('SELECT (CURRENT_TIMESTAMP'))return {rows:[{day:stamp.businessDate,instant:stamp.asOf}]};
  if(sql.includes('AS fingerprint'))return {rows:[{relation:'Charges',fingerprint}]};
  const idRows=/^SELECT "Row ID" id FROM public\."([^"]+)" WHERE \(\$1::text IS NULL/.exec(sql);if(idRows)return {rows:idPage(idRows[1],params[0],params[1])};
  if(sql.includes('jsonb_array_elements($1::jsonb) WITH ORDINALITY')){const body=/FROM \((.*)\) source\) AS values/s.exec(sql)[1];const batches=JSON.parse(params[0]);return {rows:batches.map((args,i)=>({batchIndex:i+1,values:inner(body,args)}))}}
  if(sql.includes('"Borrower Note" note FROM public."Borrowers"'))return {rows:idPage('Borrowers',params[0],129).map(({id})=>({id,name:'B '+id,borrowerDisplayName:'B '+id+' - ',hasActiveLoan:true}))};
  if(sql.includes('FROM public."Loans" l JOIN public."Borrowers" b ON b."Row ID"=l."Ref Borrowers" WHERE b."Hidden Flag"'))return {rows:[]};
  if(sql.startsWith('WITH records AS'))return {rows:[]};
  // R118: the loan-related parent read also answers whether the late columns exist (a fixture before V132 says no).
  if(sql.startsWith('SELECT 1 FROM public."Loans"')||sql.startsWith('SELECT 1 AS present,'))return {rows:[{}],rowCount:1};
  const related=/FROM public\."(Charges|Payments)" \w WHERE \w\."Ref Loans?"=\$1/.exec(sql)??(/^SELECT p\."Row ID" id,p\."Payment Date"::text AS date/.test(sql)?[null,'Payments']:null);if(related){const [loanId,paged]=params,per=related[1]==='Charges'?25:5,index=ids.Loans.indexOf(loanId);return {rows:paged?[]:Array.from({length:per},(_,i)=>({id:related[1].slice(0,1)+loanId+'-'+i,date:'2026-10-0'+(1+index%9),principal:'10',interest:'1',remaining:'0',amount:'11',notes:null}))}}
  if(sql.includes('"Ref Preferred Receiving Cash Account"')||sql.includes('"Description" AS description FROM public."Borrowers" WHERE "Row ID"=$1'))return {rows:[{name:'B',description:'d'}]};
  if(sql.includes('AS blocked'))return {rows:[{blocked:false}]};
  if(sql.includes('AS invalid'))return {rows:[{invalid:false}]};
  if(sql.includes('CROSS JOIN LATERAL (SELECT coalesce(sum(r."Principal Paid"'))return {rows:[]};
  if(sql.includes('WITH groups AS'))return {rows:[]};
  if(sql.includes('a."Default Account"')||sql.includes('"Holder Name" AS "holderLabel"')||sql.includes('a."Account Label" AS label FROM public."Cash Accounts"'))return {rows:[]};
  if(sql.includes('"Borrower Name" label,"Description" description'))return {rows:idPage('Borrowers',params[0],129).map(({id})=>({id,label:'B',description:null}))};
  if(sql.includes('p."Ref Borrower" AS "borrowerId",(SELECT j.request_id'))return {rows:[]};
  if(sql.startsWith('SELECT DISTINCT "Pending Payment Amount"')){const keys=[...sql.matchAll(/AS "(\w+)"/g)].map(m=>m[1]);return {rows:[Object.fromEntries(keys.map(key=>[key,'0']))]}}
  if(sql.startsWith('SELECT "Operating Income MTD"'))return {rows:[{}]};
  if(sql.startsWith('SELECT "Ref Cash Account" id'))return {rows:[]};
  if(/AS day/.test(sql)&&sql.length<200)return {rows:[{day:stamp.businessDate}]};
  // R184: the record reads ask whether the SQL rebate rules exist (rebateRules); the probe surfaces any other error.
  if(sql.includes("to_regprocedure('public.pwa_rebate_pending_v1(text)')"))return {rows:[{present:true}]};
  // R199: the payment lights probe (readPaymentLights); this fixture has no payment health view to read.
  if(sql.startsWith("SELECT CASE WHEN to_regclass('public.reporting_charge_payment_health_v1')"))return {rows:[{ready:false}]};
  // R206: the BCG category probe (readBcgCategories); this fixture has no borrower matrix view either.
  if(sql.startsWith("SELECT CASE WHEN to_regclass('public.reporting_borrower_matrix_v3')"))return {rows:[{ready:false}]};
  // R208, R209: the closing amount probe (readClosingAmounts); this fixture has no closing quote function.
  if(sql.startsWith("SELECT CASE WHEN to_regprocedure('public.loan_closing_quote_v1(text,date)')"))return {rows:[{ready:false}]};
  // R211: the proposed account probe (readProposedAccounts) and the records fingerprint's optional source guard
  // (pwa_payment_account_proposals, V162); this fixture has neither the table nor a proposal.
  if(sql.startsWith("SELECT CASE WHEN to_regclass('public.pwa_payment_account_proposals')"))return {rows:[{ready:false}]};
  if(sql.startsWith('SELECT name FROM unnest($1::text[]) name WHERE COALESCE(has_table_privilege('))return {rows:[]};
  // R226: the Instagram accounts probe (readIgAccounts) and the avatar column guard (markAvatarVersions); this fixture has
  // no borrower_ig_accounts table.
  if(sql.startsWith("SELECT CASE WHEN to_regclass('public.borrower_ig_accounts')"))return {rows:[{ready:false}]};
  if(sql.includes("to_regclass('public.borrower_ig_accounts')::oid AS oid"))return {rows:[{allowed:false}]};
  throw Error('Unexpected SQL: '+sql.slice(0,120));
 }};
}
async function walkRecords(client,request){
 const responses=[];let cursor=null,sourceVersion=request?.sourceVersion??null;
 for(let step=0;step<200;step++){const response=await readOfflineDatasetDelta(client,actor,'records',{cursor,need:[],sourceVersion,acceptChanged:true,...request});responses.push(response);if(response.complete)return responses;cursor=response.nextCursor}
 throw Error('Traversal did not complete');
}
test('packed records traversal walks the synthetic fixture in at most 15 responses with bounded bytes',async()=>{
 const client=syntheticRecordsClient();const dataPhases=[];
 const responses=await walkRecords(client);
 for(const response of responses){const bytes=Buffer.byteLength(JSON.stringify(response.patches));dataPhases.push(bytes);assert.ok(bytes<1024*1024,'response bytes '+bytes)}
 const charges=responses.flatMap(r=>r.patches.filter(p=>p.key==='charges')).reduce((sum,p)=>sum+p.refs.length,0);
 assert.equal(charges,1500);assert.ok(responses.length<=15,'responses: '+responses.length);
 const related=responses.flatMap(r=>r.patches.filter(p=>p.key==='loanRelated'&&p.path[1]==='charges'));assert.equal(related.length,60);
});
test('need replay returns identical manifests and values for the same packed cursor',async()=>{
 const first=await walkRecords(syntheticRecordsClient());const probe=first[1];
 const cursor=first[0].nextCursor,need=probe.patches.flatMap(p=>p.refs).slice(0,50);
 const a=await readOfflineDatasetDelta(syntheticRecordsClient(),actor,'records',{cursor,need,sourceVersion:null,acceptChanged:true});
 const b=await readOfflineDatasetDelta(syntheticRecordsClient(),actor,'records',{cursor,need,sourceVersion:null,acceptChanged:true});
 assert.deepEqual(a.patches,probe.patches);assert.deepEqual(a.patches,b.patches);assert.deepEqual(a.values,b.values);assert.equal(Object.keys(a.values).length,new Set(need).size);
});
test('torn completion keeps the bundle for accepting clients and still rejects legacy clients',async()=>{
 const previous=await readOfflineSourceVersion({query:async()=>({rows:[{relation:'Cash Ledger',fingerprint:'old'}]})},actor,'cash',stamp.businessDate);
 const inner={...readTraversalCursor(null,{actor,domain:'cash',...stamp,phases:3}),phase:2};
 const client={query:async query=>query.startsWith('SELECT to_char')?{rows:[stamp]}:query.includes('AS fingerprint')?{rows:[{relation:'Cash Ledger',fingerprint:'new'}]}:query.includes('Cash Account Daily Summary Recent')?{rows:[]}:(()=>{throw Error('Unexpected SQL')})()};
 const request={cursor:wrapDeltaCursor(encodeTraversalCursor(inner),previous),need:[],sourceVersion:previous};
 await assert.rejects(readOfflineDatasetDelta(client,actor,'cash',request),/dataset_changed/);
 const torn=await readOfflineDatasetDelta(client,actor,'cash',{...request,acceptChanged:true});
 assert.equal(torn.complete,true);assert.equal(torn.sourceVersion,null);assert.equal(torn.changed,true);assert.equal(torn.nextCursor,null);assert.equal(torn.schemaVersion,3);
});

test('every packed response stays within the need cap and its full need request is accepted',async()=>{
 // Large change: no local content at all, so every referenced hash would be requested.
 const client=syntheticRecordsClient();let cursor=null;const sizes=[];
 for(let step=0;step<200;step++){
  const response=await readOfflineDatasetDelta(client,actor,'records',{cursor,need:[],sourceVersion:null,acceptChanged:true});
  const refs=response.patches.flatMap(patch=>patch.refs),need=[...new Set(refs)];sizes.push(refs.length);
  assert.ok(refs.length<=2048,'response refs '+refs.length);
  const fetched=await readOfflineDatasetDelta(syntheticRecordsClient(),actor,'records',{cursor,need,sourceVersion:null,acceptChanged:true});
  assert.deepEqual(fetched.patches,response.patches);assert.equal(Object.keys(fetched.values).length,need.length);
  if(response.complete)break;cursor=response.nextCursor;
 }
 assert.ok(sizes.length<=15,'responses '+sizes.length);assert.ok(Math.max(...sizes)>1024,'fixture is large enough to exercise the cap: '+Math.max(...sizes));
});

// R078 items 3–4: per-domain source tables and the cheap (key, xmin) fingerprint.
test('per-domain source sets keep every table a domain reads and leave out analytics-only tables',()=>{
 const has=(domain,source)=>offlineSourceTables[domain].includes(source);
 for(const domain of ['records','collection','cash','management'])for(const source of ['Cash Account Daily Analytics','r005_cash_cutover_sources'])assert.equal(has(domain,source),false,domain+' '+source);
 // The records dashboard reads olap_portfolio_summary: Statistics by row identity, Daily Analytics by content.
 for(const source of ['Borrowers','Loans','Charges','Payments','Payment Allocations','Repayments','Business Expenses','Cash Accounts','Cash Holders','Cash Ledger','Cash Pool Contributions','Settlements','Partners','r008_cash_account_cutover','pwa_payment_commands','Statistics#identity','Daily Analytics#content','pwa_payment_account_proposals','borrower_ig_accounts'])assert.ok(has('records',source),source); // R211: the proposals (V162); R226: the Instagram accounts (V170)
 assert.equal(has('records','Statistics'),false);assert.equal(has('records','Daily Analytics'),false);
 assert.deepEqual([...offlineSourceTables.collection].sort(),['Borrowers','Cash Accounts','Charges','Loans','Payment Allocations','Payments','Repayments','borrower_ig_accounts','pwa_group_chat_refresh_requests','pwa_group_chat_seen','pwa_group_chat_summaries']); // R146: the group chat summaries (V146); R149: the seen values (V147); R165: the refresh requests (V150); R226: the Instagram accounts (V170)
 for(const source of ['Cash Statement Context','Borrowers','Cash Ledger','r008_cash_account_cutover'])assert.ok(has('cash',source),source);
 for(const source of ['Daily Analytics','Statistics','Loan Assessment SQL Lab','Charges',...offlineSourceTables.cash])assert.ok(has('management',source),source);
 for(const domain of ['collection','cash'])for(const source of ['Daily Analytics','Statistics','pwa_payment_commands'])assert.equal(offlineSourceTables[domain].some(item=>item.startsWith(source)),false,domain+' '+source);
});
test('fingerprint SQL keys each table by its primary key, aggregates without a sort and runs once for all domains',async()=>{
 const sql=[];const client={query:async query=>{if(query.includes('has_table_privilege(to_regclass'))return {rows:[{name:'pwa_group_chat_summaries'},{name:'pwa_group_chat_seen'},{name:'pwa_group_chat_refresh_requests'},{name:'pwa_payment_account_proposals'},{name:'borrower_ig_accounts'}]};sql.push(query);return {rows:query.split(' UNION ALL ').map(part=>({relation:/^SELECT '([^']+)'/.exec(part)[1],fingerprint:'1:42'}))}}};
 const versions=await readOfflineSourceVersions(client,actor,stamp.businessDate);
 assert.equal(sql.length,1);const query=sql[0];
 assert.doesNotMatch(query,/ORDER BY|string_agg|to_jsonb\(s\)::text\|\|/);assert.match(query,/hashtextextended\(s\."Row ID"::text\|\|':'\|\|s\.xmin::text,0\)/);
 assert.match(query,/s\.request_id::text\|\|':'\|\|s\.xmin::text[\s\S]*FROM public\."pwa_payment_commands" s/);
 assert.match(query,/s\.borrower_id::text\|\|':'\|\|s\.xmin::text[\s\S]*FROM public\."pwa_group_chat_refresh_requests" s/,'R165: keyed by its borrower');
 assert.match(query,/'borrower_ig_accounts' AS relation[^\n]*s\.id::text\|\|':'\|\|s\.xmin::text[\s\S]*FROM public\."borrower_ig_accounts" s WHERE s\.state<>'removing'/,'R226: keyed by the account, without the rows leaving');
 assert.match(query,/s\."Ref Cash Account"::text\|\|':'\|\|s\.xmin::text[\s\S]*FROM public\."r008_cash_account_cutover" s/);
 assert.match(query,/s\."Ref Partner"::text\|\|':'\|\|s\.xmin::text[\s\S]*FROM public\."Cash Statement Context" s/);
 assert.match(query,/'Statistics#identity'[\s\S]*coalesce\(s\."Statistics ID"::text,''\)[\s\S]*FROM public\."Statistics" s(?! WHERE)/);
 assert.match(query,/'Daily Analytics#content'[\s\S]*\(to_jsonb\(s\)-'Generated At'\)::text[\s\S]*FROM public\."Daily Analytics" s WHERE s\."Snapshot Date">=/);
 assert.equal(query.split(' UNION ALL ').length,new Set(Object.values(offlineSourceTables).flat()).size);
 for(const domain of ['records','collection','cash','management'])assert.equal(versions[domain],await readOfflineSourceVersion(client,actor,domain,stamp.businessDate),domain);
 assert.equal(new Set(Object.values(versions)).size,4);
});
test('analytics-only changes leave records, collection and cash unchanged while management sees them',async()=>{
 let fingerprints={};const client={query:async query=>{if(query.includes('has_table_privilege(to_regclass'))return {rows:[{name:'pwa_group_chat_summaries'}]};return {rows:query.split(' UNION ALL ').map(part=>{const relation=/^SELECT '([^']+)'/.exec(part)[1];return {relation,fingerprint:fingerprints[relation]??'1:1'}})}}};
 const before=await readOfflineSourceVersions(client,actor,stamp.businessDate);
 fingerprints={Statistics:'1:2','Daily Analytics':'31:5'};const after=await readOfflineSourceVersions(client,actor,stamp.businessDate);
 assert.deepEqual(Object.fromEntries(Object.keys(before).map(domain=>[domain,before[domain]!==after[domain]])),{records:false,collection:false,cash:false,management:true});
 fingerprints={'Daily Analytics#content':'31:6'};assert.notEqual((await readOfflineSourceVersions(client,actor,stamp.businessDate)).records,before.records);
 fingerprints={Payments:'2:3'};const payment=await readOfflineSourceVersions(client,actor,stamp.businessDate);for(const domain of Object.keys(before))assert.notEqual(payment[domain],before[domain],domain);
});
test('a starting check asking for versions gets every domain from one fingerprint statement and an unchanged answer',async()=>{
 let fingerprintQueries=0;const client={query:async query=>{if(query.startsWith('SELECT to_char'))return {rows:[stamp]};if(query.includes('pwa_row_changes'))return {rows:[{available:false}]};if(query.includes('has_table_privilege(to_regclass'))return {rows:[{name:'pwa_group_chat_summaries'}]};if(query.includes('AS fingerprint')){fingerprintQueries++;return {rows:query.split(' UNION ALL ').map(part=>({relation:/^SELECT '([^']+)'/.exec(part)[1],fingerprint:'1:7'}))}}throw Error('Unexpected provider read')}};
 const versions=await readOfflineSourceVersions(client,actor,stamp.businessDate);fingerprintQueries=0;
 const result=await readOfflineDatasetDelta(client,actor,'records',{cursor:null,need:[],sourceVersion:versions.records,acceptChanged:true,versions:true});
 assert.equal(result.unchanged,true);assert.deepEqual(result.versions,versions);assert.equal(result.sourceVersion,versions.records);assert.equal(fingerprintQueries,1);
 const plain=await readOfflineDatasetDelta(client,actor,'cash',{cursor:null,need:[],sourceVersion:versions.cash});assert.equal(plain.unchanged,true);assert.equal(plain.versions,undefined);
 await assert.rejects(readOfflineDatasetDelta(client,actor,'notifications',{}),/invalid_request/);
});
test('cash statements pack 16 account-day pages per request inside the value budget',async()=>{
 assert.deepEqual(offlineDeterministicPages,{records:32,collection:2,cash:16,management:8});
 const days=Array.from({length:40},(_,i)=>({accountId:'account-'+String(Math.floor(i/10)).padStart(2,'0'),date:'2026-10-'+String(1+i%10).padStart(2,'0')}));
 const client={query:async(sql,params)=>{
  if(sql.startsWith('SELECT to_char'))return {rows:[stamp]};
  // R197: the ordered list of account-days is read once per request, and the statements' first pages are read ahead
  // through the bulk client (one batched statement per query template).
  if(sql.endsWith('ORDER BY "Ref Cash Account" COLLATE "C","Statement Date"')){lists++;return {rows:structuredClone(days)}}
  if(sql.includes('jsonb_array_elements($1::jsonb) WITH ORDINALITY')){batches++;return {rows:JSON.parse(params[0]).map((args,index)=>({batchIndex:index+1,values:sql.includes('"Sort Timestamp"')?[0,1,2].map(n=>({id:'ledger'+n,ledgerId:'ledger'+n,direction:'IN',timestamp:'2026-10-01 10:00:0'+n,amount:'1'})):[{date:args[1],openingBalance:'0',moneyIn:'1',moneyOut:'0',netMovement:'1',closingBalance:'1',transactionCount:'3',initialized:true}]}))}}
  throw Error('Unexpected SQL: '+sql.slice(0,80));
 }};let lists=0,batches=0;
 let cursor=encodeTraversalCursor({...readTraversalCursor(null,{actor,domain:'cash',...stamp,phases:3}),phase:2}),requests=0,statements=0;
 for(;;){const chunk=await readOfflineDatasetChunk(client,actor,'cash',cursor,{deterministicPages:offlineDeterministicPages.cash});requests++;
  const values=chunk.patches.reduce((sum,patch)=>sum+(patch.mode==='append'?patch.value.length:1),0);assert.ok(values<=MAX_CHUNK_VALUES);assert.ok(Buffer.byteLength(JSON.stringify(chunk.patches))<1024*1024);
  statements+=chunk.patches.filter(patch=>patch.mode==='replace').length;if(chunk.complete)break;cursor=chunk.nextCursor;assert.ok(requests<20)}
 assert.equal(statements,40);assert.equal(requests,3);
 // 40 statements in 3 requests: one list read per request, and two batched statements (summary, rows) per read-ahead of 16.
 assert.equal(lists,3);assert.equal(batches,6,'statement reads go in batches, not one by one');
});

// R078 protocol v4 contract pieces (the real SQL path runs in tests/integration/offline-delta-v4-lab.test.mjs).
test('v4 request cursor, upsert/remove encoding and the cursor continuation rules',async()=>{
 const since={seq:'10',xmin:'500',businessDate:'2026-10-14'};
 assert.deepEqual(readDeltaRequest({since}).since,since);
 for(const bad of [{seq:10,xmin:'1',businessDate:'2026-10-14'},{seq:'01',xmin:'1',businessDate:'2026-10-14'},{seq:'1',xmin:'1'},{seq:'1',xmin:'1',businessDate:'14/10/2026'},{seq:'1',xmin:'1',businessDate:'2026-10-14',extra:1},[]])assert.throws(()=>readDeltaRequest({since:bad}),/invalid_request/,JSON.stringify(bad));
 const encoded=encodeDeltaChunk({patches:[{key:'payments',mode:'upsert',value:[{id:'a'},{id:'b'}]},{key:'paymentMonths',mode:'remove',by:'borrowerId',value:['b1',null]}]});
 assert.equal(encoded.patches[0].refs.length,2);assert.equal(encoded.patches[1].refs.length,1);assert.equal(encoded.patches[1].by,'borrowerId');
 let sql=null;const client={query:async(query,params)=>{sql={query,params};return {rows:[{table:'Payments',key:'p1'}]}}};
 const current={seq:'20',xmin:'600',businessDate:'2026-10-14',minSeq:'5'};
 assert.deepEqual(await readChangedRows(client,'records',since,current),[{table:'Payments',key:'p1'}]);
 assert.match(sql.query,/seq>\$2::bigint OR txid>=\$3::xid8/);assert.deepEqual(sql.params.slice(1,3),['10','500']);assert.ok(sql.params[0].includes('pwa_payment_commands')&&!sql.params[0].includes('Statistics#identity'));
 // A day change, a cursor ahead of the log (another database) or behind its retention cannot continue.
 for(const [cursor,log] of [[{...since,businessDate:'2026-10-13'},current],[{...since,seq:'21'},current],[{...since,seq:'3'},current],[since,null]])assert.equal(await readChangedRows(client,'records',cursor,log),null);
 assert.equal(await readChangedRows({query:async()=>({rows:Array.from({length:3},(_,i)=>({table:'Payments',key:'p'+i}))})},'records',since,current,2),null,'over the size bound');
 assert.equal(await readChangedRows({query:async()=>({rows:[{table:'Payments',key:'p1'},{table:'Daily Analytics',key:'*'}]})},'records',since,current),null,'a TRUNCATE marker walks');
});
test('a targeted delta stops at its limits while it is built',async()=>{
 const {readRecordsTargeted,TARGETED_LIMITS}=await import('../../services/business/offline-dataset-chunks.mjs');
 const loans=Array.from({length:TARGETED_LIMITS.loans+1},(_,i)=>({id:'L'+i}));let queries=0;
 const client={query:async sql=>{queries++;if(sql.includes('FROM public."Loans" WHERE "Ref Borrowers"'))return {rows:loans};throw Error('read after the limit: '+sql.slice(0,60))}};
 await assert.rejects(readRecordsTargeted(client,actor,stamp,{borrowers:['B'],payments:[],expenses:[],dashboard:true}),/targeted_limit/);assert.equal(queries,1);
});

// R146: pwa_group_chat_summaries (V146) and, R149, pwa_group_chat_seen (V147) are optional sources: a database that does not have it yet (the suites pinned to
// an older migration head, an image meeting an older database) is fingerprinted without it instead of failing 42P01.
test('an absent or unreadable optional source is left out of the fingerprint; the version changes once when it appears',async()=>{
 const run=async present=>{const guards=[],statements=[];const client={query:async(query,params)=>{
   if(query.includes('has_table_privilege(to_regclass')){guards.push(params);return {rows:present.map(name=>({name}))}}
   statements.push(query);return {rows:query.split(' UNION ALL ').map(part=>({relation:/^SELECT '([^']+)'/.exec(part)[1],fingerprint:'1:42'}))}}};
  return {versions:await readOfflineSourceVersions(client,actor,stamp.businessDate),collection:await readOfflineSourceVersion(client,actor,'collection',stamp.businessDate),records:await readOfflineSourceVersion(client,actor,'records',stamp.businessDate),guards,statements}};
 const without=await run([]),withTable=await run(['pwa_group_chat_summaries']),withBoth=await run(['pwa_group_chat_summaries','pwa_group_chat_seen']),withAll=await run(['pwa_group_chat_summaries','pwa_group_chat_seen','pwa_group_chat_refresh_requests']);
 for(const statement of without.statements)assert.doesNotMatch(statement,/pwa_group_chat_/,'a missing table is never read');
 for(const statement of withTable.statements)assert.doesNotMatch(statement,/pwa_group_chat_seen/,'a database at V146 is fingerprinted without the seen table');
 // R165: a database at V147 to V149 (or a reader without the grant) is fingerprinted without the refresh table; it walks once when it appears.
 for(const statement of withBoth.statements)assert.doesNotMatch(statement,/pwa_group_chat_refresh_requests/);
 assert.match(withAll.statements[0],/s\.borrower_id::text\|\|':'\|\|s\.xmin::text[\s\S]*FROM public\."pwa_group_chat_refresh_requests" s/);
 assert.notEqual(withBoth.collection,withAll.collection);
 for(const domain of ['records','cash','management'])assert.equal(withBoth.versions[domain],withAll.versions[domain],domain+' does not depend on the refresh table');
 assert.match(withBoth.statements[0],/s\.borrower_id::text\|\|':'\|\|s\.xmin::text[\s\S]*FROM public\."pwa_group_chat_seen" s/);
 assert.notEqual(withTable.collection,withBoth.collection,'collection walks once when the seen table appears');
 for(const domain of ['records','cash','management'])assert.equal(withTable.versions[domain],withBoth.versions[domain],domain+' does not depend on the seen table');
 assert.match(withTable.statements[0],/s\.borrower_id::text\|\|':'\|\|s\.xmin::text[\s\S]*FROM public\."pwa_group_chat_summaries" s/);
 // The guard names only the optional tables a read wants: the chat tables for collection, R211's proposals for records.
 // R226: and the Instagram accounts (V170) for both.
 assert.deepEqual(without.guards,[[['pwa_group_chat_summaries','pwa_group_chat_seen','pwa_group_chat_refresh_requests','pwa_payment_account_proposals','borrower_ig_accounts']],[['pwa_group_chat_summaries','pwa_group_chat_seen','pwa_group_chat_refresh_requests','borrower_ig_accounts']],[['pwa_payment_account_proposals','borrower_ig_accounts']]]);assert.equal(without.statements.length,3);
 assert.equal(without.versions.collection,without.collection);assert.equal(withTable.versions.collection,withTable.collection);
 assert.notEqual(without.collection,withTable.collection,'collection walks once when the table appears');
 for(const domain of ['records','cash','management'])assert.equal(without.versions[domain],withTable.versions[domain],domain+' does not depend on the table');
 assert.equal(without.records,withTable.records);
 // R211: a database before V162 (or a reader without the grant) is fingerprinted without the proposals; records walks once
 // when the table appears, the other domains do not depend on it.
 const proposals=await run(['pwa_payment_account_proposals']);
 for(const statement of without.statements)assert.doesNotMatch(statement,/pwa_payment_account_proposals/);
 assert.match(proposals.statements[0],/s\.borrower_id::text\|\|':'\|\|s\.xmin::text[\s\S]*FROM public\."pwa_payment_account_proposals" s/);
 assert.notEqual(without.records,proposals.records);assert.equal(proposals.versions.records,proposals.records);
 for(const domain of ['collection','cash','management'])assert.equal(without.versions[domain],proposals.versions[domain],domain+' does not depend on the proposals');
 // R226: a database before V170 is fingerprinted without the Instagram accounts; records and collection walk once when the
 // table appears, cash and management do not depend on it.
 const accounts=await run(['borrower_ig_accounts']);
 for(const statement of without.statements)assert.doesNotMatch(statement,/borrower_ig_accounts/);
 assert.match(accounts.statements[0],/s\.id::text\|\|':'\|\|s\.xmin::text[\s\S]*FROM public\."borrower_ig_accounts" s WHERE s\.state<>'removing'/);
 for(const domain of ['records','collection'])assert.notEqual(without.versions[domain],accounts.versions[domain],domain+' walks once when the accounts appear');
 for(const domain of ['cash','management'])assert.equal(without.versions[domain],accounts.versions[domain],domain+' does not depend on the accounts');
});
// R158: v12. The collection items carry the group links (chatUrl, chatInviteUrl) and the summary rows carry none, so every
// installed bundle walks once (the R155 shape stamp makes every device take it, row changes or not).
test('R158 the dataset version is v12 and the offline group chat rows carry no links (projected without a read)',async()=>{
 const {projectGroupChatRows}=await import('../../services/business/offline-dataset-chunks.mjs');
 const fingerprints={query:async query=>{if(query.includes('has_table_privilege(to_regclass'))return {rows:[]};return {rows:query.split(' UNION ALL ').map(part=>({relation:/^SELECT '([^']+)'/.exec(part)[1],fingerprint:'1:42'}))}}};
 const rows=[...offlineSourceTables.records].filter(relation=>!relation.startsWith('pwa_group_chat_')&&relation!=='pwa_payment_account_proposals'&&relation!=='borrower_ig_accounts').sort((a,b)=>a<b?-1:a>b?1:0).map(relation=>({relation,fingerprint:'1:42'}));
 assert.equal(await readOfflineSourceVersion(fingerprints,actor,'records',stamp.businessDate),shapedVersion(deltaValueHash(['business-offline-v22',actor.issuer,actor.subject,actor.partnerId,'records',stamp.businessDate,rows])));
 const stored=id=>({borrower_id:id,shared_group:false,headline_th:'สรุป',headline_en:'Summary',points:[],last_speaker_role:'partner',last_speaker_borrower_id:null,message_count:2,last_message_at:'2026-11-12T07:05:00.000Z',generated_at:'2026-11-12T07:32:00.000Z'});
 const value=projectGroupChatRows([stored('A'),stored('B'),{...stored('D'),points:'x'}]);
 assert.deepEqual(value.map(row=>row.borrowerId),['A','B'],'a bad row is dropped');
 for(const row of value)for(const key of ['url','inviteUrl'])assert.equal(Object.hasOwn(row,key),false,key);
});
// R153 (Chase finding 1): an edit of only the borrower's group chat link changes the Borrowers row, not the summary row. The
// collection row delta maps that Borrowers change to the borrower itself, so readCollectionTargeted re-reads the borrower's
// group chat row through projectGroupChatRows on the next targeted delta, without a full walk (R158: the link rides the
// collection item, which the same targeted read re-reads).
test('R153 a Borrowers-only change (the link) scopes the collection row delta to that borrower',async()=>{
 const {resolveCollectionScope}=await import('../../services/business/offline-dataset-chunks.mjs');
 const queries=[];const client={query:async(sql,params=[])=>{queries.push(sql);const ids=params[0]??[];
  if(sql.includes('"Hidden Flag" IS TRUE'))return {rowCount:0,rows:[]};
  if(sql.includes('FROM public."Borrowers" WHERE "Row ID"=ANY'))return {rows:ids.map(key=>({key,borrowers:[key],payment:null,expense:null,unassigned:false}))};
  return {rows:[]};}};
 assert.deepEqual(await resolveCollectionScope(client,[{table:'Borrowers',key:'B-LINK'}]),{borrowers:['B-LINK'],loans:[]});
 assert.ok(queries.some(sql=>sql.includes('"Hidden Flag" IS TRUE')),'a hidden borrower would walk instead');
 const source=(await import('node:fs')).readFileSync(new URL('../../services/business/offline-dataset-chunks.mjs',import.meta.url),'utf8');
 assert.match(source,/const chats=await groupChatAllowed\(client\)\?projectGroupChatRows\(\(await client\.query\(/,'the targeted read re-reads the scoped borrowers\' summaries');
});

// R154 hotfix: a bundle read under an earlier dataset shape walks instead of taking a row delta or a day change. The PROD
// case: a records bundle walked before V149 (no igGroupInviteLink on its borrower records), then any row change since
// its cursor; the old server answered a records delta with the new version and the unchanged borrowers kept the old shape.
test('R154 hotfix: versions carry the shape stamp; a client version of an earlier shape gets a walk, not a delta',async()=>{
 assert.equal(OFFLINE_DATASET_SHAPE,'business-offline-v22');
 const stamped=shapedVersion('c'.repeat(64));assert.match(stamped,/^c{56}5a9e0016$/);assert.equal(acceptsRowDelta(stamped),true);
 // R165: v13; a v12 bundle (5a9e000c) walks once to get groupChatRefreshByBorrower. R199: v16; a v15 bundle (5a9e000f) walks once. R206: v17; a v16 bundle (5a9e0010) walks once. R208: v18; a v17 bundle (5a9e0011) walks once. R210: v19; a v18 bundle (5a9e0012) walks once. R211: v20; a v19 bundle (5a9e0013) walks once. R219: v21; a v20 bundle (5a9e0014) walks once. R226: v22; a v21 bundle (5a9e0015) walks once.
 for(const old of ['c'.repeat(64),'0'.repeat(56)+'5a9e000b','0'.repeat(56)+'5a9e000c','0'.repeat(56)+'5a9e000e','0'.repeat(56)+'5a9e000f','0'.repeat(56)+'5a9e0010','0'.repeat(56)+'5a9e0011','0'.repeat(56)+'5a9e0012','0'.repeat(56)+'5a9e0013','0'.repeat(56)+'5a9e0014','0'.repeat(56)+'5a9e0015','5a9e0014'])assert.equal(acceptsRowDelta(old),false,old);
 assert.equal(acceptsRowDelta(null),true,'own writes applied locally keep their delta (a reconciliation heals them)');
 const fingerprints={query:async query=>{if(query.includes('has_table_privilege(to_regclass'))return {rows:[]};return {rows:query.split(' UNION ALL ').map(part=>({relation:/^SELECT '([^']+)'/.exec(part)[1],fingerprint:'1:42'}))}}};
 for(const domain of ['records','collection','cash','management'])assert.equal(acceptsRowDelta(await readOfflineSourceVersion(fingerprints,actor,domain,stamp.businessDate)),true,domain);
 // The request path: with a change cursor and rows changed since it, an earlier-shape version never reads the change
 // log (no delta) and gets the domain's walk; the current shape reads it (the real delta path runs in the v4 lab test).
 const since={seq:'10',xmin:'500',businessDate:stamp.businessDate};
 const run=async sourceVersion=>{const queries=[];const client={query:async(sql,params)=>{queries.push(sql);
   if(sql.startsWith('SELECT to_char'))return {rows:[stamp]};
   if(/^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT) offline_v4$/.test(sql))return {rows:[]};
   if(sql.includes("to_regclass('public.pwa_row_changes')"))return {rows:[{available:true}]};
   if(sql.includes('coalesce(max(seq),0)::text AS seq'))return {rows:[{seq:'20',minSeq:'1',xmin:'600'}]};
   if(sql.includes('has_table_privilege(to_regclass'))return {rows:[]};
   if(sql.includes(' UNION ALL ')||sql.includes('AS fingerprint'))return {rows:sql.split(' UNION ALL ').map(part=>({relation:/^SELECT '([^']+)'/.exec(part)?.[1],fingerprint:'1:42'}))};
   if(sql.includes('FROM public.pwa_row_changes WHERE table_name=ANY'))throw Error('change log read');
   throw Error('walk');}};
  let outcome;try{outcome=await readOfflineDatasetDelta(client,actor,'records',{cursor:null,need:[],sourceVersion,since,acceptChanged:true,inlineValues:true})}catch(error){outcome=error.message}
  return {outcome,deltaTried:queries.some(sql=>sql.includes('FROM public.pwa_row_changes WHERE table_name=ANY'))};};
 const old=await run('d'.repeat(64));assert.equal(old.deltaTried,false,'an earlier shape never takes the delta path');assert.equal(old.outcome,'walk','it reads the walk');
 const current=await run(shapedVersion('d'.repeat(64)));assert.equal(current.deltaTried,true,'the current shape takes the delta path');
});

// R195 diagnostics: a delta the client asked for (since) and the server refused is logged once per request, just before
// the walk chunk: offline_delta_refused {domain, kind, reason, ms, table?}. The line is INFO (deploy checks count ERROR
// entries), names a table only from the fixed source tables, and never a row key.
test('R195 offline_delta_refused: one INFO line per refused delta with its reason; none for an unchanged answer, a continuing walk or a request without a delta',async()=>{
 const shaped=shapedVersion('d'.repeat(64)),since={seq:'10',xmin:'500',businessDate:stamp.businessDate},yesterday={...since,businessDate:'2026-10-13'};
 const borrowerRow=key=>({key,borrowers:[key],payment:null,expense:null,unassigned:false});
 // The database of one request: the change log (available, its rows or an error), the lookups, and the walk as an error
 // ('walk'), which the request reaches only after the refusal is logged.
 const database=({available=true,minSeq='1',rows=[],changeLog,read=()=>null}={})=>({query:async(sql,params=[])=>{
  if(sql.startsWith('SELECT to_char'))return {rows:[stamp]};
  if(/^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT) offline_v4$/.test(sql))return {rows:[]};
  if(sql.includes("to_regclass('public.pwa_row_changes')"))return {rows:[{available}]};
  if(sql.includes('coalesce(max(seq),0)::text AS seq'))return {rows:[{seq:'20',minSeq,xmin:'600'}]};
  if(sql.includes('has_table_privilege(to_regclass'))return {rows:[]};
  if(sql.includes(' UNION ALL ')||sql.includes('AS fingerprint'))return {rows:sql.split(' UNION ALL ').map(part=>({relation:/^SELECT '([^']+)'/.exec(part)?.[1],fingerprint:'1:42'}))};
  if(sql.includes('FROM public.pwa_row_changes WHERE table_name=ANY')){if(changeLog)throw changeLog;return {rows}}
  const value=read(sql,params);if(value)return value;
  throw Error('walk');}});
 const lines=[],write=console.log,now=Date.now;let skew=0;
 console.log=line=>{lines.push(line)};Date.now=()=>now()+skew;
 const refused=async(domain,request,options)=>{lines.length=0;skew=0;let outcome;try{outcome=await readOfflineDatasetDelta(database(options),actor,domain,{cursor:null,need:[],sourceVersion:shaped,acceptChanged:true,...request})}catch(error){outcome=error.message}
  const logged=lines.map(line=>JSON.parse(line)).filter(entry=>entry.event==='offline_delta_refused');return {outcome,logged}};
 const lookups=(found,extra=()=>null)=>(sql,params)=>extra(sql,params)??(/WHERE (?:\w+\.)?"Row ID"=ANY\(\$1::text\[\]\)$/.test(sql)?{rows:found(params[0])}:null);
 const cases=[
  ['log_unavailable','records',{since},{available:false},{kind:'records'}],
  ['shape','records',{since,sourceVersion:'d'.repeat(64)},{},{kind:'records'}],
  ['day_differs','collection',{since:yesterday,rowDeltas:true,dates:true},{},{kind:'row'}],
  ['cursor_ahead','records',{since:{...since,seq:'21'}},{},{kind:'records'}],
  ['cursor_gap','records',{since},{minSeq:'15'},{kind:'records'}],
  ['rows_limit','records',{since},{rows:Array.from({length:2001},(_,index)=>({table:'Payments',key:'SYNTHETIC-KEY-'+index}))},{kind:'records'}],
  ['truncate','cash',{since,rowDeltas:true},{rows:[{table:'Cash Ledger',key:'*'}]},{kind:'row'}],
  ['no_changes','records',{since},{rows:[]},{kind:'records'}],
  ['unmapped_table','records',{since},{rows:[{table:'Cash Accounts',key:'SYNTHETIC-KEY'}]},{kind:'records',table:'Cash Accounts'}],
  ['unmapped_table','collection',{since,rowDeltas:true},{rows:[{table:'Statistics',key:'SYNTHETIC-KEY'}]},{kind:'row',table:'Statistics'}],
  ['cash_walk_table','cash',{since,rowDeltas:true},{rows:[{table:'Cash Holders',key:'SYNTHETIC-KEY'}]},{kind:'row',table:'Cash Holders'}],
  ['missing_row','records',{since},{rows:[{table:'Payments',key:'SYNTHETIC-KEY'}],read:lookups(()=>[])},{kind:'records',table:'Payments'}],
  ['missing_row','cash',{since,rowDeltas:true},{rows:[{table:'Cash Ledger',key:'SYNTHETIC-KEY'}],read:lookups(()=>[])},{kind:'row',table:'Cash Ledger'}],
  ['no_borrower','records',{since},{rows:[{table:'Loans',key:'SYNTHETIC-KEY'}],read:lookups(ids=>ids.map(key=>({key,borrowers:[null],payment:null,expense:null,unassigned:false})))},{kind:'records',table:'Loans'}],
  ['hidden_borrower','collection',{since,rowDeltas:true},{rows:[{table:'Borrowers',key:'SYNTHETIC-KEY'}],read:lookups(ids=>ids.map(borrowerRow),sql=>sql.includes('"Hidden Flag" IS TRUE')?{rowCount:1,rows:[{}]}:null)},{kind:'row'}],
  ['scope_limit','records',{since},{rows:Array.from({length:9},(_,index)=>({table:'Borrowers',key:'SYNTHETIC-KEY-'+index})),read:lookups(ids=>ids.map(borrowerRow))},{kind:'records'}],
  ['targeted_count','records',{since},{rows:[{table:'Borrowers',key:'SYNTHETIC-KEY'}],read:lookups(ids=>ids.map(borrowerRow),sql=>sql.includes('FROM public."Loans" WHERE "Ref Borrowers"')?{rows:Array.from({length:201},(_,index)=>({id:'L'+index}))}:null)},{kind:'records'}],
  // The time limit of a targeted delta (R196: 15 s) is the cause (the clock moves while the delta is built), not a count.
  ['targeted_time','records',{since},{rows:[{table:'Borrowers',key:'SYNTHETIC-KEY'}],read:lookups(ids=>ids.map(borrowerRow),sql=>{if(!sql.includes('FROM public."Loans" WHERE "Ref Borrowers"'))return null;skew=16000;return {rows:[]}})},{kind:'records'}],
  ['day_range','cash',{since:{...since,businessDate:'2026-09-01'},dates:true},{},{kind:'day'}],
  ['day_tables','cash',{since:yesterday,dates:true},{rows:[{table:'Cash Ledger',key:'SYNTHETIC-KEY'}]},{kind:'day',table:'Cash Ledger'}],
  ['version_mismatch','management',{since:yesterday,dates:true},{rows:[]},{kind:'day'}],
  ['error','records',{since},{changeLog:Object.assign(Error('SYNTHETIC SQL TEXT'),{code:'57014'})},{kind:'records',sqlState:'57014'}],
  ['error','records',{since},{changeLog:Error('SYNTHETIC SQL TEXT')},{kind:'records'}],
 ];
 try{
  for(const [reason,domain,request,options,expected] of cases){
   const {outcome,logged}=await refused(domain,request,options),label=reason+' '+domain;
   assert.equal(outcome,'walk',label+': the request goes on to the walk');assert.equal(logged.length,1,label+': one line');
   const {ms,...entry}=logged[0];
   assert.deepEqual(entry,{domain,reason,...expected,severity:'INFO',event:'offline_delta_refused'},label);assert.ok(Number.isInteger(ms)&&ms>=0,label);
   assert.equal(lines.some(line=>line.includes('SYNTHETIC')),false,label+': no row key and no error text');
  }
  // Forge's cautions: below ERROR, and none of the names the log metric mw_api_result_codes keys on.
  const text=JSON.stringify(cases.map(([reason])=>reason));for(const name of ['read_request','command_request','session_invalid','session_check_unavailable','body_timeout'])assert.equal(text.includes(name),false,name);
  // No line: an unchanged answer, a request without a change cursor, a domain and day with no delta to try, and a
  // continuing walk (its cursor).
  lines.length=0;
  const fingerprints=database(),current=await readOfflineSourceVersion(fingerprints,actor,'records',stamp.businessDate);
  assert.equal((await readOfflineDatasetDelta(database(),actor,'records',{cursor:null,need:[],sourceVersion:current,since})).unchanged,true);
  await assert.rejects(readOfflineDatasetDelta(database(),actor,'records',{cursor:null,need:[],sourceVersion:shaped}),/walk/);
  await assert.rejects(readOfflineDatasetDelta(database(),actor,'management',{cursor:null,need:[],sourceVersion:shaped,since,dates:true}),/walk/);
  await assert.rejects(readOfflineDatasetDelta(database(),actor,'collection',{cursor:null,need:[],sourceVersion:shaped,since,dates:true}),/walk/,'collection without rowDeltas has no delta');
  const inner=encodeTraversalCursor({...readTraversalCursor(null,{actor,domain:'cash',...stamp,phases:3}),phase:2});
  await assert.rejects(readOfflineDatasetDelta(database(),actor,'cash',{cursor:wrapDeltaCursor(inner,shaped),need:[],sourceVersion:shaped,since,rowDeltas:true}),/walk|invalid_request/);
  assert.deepEqual(lines.filter(line=>line.includes('offline_delta_refused')),[]);
 }finally{console.log=write;Date.now=now}
});
// R195: the resolvers and the change-log read name their refusal through an optional trailing callback and still answer null.
test('R195 readChangedRows and the scope resolvers report why they answer null; without the callback they behave as before',async()=>{
 const {resolveRecordsScope,resolveCollectionScope,resolveCashScope}=await import('../../services/business/offline-dataset-chunks.mjs');
 const seen=[],refuse=(reason,table)=>{seen.push(table?reason+':'+table:reason);return null};
 const since={seq:'10',xmin:'500',businessDate:stamp.businessDate},current={seq:'20',xmin:'600',businessDate:stamp.businessDate,minSeq:'5'},none={query:async()=>({rows:[],rowCount:0})};
 assert.equal(await readChangedRows(none,'records',since,null,2000,{refuse}),null);assert.equal(await readChangedRows(none,'records',{...since,businessDate:'2026-10-13'},current,2000,{refuse}),null);
 assert.deepEqual(await readChangedRows(none,'records',{...since,businessDate:'2026-10-13'},current,2000,{acrossDays:true,refuse}),[]);
 assert.equal(await resolveRecordsScope(none,[{table:'Unknown',key:'k'}],refuse),null);assert.equal(await resolveCollectionScope(none,[{table:'Cash Accounts',key:'k'}],refuse),null);assert.equal(await resolveCashScope(none,[{table:'r008_cash_account_cutover',key:'k'}],refuse),null);
 assert.deepEqual(seen,['log_unavailable','day_differs','unmapped_table:Unknown','unmapped_table:Cash Accounts','cash_walk_table:r008_cash_account_cutover']);
 assert.equal(await resolveRecordsScope(none,[{table:'Unknown',key:'k'}]),null);assert.equal(await resolveCashScope(none,[{table:'Cash Holders',key:'k'}]),null);
});

// R196 (owner, 2 December 2026): walk chunks carry their values for a client that takes them inline, packed by a
// time/size budget instead of a page count; a request with a need list keeps the deterministic page counts.
const {applyDatasetPatch:applyPatch,datasetDigests:digestsOf}=await import('../../services/lib/offline-dataset-digest.mjs');
const {createHash:hashOf}=await import('node:crypto');
const sha256Text=text=>hashOf('sha256').update(text).digest('hex');
/** A whole records walk as a client stores it: inline values where the answer carries them, else by need requests. */
async function storedWalk(request={},options={},reader=actor){
 const data={},chunks=[];let cursor=null,needRequests=0;
 for(let step=0;step<400;step++){
  const answer=await readOfflineDatasetDelta(syntheticRecordsClient(),reader,'records',{cursor,need:[],sourceVersion:null,acceptChanged:true,...request},options);
  const refs=[...new Set(answer.patches.flatMap(patch=>patch.refs))],values={...answer.values};
  for(let missing=refs.filter(ref=>!(ref in values));missing.length;missing=refs.filter(ref=>!(ref in values))){
   const batch=await readOfflineDatasetDelta(syntheticRecordsClient(),reader,'records',{cursor,need:missing.slice(0,2048),sourceVersion:null,acceptChanged:true,...request},options);needRequests++;
   assert.deepEqual(batch.patches,answer.patches,'the need answer repeats the manifest');const before=Object.keys(values).length;Object.assign(values,batch.values);assert.ok(Object.keys(values).length>before);
  }
  for(const [hash,value] of Object.entries(values))assert.equal(deltaValueHash(value),hash);
  for(const patch of answer.patches)applyPatch(data,{...patch,value:patch.mode==='append'?patch.refs.map(ref=>values[ref]):values[patch.refs[0]]});
  chunks.push({pages:answer.chunksCompleted-(chunks.at(-1)?.done??0),done:answer.chunksCompleted,values:refs.length,inline:Object.keys(answer.values).length});
  if(answer.complete)return {data,chunks,needRequests,pages:answer.chunksCompleted};cursor=answer.nextCursor;
 }
 throw Error('Traversal did not complete');
}
test('R196 a walk gives the same bundle and digests by need (page counts), inline one page per chunk, and inline by the default budget',async()=>{
 const legacy=await storedWalk(),single=await storedWalk({inlineValues:true},{walkBudget:{milliseconds:0}}),packed=await storedWalk({inlineValues:true});
 assert.ok(legacy.needRequests>=legacy.chunks.length,'an old client fetches every chunk a second time');assert.ok(legacy.chunks.every(chunk=>chunk.inline===0));
 for(const walk of [single,packed]){assert.equal(walk.needRequests,0,'an inline client never needs a need round');assert.ok(walk.chunks.every(chunk=>chunk.inline===chunk.values));assert.equal(walk.pages,legacy.pages,'the same pages in all')}
 assert.ok(single.chunks.every(chunk=>chunk.pages===1),'no time left: one page per chunk');assert.equal(single.chunks.length,legacy.pages);
 assert.ok(packed.chunks.length<=legacy.chunks.length,'packed '+packed.chunks.length+' chunks, by page count '+legacy.chunks.length);
 assert.ok(packed.chunks.every(chunk=>chunk.pages<=64&&chunk.values<=8192));
 assert.deepEqual(single.data,legacy.data);assert.deepEqual(packed.data,legacy.data);
 assert.deepEqual(await digestsOf(packed.data,sha256Text),await digestsOf(legacy.data,sha256Text));assert.deepEqual(await digestsOf(single.data,sha256Text),await digestsOf(legacy.data,sha256Text));
});
test('R196 the budget stops after the page that crosses the value or byte budget; a need list always packs by the page counts',async()=>{
 const read=(request,options)=>readOfflineDatasetDelta(syntheticRecordsClient(),actor,'records',{cursor:null,need:[],sourceVersion:null,acceptChanged:true,...request},options);
 const legacy=await read({}),byValues=await read({inlineValues:true},{walkBudget:{values:1}}),byBytes=await read({inlineValues:true},{walkBudget:{bytes:1}}),byPages=await read({inlineValues:true},{walkBudget:{pages:3}});
 assert.equal(byValues.chunksCompleted,1);assert.equal(byBytes.chunksCompleted,1);assert.equal(byPages.chunksCompleted,3);assert.ok(legacy.chunksCompleted>3&&legacy.chunksCompleted<=offlineDeterministicPages.records,'pages by count: '+legacy.chunksCompleted);
 // A later page that would pass a hard limit (the inline caps) is left for the next request; the first page always goes.
 const hard=await read({inlineValues:true},{walkBudget:{hardValues:1}});assert.equal(hard.chunksCompleted,1);assert.ok(Object.keys(hard.values).length>0);
 // The need request of any client, inline or not, repeats the page-count manifest; a boundary of one packing is a valid cursor for the other.
 const need=legacy.patches.flatMap(patch=>patch.refs).slice(0,5),replay=await read({inlineValues:true,need},{walkBudget:{milliseconds:0}});
 assert.deepEqual(replay.patches,legacy.patches);assert.deepEqual(Object.keys(replay.values).sort(),[...new Set(need)].sort());
 const fromBudget={inlineValues:true,cursor:byPages.nextCursor,need:[legacy.patches[0].refs[0]]},next=await read(fromBudget),again=await read(fromBudget,{walkBudget:{milliseconds:0}});
 assert.ok(next.chunksCompleted>4,'page counts from a budget boundary: '+next.chunksCompleted);assert.deepEqual(again.patches,next.patches,'and reproducible');
 const mixed=await read({inlineValues:true,cursor:legacy.nextCursor},{walkBudget:{milliseconds:0}});assert.equal(mixed.chunksCompleted,legacy.chunksCompleted+1,'budget from a page-count boundary');
});
test('R196 the request deadline: a walk chunk after 18 s of the request packs one page; with time left it packs on',async()=>{
 const now=Date.now;let skew=0;Date.now=()=>now()+skew;
 try{
  // The clock moves once the request has started (its first read), as a refused 15 s delta would move it.
  const read=late=>{skew=0;let moved=false;return readOfflineDatasetDelta(syntheticRecordsClient({onQuery:sql=>{if(!moved&&sql.startsWith('SELECT to_char')){moved=true;skew=late}}}),actor,'records',{cursor:null,need:[],sourceVersion:null,acceptChanged:true,inlineValues:true})};
  assert.equal((await read(18000)).chunksCompleted,1,'no time left: one page, still an answer');assert.equal((await read(60000)).chunksCompleted,1);
  assert.ok((await read(0)).chunksCompleted>1,'time left: more than a page');
 }finally{Date.now=now}
});
// R196: a reconciliation that reaches its budget keeps its place; the next request with the same key continues.
test('R196 a reconciliation split over several requests gives the result of one; a kept place is taken once, lives 5 minutes and at most 2 are kept',async()=>{
 const {RECONCILE_BUDGET_MS,RECONCILE_RESUME_MS,RECONCILE_RESUME_MAX}=await import('../../services/business/offline-dataset-delta.mjs');
 assert.equal(RECONCILE_BUDGET_MS,35000);assert.equal(RECONCILE_RESUME_MS,5*60*1000);assert.equal(RECONCILE_RESUME_MAX,2);
 const walk=await storedWalk(),digests=await digestsOf(walk.data,sha256Text),chunkCount=walk.chunks.length;assert.ok(chunkCount>=3,'the fixture walks in several chunks: '+chunkCount);
 const lines=[],write=console.log,now=Date.now;let skew=0;console.log=line=>{lines.push(line)};Date.now=()=>now()+skew;
 try{
  const reader=subject=>({...actor,subject});
  const ask=async(subject,options,sent=digests)=>{const who=reader(subject);return readOfflineDatasetDelta(syntheticRecordsClient(),who,'records',{reconcile:true,sourceVersion:await readOfflineSourceVersion(syntheticRecordsClient(),who,'records',stamp.businessDate),digests:sent},options)};
  // One chunk per request (the budget is already used after it): chunkCount-1 resumable answers, then the result.
  const split=async(subject,sent,limit=50)=>{const answers=[];for(let round=0;round<limit;round++){const answer=await ask(subject,{reconcileBudgetMs:-1},sent);answers.push(answer);if(answer.result!=='unavailable')return answers}throw Error('did not finish')};
  const whole=await ask('one-request');assert.equal(whole.result,'match');assert.equal(whole.resumable,undefined);
  const parts=await split('split');
  assert.equal(parts.length,chunkCount);assert.ok(parts.slice(0,-1).every(answer=>answer.result==='unavailable'&&answer.resumable===true&&answer.reconcile===true&&answer.complete===true));
  assert.equal(parts.at(-1).result,'match');assert.equal(parts.at(-1).digest,whole.digest,'the same digest as one request');assert.deepEqual(parts.at(-1).keys,[]);
  // A mismatch is found the same way, and names the same keys.
  const wrong={digest:'0'.repeat(64),keys:{...digests.keys,[Object.keys(digests.keys)[0]]:'0'.repeat(64)}};
  const mismatch=(await split('split-mismatch',wrong)).at(-1),direct=await ask('direct-mismatch',undefined,wrong);
  assert.equal(mismatch.result,'mismatch');assert.deepEqual(mismatch.keys,direct.keys);assert.deepEqual(mismatch.keys,[Object.keys(digests.keys)[0]]);
  // The log line of a resumable answer says so (INFO), and the continuation is marked.
  const logged=lines.map(line=>JSON.parse(line)).filter(entry=>entry.event==='offline_reconcile');
  assert.ok(logged.some(entry=>entry.result==='unavailable'&&entry.resumable===true&&entry.severity==='INFO'));assert.ok(logged.some(entry=>entry.result==='match'&&entry.resumed===true));
  // Life: a place older than 5 minutes is dropped, the walk starts again (chunkCount more requests, not chunkCount-1).
  assert.equal((await ask('expired',{reconcileBudgetMs:-1})).resumable,true);skew+=RECONCILE_RESUME_MS;
  assert.equal((await split('expired')).length,chunkCount);
  assert.equal((await ask('fresh',{reconcileBudgetMs:-1})).resumable,true);skew+=RECONCILE_RESUME_MS-1000;assert.equal((await split('fresh')).length,chunkCount-1,'inside its life it continues');
  // At most 2 places: a third pushes the oldest out.
  for(const subject of ['first','second','third'])assert.equal((await ask(subject,{reconcileBudgetMs:-1})).resumable,true);
  assert.equal((await split('third')).length,chunkCount-1);assert.equal((await split('second')).length,chunkCount-1);assert.equal((await split('first')).length,chunkCount,'the oldest place was evicted');
  // Taken once: after a finished pass the next one is answered from the digest cache (one request, nothing kept).
  assert.equal((await ask('split',{reconcileBudgetMs:-1})).result,'match');
 }finally{console.log=write;Date.now=now}
});
test('R196 a packed chunk above the inline caps is answered as the page-count manifest, so its need request repeats it',async()=>{
 // The fixture with 16 KB of notes on every detail row: the whole walk is more than the 4 MB that may travel inline.
 const fat=()=>{const client=syntheticRecordsClient();return {query:async(sql,params)=>{const result=await client.query(sql,params);for(const row of result.rows??[])for(const value of Array.isArray(row.values)?row.values:[])if(typeof value?.notes==='string')value.notes='x'.repeat(16384);return result}}};
 const read=(request,options)=>readOfflineDatasetDelta(fat(),actor,'records',{cursor:null,need:[],sourceVersion:null,acceptChanged:true,...request},options);
 // No limit at all: one chunk holds the whole walk.
 const unbounded={milliseconds:600000,pages:100000,values:1e9,bytes:1e12,hardValues:1e9,hardBytes:1e12};
 const legacy=await read({}),answer=await read({inlineValues:true},{walkBudget:unbounded});
 assert.equal(legacy.complete,false);assert.equal(Object.keys(answer.values).length,new Set(legacy.patches.flatMap(patch=>patch.refs)).size,'that smaller chunk does travel inline');assert.equal(JSON.stringify(answer.patches),JSON.stringify(legacy.patches),'the page-count manifest');assert.equal(answer.nextCursor,legacy.nextCursor);
 const need=legacy.patches.flatMap(patch=>patch.refs).slice(0,3),replay=await read({inlineValues:true,need},{walkBudget:unbounded});assert.equal(JSON.stringify(replay.patches),JSON.stringify(answer.patches));assert.equal(Object.keys(replay.values).length,new Set(need).size);
 // With the default budget the same data travels inline, chunk by chunk, under the caps.
 const packed=await read({inlineValues:true});assert.ok(Object.keys(packed.values).length>0);assert.ok(Buffer.byteLength(JSON.stringify(packed.values))<4*1024*1024);
});

// R196 (Chase on 8a3fb5e1): one request clock. No batch of a targeted delta starts once the request is 10 s old, counted
// from the moment it began to wait for its read lane; the refusal is targeted_time and the walk chunk answers instead.
test('R196 the request clock binds a delta: slow batches stop at 10 s of request time, the lane wait counts, a fast delta is unaffected',async()=>{
 const {TARGETED_REQUEST_MS,TARGETED_LIMITS}=await import('../../services/business/offline-dataset-chunks.mjs');
 assert.equal(TARGETED_REQUEST_MS,10000);assert.ok(TARGETED_REQUEST_MS<TARGETED_LIMITS.milliseconds&&TARGETED_REQUEST_MS+8000<25000,'the limit, plus one statement, stays inside the client timer');
 const shaped=shapedVersion('d'.repeat(64)),since={seq:'10',xmin:'500',businessDate:stamp.businessDate};
 const lines=[],write=console.log,now=Date.now;let skew=0;console.log=line=>{lines.push(line)};Date.now=()=>now()+skew;
 // One changed borrower; each targeted batch moves the clock by `slow` ms (the first is the loans of the borrower).
 const run=async({slow=0,waited=0,domain='records',request={}}={})=>{
  skew=0;lines.length=0;const queries=[];
  const client={query:async(sql,params=[])=>{queries.push(sql);
   if(sql.startsWith('SELECT to_char'))return {rows:[stamp]};
   if(/^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT) offline_v4$/.test(sql))return {rows:[]};
   if(sql.includes("to_regclass('public.pwa_row_changes')"))return {rows:[{available:true}]};
   if(sql.includes('coalesce(max(seq),0)::text AS seq'))return {rows:[{seq:'20',minSeq:'1',xmin:'600'}]};
   if(sql.includes('has_table_privilege(to_regclass'))return {rows:[]};
   if(sql.includes(' UNION ALL ')||sql.includes('AS fingerprint'))return {rows:sql.split(' UNION ALL ').map(part=>({relation:/^SELECT '([^']+)'/.exec(part)?.[1],fingerprint:'1:42'}))};
   if(sql.includes('FROM public.pwa_row_changes WHERE table_name=ANY'))return {rows:[{table:'Borrowers',key:'SYNTHETIC-KEY'}]};
   if(sql.includes('"Hidden Flag" IS TRUE'))return {rowCount:0,rows:[]};
   if(/WHERE (?:\w+\.)?"Row ID"=ANY\(\$1::text\[\]\)$/.test(sql))return {rows:params[0].map(key=>({key,borrowers:[key],payment:null,expense:null,unassigned:false}))};
   if(sql.includes('FROM public."Loans" WHERE "Ref Borrowers"')){skew+=slow;return {rows:[]}}
   if(sql.includes('FROM public."Payments" WHERE "Ref Borrower"')){skew+=slow;return {rows:[]}}
   throw Error('walk');}};
  let outcome;try{outcome=await readOfflineDatasetDelta(client,actor,domain,{cursor:null,need:[],sourceVersion:shaped,acceptChanged:true,since,...request},{requestStartedAt:now()-waited})}catch(error){outcome=error.message}
  const logged=lines.map(line=>JSON.parse(line)).filter(entry=>entry.event==='offline_delta_refused');
  return {outcome,logged,queries,targeted:queries.filter(sql=>/FROM public\."(Loans|Payments|Charges)" WHERE/.test(sql)).length,changeLog:queries.some(sql=>sql.includes('FROM public.pwa_row_changes WHERE table_name=ANY'))};
 };
 try{
  // A batch that takes 11 s: the next one does not start (15 s of the delta's own time were not reached).
  const slow=await run({slow:11000});
  assert.equal(slow.outcome,'walk');assert.equal(slow.logged.length,1,'logged once');assert.equal(slow.logged[0].reason,'targeted_time');assert.equal(slow.logged[0].kind,'records');assert.ok(slow.logged[0].ms>=11000);
  assert.equal(slow.targeted,1,'no batch after the limit');
  // 6 s in the lane and a 5 s batch: the wait counts, the delta stops after that batch.
  const waited=await run({slow:5000,waited:6000});assert.equal(waited.logged[0].reason,'targeted_time');assert.equal(waited.targeted,1);assert.ok(waited.logged[0].ms>=11000,'the logged time is the request time');
  // Without the wait the same batches are inside the limit: the delta goes on (and ends here on the fixture's unknown read).
  const inside=await run({slow:4000});assert.equal(inside.targeted,2);assert.notEqual(inside.logged[0].reason,'targeted_time');
  // The request is already 10 s old when it leaves the lane: no delta read at all, one line, the walk chunk answers.
  const late=await run({waited:10000});assert.equal(late.outcome,'walk');assert.equal(late.changeLog,false,'not even the change log is read');assert.equal(late.targeted,0);
  assert.deepEqual(late.logged.map(entry=>[entry.kind,entry.reason]),[['records','targeted_time']]);
  // The same for a row delta (collection) and for a day change after it: still one line.
  const row=await run({waited:10000,domain:'collection',request:{rowDeltas:true}});assert.equal(row.changeLog,false);assert.deepEqual(row.logged.map(entry=>[entry.kind,entry.reason]),[['row','targeted_time']]);
  const day=await run({waited:10000,domain:'cash',request:{rowDeltas:true,dates:true,since:{...since,businessDate:'2026-10-13'}}});assert.equal(day.changeLog,false);assert.deepEqual(day.logged.map(entry=>[entry.kind,entry.reason]),[['day','targeted_time']]);
  // A row delta whose batches are slow stops the same way (collection re-reads its lists first).
  const fast=await run();assert.equal(fast.targeted,2,'a fast delta reads on');assert.ok(fast.logged.every(entry=>entry.reason!=='targeted_time'));
  // A start time ahead of now (a clock that moved) is not trusted: the clock starts now.
  const ahead=await run({waited:-60000});assert.ok(ahead.logged.every(entry=>entry.ms<5000));
 }finally{console.log=write;Date.now=now}
});
test('R196 the walk chunk after a refused delta packs until the request deadline counted from the lane wait: at least one page',async()=>{
 const read=waited=>readOfflineDatasetDelta(syntheticRecordsClient(),actor,'records',{cursor:null,need:[],sourceVersion:null,acceptChanged:true,inlineValues:true},{requestStartedAt:Date.now()-waited});
 assert.equal((await read(18000)).chunksCompleted,1);assert.equal((await read(40000)).chunksCompleted,1);assert.ok((await read(10000)).chunksCompleted>1,'8 s left: more than a page');
});
// R196 (Chase finding 3): the day-change answer has the same fallback as a plain walk chunk.
test('R196 an answer that cannot travel inline is built again from the page-count chunk, for the walk and the day change alike',async()=>{
 const {packedAnswer}=await import('../../services/business/offline-dataset-delta.mjs');
 const pageCounts={deterministicPages:8},seen=[],answer=(refs,values)=>({patches:[{key:'rows',mode:'append',refs}],values});
 const build=results=>async packing=>{seen.push(packing);return results.shift()};
 // Budget-packed, names values, carries none: built again by page counts.
 const again=answer(['a'],{a:1});assert.equal(await packedAnswer({budget:{}},pageCounts,build([answer(['a','b'],{}),again])),again);assert.deepEqual(seen,[{budget:{}},pageCounts]);
 // Inline, or nothing to carry, or already packed by page counts: built once.
 for(const [packing,first] of [[{budget:{}},answer(['a'],{a:1})],[{budget:{}},answer([],{})],[pageCounts,answer(['a'],{})]]){seen.length=0;assert.equal(await packedAnswer(packing,pageCounts,build([first])),first);assert.equal(seen.length,1)}
 // A refusal (the day moved) is passed on.
 seen.length=0;assert.equal(await packedAnswer({budget:{}},pageCounts,build([null])),null);assert.equal(seen.length,1);
 const source=(await import('node:fs')).readFileSync(new URL('../../services/business/offline-dataset-delta.mjs',import.meta.url),'utf8');
 assert.equal(source.match(/return packedAnswer\(/g).length,2,'the plain walk answer and the day-change answer both go through it');
});
// R196 (Chase finding 4): expired reconciliation places are dropped at every dataset request.
test('R196 a kept reconciliation place is dropped after 5 minutes by any dataset request, not only by the next reconciliation',async()=>{
 const {reconcilePlacesKept,RECONCILE_RESUME_MS}=await import('../../services/business/offline-dataset-delta.mjs');
 const walk=await storedWalk(),digests=await digestsOf(walk.data,sha256Text),write=console.log,now=Date.now;let skew=0;console.log=()=>{};Date.now=()=>now()+skew;
 try{
  const who={...actor,subject:'sweep'},version=await readOfflineSourceVersion(syntheticRecordsClient(),who,'records',stamp.businessDate),before=reconcilePlacesKept();
  assert.equal((await readOfflineDatasetDelta(syntheticRecordsClient(),who,'records',{reconcile:true,sourceVersion:version,digests},{reconcileBudgetMs:-1})).resumable,true);
  assert.equal(reconcilePlacesKept(),Math.min(2,before+1));
  // An ordinary check inside the life keeps it; one after 5 minutes drops it (and every other expired place).
  const check=()=>readOfflineDatasetDelta(syntheticRecordsClient(),actor,'records',{cursor:null,need:[],sourceVersion:null,acceptChanged:true});
  skew+=RECONCILE_RESUME_MS-1000;await check();assert.ok(reconcilePlacesKept()>=1);
  skew+=1000;await check();assert.equal(reconcilePlacesKept(),0);
 }finally{console.log=write;Date.now=now}
});

// R198 (V157): payment versions come from pwa_payment_versions_v1 in one statement per batch of ids; the single function
// stays the fallback and the guard.
const paymentsCursor=()=>encodeTraversalCursor({...readTraversalCursor(null,{actor,domain:'records',...stamp,phases:19}),phase:3});
const paymentRows=chunk=>chunk.patches.filter(patch=>patch.key==='payments').flatMap(patch=>patch.value);
test('R198 a records page takes its payment versions from one batch read; a database without the function reads them singly, the same bytes',async()=>{
 const versionOf=id=>createHash('sha256').update(id).digest('hex'),calls={batch:[],single:[]};
 const client=versions=>syntheticRecordsClient({versions,onQuery:(sql,params)=>{if(sql.startsWith('SELECT id,version FROM public.pwa_payment_versions_v1'))calls.batch.push(params[0].length);if(sql.includes('pwa_payment_version_v2')&&!sql.includes('WITH ORDINALITY'))calls.single.push(params[0])}});
 // Three pages of 32 payments in one request: one batch read of the ids of all three pages (96), one guard read.
 const batched=await readOfflineDatasetChunk(client({of:versionOf,single:versionOf}),actor,'records',paymentsCursor(),{deterministicPages:3});
 assert.deepEqual(calls.batch,[96],'one statement for the pages this request may pack');assert.equal(calls.single.length,1,'one guard read of the sampled id');
 assert.equal(paymentRows(batched).length,96);assert.ok(paymentRows(batched).every(row=>row.version===versionOf(row.id)));
 // The read-ahead never passes 512 ids, whatever the request may pack.
 calls.batch.length=0;await readOfflineDatasetChunk(client({of:versionOf,single:versionOf}),actor,'records',paymentsCursor(),{budget:{pages:64,milliseconds:600000,values:1e9,bytes:1e12,hardValues:1e9,hardBytes:1e12}});
 assert.ok(calls.batch[0]<=512&&calls.batch[0]>=300,'ids read ahead: '+calls.batch[0]);assert.equal(calls.batch.length,1,'the 300 payments of the fixture in one call');
 // A database before V157 (or a role without EXECUTE): no batch call; every version comes from the single function.
 calls.batch.length=0;const old=await readOfflineDatasetChunk(syntheticRecordsClient({versions:null,onQuery:(sql,params)=>{if(sql.startsWith('SELECT id,version FROM public.pwa_payment_versions_v1'))calls.batch.push(params[0].length)}}),actor,'records',paymentsCursor(),{deterministicPages:3});
 assert.deepEqual(calls.batch,[]);assert.equal(paymentRows(old).length,96);assert.ok(paymentRows(old).every(row=>row.version==='f'.repeat(64)));
 // The reference request of the drift guard never uses the batch.
 const reference=await readOfflineDatasetChunk(client({of:versionOf,single:()=>'f'.repeat(64)}),actor,'records',paymentsCursor(),{deterministicPages:3,reference:true});
 assert.deepEqual(calls.batch,[]);assert.equal(JSON.stringify(reference.patches),JSON.stringify(old.patches));
});
test('R198 the guard: a sampled version that differs from pwa_payment_version_v2 is logged (the id only) and the request reads every version singly',async()=>{
 const lines=[],write=console.log;console.log=line=>{lines.push(line)};
 try{
  const calls={batch:0};
  const client=syntheticRecordsClient({versions:{of:()=>'0'.repeat(64),single:()=>'f'.repeat(64)},onQuery:sql=>{if(sql.startsWith('SELECT id,version FROM public.pwa_payment_versions_v1'))calls.batch++}});
  const chunk=await readOfflineDatasetChunk(client,actor,'records',paymentsCursor(),{deterministicPages:3});
  assert.equal(calls.batch,1,'no further batch read in this request after the mismatch');
  assert.ok(paymentRows(chunk).length===96&&paymentRows(chunk).every(row=>row.version==='f'.repeat(64)),'every version is the single function\'s');
  const logged=lines.map(line=>JSON.parse(line)).filter(entry=>entry.event==='offline_payment_version_mismatch');
  assert.equal(logged.length,1);assert.deepEqual(Object.keys(logged[0]).sort(),['event','id','severity']);assert.equal(logged[0].severity,'WARNING');assert.match(logged[0].id,/^pa/);
  // The next request starts again with the batch (the memo is per request).
  await readOfflineDatasetChunk(client,actor,'records',paymentsCursor(),{deterministicPages:1});assert.equal(calls.batch,2);
 }finally{console.log=write}
});
test('R198 the payment record reads its version from a provider when given one, and from pwa_payment_version_v2 otherwise',async()=>{
 const {readPaymentRecord}=await import('../../services/business/payments.mjs');const seen=[];
 const client={query:async(sql,params=[])=>{seen.push(sql);
  if(sql.includes('FROM public."Payments" p LEFT JOIN public."Borrowers" b'))return {rows:[{id:params[0],status:'Posted'}]};
  if(sql==='SELECT public.pwa_payment_version_v2($1) version')return {rows:[{version:'single'}]};
  if(sql.includes('pwa_effective_payment_plan_v2'))return {rows:[{value:null}]};
  if(sql.includes('AS present'))return {rows:[{present:true}]};
  return {rows:[]}}};
 const single=await readPaymentRecord(client,'P-1');assert.equal(single.version,'single');
 seen.length=0;const given=await readPaymentRecord(client,'P-1',{version:id=>id==='P-1'?'batched':undefined});assert.equal(given.version,'batched');assert.equal(seen.includes('SELECT public.pwa_payment_version_v2($1) version'),false,'no single read when the provider has the version');
 const missing=await readPaymentRecord(client,'P-2',{version:()=>undefined});assert.equal(missing.version,'single','a provider without this id falls back to the single read');
 assert.deepEqual(Object.keys(given),Object.keys(single),'the same fields in the same order');
});

// Chase on 813d6852: a batch call that fails at run time must not fail the request.
test('R198 a batch read that raises goes back to its savepoint, is logged once with the SQLSTATE only, and the request reads singly; the batch then pauses',async()=>{
 const {offlinePaymentVersions,PAYMENT_VERSIONS_PAUSE_MS}=await import('../../services/business/offline-dataset-chunks.mjs');
 const lines=[],write=console.log,now=Date.now;let skew=0;console.log=line=>{lines.push(line)};Date.now=()=>now()+skew;offlinePaymentVersions.pausedUntil=0;
 try{
  const steps=[],failing=code=>syntheticRecordsClient({versions:{of:()=>{throw Object.assign(Error('SYNTHETIC division by zero near SECRET VALUE'),code?{code}:{})},single:()=>'f'.repeat(64)},onQuery:sql=>{if(sql.startsWith('@'))steps.push(sql.slice(1));if(sql.startsWith('SELECT id,version FROM public.pwa_payment_versions_v1'))steps.push('batch')}});
  const chunk=await readOfflineDatasetChunk(failing('22012'),actor,'records',paymentsCursor(),{deterministicPages:3});
  assert.deepEqual(steps,['SAVEPOINT','batch','ROLLBACK TO SAVEPOINT','RELEASE SAVEPOINT'],'the transaction goes back to the savepoint and stays usable');
  assert.ok(paymentRows(chunk).length===96&&paymentRows(chunk).every(row=>row.version==='f'.repeat(64)),'every version from the single function');
  const logged=lines.map(line=>JSON.parse(line)).filter(entry=>entry.event==='offline_payment_version_batch_failed');
  assert.deepEqual(logged,[{sqlState:'22012',severity:'WARNING',event:'offline_payment_version_batch_failed'}]);assert.equal(lines.join('').includes('SYNTHETIC'),false,'no message text');
  // Paused on this instance: the next requests do not try the batch; after the pause it is tried again.
  steps.length=0;await readOfflineDatasetChunk(failing('57014'),actor,'records',paymentsCursor(),{deterministicPages:1});assert.deepEqual(steps,[]);
  skew=PAYMENT_VERSIONS_PAUSE_MS;await readOfflineDatasetChunk(failing('57014'),actor,'records',paymentsCursor(),{deterministicPages:1});assert.deepEqual(steps,['SAVEPOINT','batch','ROLLBACK TO SAVEPOINT','RELEASE SAVEPOINT']);
  assert.equal(JSON.parse(lines.at(-1)).sqlState,'57014');
  // An error without a SQLSTATE is logged with null; a cancelled read is passed on, not recovered.
  skew=3*PAYMENT_VERSIONS_PAUSE_MS;await readOfflineDatasetChunk(failing(null),actor,'records',paymentsCursor(),{deterministicPages:1});assert.equal(JSON.parse(lines.at(-1)).sqlState,null);
  skew=5*PAYMENT_VERSIONS_PAUSE_MS;await assert.rejects(readOfflineDatasetChunk(syntheticRecordsClient({versions:{of:()=>{throw Error('offline_read_cancelled')},single:()=>'f'.repeat(64)}}),actor,'records',paymentsCursor(),{deterministicPages:1}),/offline_read_cancelled/);
  // A successful batch uses the savepoint and releases it.
  steps.length=0;const ok=id=>createHash('sha256').update(id).digest('hex');
  await readOfflineDatasetChunk(syntheticRecordsClient({versions:{of:ok,single:ok},onQuery:sql=>{if(sql.startsWith('@'))steps.push(sql.slice(1))}}),actor,'records',paymentsCursor(),{deterministicPages:1});assert.deepEqual(steps,['SAVEPOINT','RELEASE SAVEPOINT']);
 }finally{console.log=write;Date.now=now;offlinePaymentVersions.pausedUntil=0}
});
test('R198 the guard samples another position of the batch on every call, one id a batch',async()=>{
 const {offlinePaymentVersions}=await import('../../services/business/offline-dataset-chunks.mjs');offlinePaymentVersions.pausedUntil=0;offlinePaymentVersions.turn=0;
 const ok=id=>createHash('sha256').update(id).digest('hex'),sampled=[];
 for(let request=0;request<5;request++){const seen=[];await readOfflineDatasetChunk(syntheticRecordsClient({versions:{of:ok,single:ok},onQuery:(sql,params)=>{if(sql==='SELECT public.pwa_payment_version_v2($1) version')seen.push(params[0])}}),actor,'records',paymentsCursor(),{deterministicPages:1});assert.equal(seen.length,1,'one id a batch');sampled.push(seen[0])}
 assert.equal(new Set(sampled).size,5,'five requests, five positions: '+sampled.join(','));
});
