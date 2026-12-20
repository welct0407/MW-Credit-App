// R226 B11: several Instagram accounts per borrower (V170) and their profile photos. The five account operations' contract,
// the version mirror, the configuration, Muse's handoff routes, the avatar and pending reads, the photo store and the
// cleanup pass. Stub pools, storage and identities; every id, name, hash and image is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {canonicalOperation} from '../../services/contracts/operation-command.mjs';
import {IG_ACCOUNT_OPERATIONS,igAccountsVersion,avatarVersionOf,normalizeIgUsername,validIgUsername,igAccountsOf} from '../../services/business/ig-accounts.mjs';
import {createIgPhotoStore,createIgPhotoCleanup,photoType,IG_PHOTO_MAX_BYTES} from '../../services/business/ig-photos.mjs';
import {createMuseHandoffHandler} from '../../services/muse/handoff.mjs';
import {createPaymentCommandHandler,isReadRoute} from '../../services/payment-command/handler.mjs';
import {createEnvironmentCommandStore} from '../../services/payment-command/store.mjs';
import {loadBusinessConfig} from '../../services/production/business-config.mjs';
import {PROJECT_ID,PROJECT_NUMBER,runUrl} from '../../services/lib/identity.mjs';
import {businessEnv} from './business-env-fixture.mjs';

const V='a'.repeat(64),REQUEST='00000000-0000-4000-8000-000000000001',ACCOUNT='11111111-2222-4333-8444-555555555555';
const PNG=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.from('synthetic-png')]);
const JPEG=Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xe0]),Buffer.from('synthetic-jpeg')]);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const operation=(name,inputs)=>({requestId:REQUEST,operation:name,targetId:'B-SYNTHETIC',expectedVersion:V,predecessorRequestId:null,inputs,receiptId:null});

// ---- Contract ---------------------------------------------------------------------------------------------------------
test('R226 the five account operations canonicalize {username} for link and {accountId} for the others; anything else is refused',()=>{
 assert.deepEqual([...IG_ACCOUNT_OPERATIONS],['borrower.ig-account-link','borrower.ig-account-unlink','borrower.ig-account-set-primary','borrower.ig-account-confirm','borrower.ig-account-reject']);
 assert.deepEqual(canonicalOperation(operation('borrower.ig-account-link',{username:'invented.one'})).inputs,{username:'invented.one'});
 for(const name of IG_ACCOUNT_OPERATIONS.slice(1))assert.deepEqual(canonicalOperation(operation(name,{accountId:ACCOUNT})).inputs,{accountId:ACCOUNT},name);
 for(const inputs of [{},{username:'Invented'},{username:'@invented'},{username:'...'},{username:'a'.repeat(31)},{username:'a b'},{username:'x',extra:1},{accountId:ACCOUNT}])
  assert.throws(()=>canonicalOperation(operation('borrower.ig-account-link',inputs)),/invalid_request/,JSON.stringify(inputs));
 for(const inputs of [{},{accountId:''},{accountId:'a/b'},{accountId:'a'.repeat(65)},{username:'x'},{accountId:ACCOUNT,extra:1}])
  assert.throws(()=>canonicalOperation(operation('borrower.ig-account-unlink',inputs)),/invalid_request/,JSON.stringify(inputs));
 assert.throws(()=>canonicalOperation(operation('borrower.ig-account-rename',{accountId:ACCOUNT})),/invalid_request/);
});
test('R226 the username rule: strip, drop leading "@", lower case; the app links only a-z, 0-9, "." and "_" (not dots only)',()=>{
 assert.equal(normalizeIgUsername('  @@Invented.One \t'),'invented.one');assert.equal(normalizeIgUsername('   '),null);assert.equal(normalizeIgUsername(null),null);
 for(const value of ['a','a_b.c','x'.repeat(30)])assert.equal(validIgUsername(value),true,value);
 for(const value of ['','.','..','A','a-b','x'.repeat(31),7])assert.equal(validIgUsername(value),false,String(value));
});
test('R226 the account list version mirrors pwa_ig_accounts_version_v1: linked by position, then pending; rejected rows do not count',()=>{
 const rows=[{id:'acc-2',username:'second',state:'linked',position:2},{id:'acc-3',username:'flagged',state:'pending',position:null},{id:'acc-1',username:'first',state:'linked',position:1},{id:'acc-4',username:'gone',state:'rejected',position:null}];
 const text='ig-accounts-v1\nacc-1:first:linked:1\nacc-2:second:linked:2\nacc-3:flagged:pending:';
 assert.equal(igAccountsVersion(rows),sha(text));assert.equal(igAccountsVersion([...rows].reverse()),sha(text),'order-independent');
 // The same vector is checked against the SQL function in scripts/database/Test-BorrowerIgAccounts.sql.
 assert.equal(igAccountsVersion(rows),'a5e81e1636b8d8ae0cfbc70bdb55b2b0f4d5cf7adfea189d85a3519d3df8985d');
 assert.equal(igAccountsVersion([]),sha('ig-accounts-v1'));
 assert.equal(avatarVersionOf('b'.repeat(64)),'b'.repeat(16));assert.equal(avatarVersionOf(null),null);assert.equal(avatarVersionOf('B'.repeat(64)),null);
 assert.deepEqual(igAccountsOf(null,'x'),{},'no fields when the accounts cannot be read');
 assert.deepEqual(igAccountsOf(new Map(),'x'),{igAccounts:[],igAccountsVersion:sha('ig-accounts-v1'),avatarVersion:null});
});

// ---- Configuration ----------------------------------------------------------------------------------------------------
const BUCKET=env=>`mw-credit-app-${env}-ig-photos-${PROJECT_NUMBER}`,PREFIX=env=>`ig-profile-photos/${env}/`;
const MUSE_EMAIL=`muse-invented@${PROJECT_ID}.iam.gserviceaccount.com`,MUSE_SUBJECT='123456789012345678901';
test('R226 configuration: the photo bucket (command only, exact names) and Muse handoff (off unless exactly "true"; then email and subject)',()=>{
 for(const environment of ['dev','prod']){
  const command=businessEnv(environment,'command'),photos={IG_PHOTO_BUCKET:BUCKET(environment),IG_PHOTO_PREFIX:PREFIX(environment)};
  const base=loadBusinessConfig(command);assert.equal(base.igPhotos,null);assert.equal(base.museHandoff,null);
  assert.deepEqual(loadBusinessConfig({...command,...photos}).igPhotos,{bucket:BUCKET(environment),prefix:PREFIX(environment)});
  const muse={...command,...photos,MUSE_HANDOFF_ENABLED:'true',MUSE_CALLER_EMAIL:MUSE_EMAIL,MUSE_CALLER_SUBJECT:MUSE_SUBJECT};
  assert.deepEqual(loadBusinessConfig(muse).museHandoff,{environment,audience:runUrl(`mw-credit-app-command-${environment}`),callerEmail:MUSE_EMAIL,callerSubject:MUSE_SUBJECT});
  assert.equal(loadBusinessConfig({...command,...photos,MUSE_HANDOFF_ENABLED:'false'}).museHandoff,null);
  const other=environment==='dev'?'prod':'dev';
  for(const bad of [{IG_PHOTO_BUCKET:BUCKET(environment)},{IG_PHOTO_PREFIX:PREFIX(environment)},{...photos,IG_PHOTO_BUCKET:BUCKET(other)},{...photos,IG_PHOTO_PREFIX:PREFIX(other)},{...photos,IG_PHOTO_PREFIX:'ig-profile-photos/'},
   {...photos,MUSE_HANDOFF_ENABLED:'yes'},{MUSE_HANDOFF_ENABLED:'true',MUSE_CALLER_EMAIL:MUSE_EMAIL,MUSE_CALLER_SUBJECT:MUSE_SUBJECT},
   {...photos,MUSE_HANDOFF_ENABLED:'true',MUSE_CALLER_SUBJECT:MUSE_SUBJECT},{...photos,MUSE_HANDOFF_ENABLED:'true',MUSE_CALLER_EMAIL:MUSE_EMAIL},
   {...photos,MUSE_HANDOFF_ENABLED:'true',MUSE_CALLER_EMAIL:'muse@other-project.iam.gserviceaccount.com',MUSE_CALLER_SUBJECT:MUSE_SUBJECT},
   {...photos,MUSE_HANDOFF_ENABLED:'true',MUSE_CALLER_EMAIL:MUSE_EMAIL,MUSE_CALLER_SUBJECT:'12345'},{...photos,MUSE_CALLER_EMAIL:MUSE_EMAIL},{...photos,MUSE_HANDOFF_ENABLED:'false',MUSE_CALLER_SUBJECT:MUSE_SUBJECT}])
   assert.throws(()=>loadBusinessConfig({...command,...bad}),/Invalid/,environment+' '+JSON.stringify(bad));
  // The read and chat services carry neither.
  for(const role of ['reader','chat'])for(const extra of [photos,{MUSE_HANDOFF_ENABLED:'true'}])assert.throws(()=>loadBusinessConfig({...businessEnv(environment,role),...extra}),/Invalid/,role);
 }
});

// ---- Photo store ------------------------------------------------------------------------------------------------------
function fakeStorage(){
 const objects=new Map(),calls=[];
 const storage={bucket:name=>({file:key=>({
  save:async(bytes,options)=>{calls.push(['save',name,key,options.metadata.contentType]);objects.set(name+'/'+key,Buffer.from(bytes));},
  download:async()=>{calls.push(['download',name,key]);if(!objects.has(name+'/'+key))throw Object.assign(Error('missing'),{code:404});return [objects.get(name+'/'+key)];},
  delete:async()=>{calls.push(['delete',name,key]);if(!objects.delete(name+'/'+key))throw Object.assign(Error('missing'),{code:404});},
 })})};
 return {storage,objects,calls};
}
test('R226 photo store: one object per account under the prefix; type by magic bytes; a missing object reads null and deletes quietly',async()=>{
 assert.equal(photoType(PNG),'image/png');assert.equal(photoType(JPEG),'image/jpeg');assert.equal(photoType(Buffer.from('GIF89a-synthetic')),null);assert.equal(photoType(Buffer.from([0xff,0xd8])),null);
 const {storage,objects,calls}=fakeStorage(),photos=createIgPhotoStore(storage,{bucket:BUCKET('dev'),prefix:PREFIX('dev')});
 await photos.put(ACCOUNT,PNG,'image/png');assert.deepEqual(calls[0],['save',BUCKET('dev'),PREFIX('dev')+ACCOUNT,'image/png']);
 assert.deepEqual(await photos.get(ACCOUNT),PNG);assert.equal(await photos.get('other-id'),null);
 await photos.delete(ACCOUNT);await photos.delete(ACCOUNT);assert.equal(objects.size,0);
 await assert.rejects(photos.put(ACCOUNT,PNG,'image/jpeg'),/Invalid Instagram photo/);await assert.rejects(photos.put(ACCOUNT,Buffer.alloc(IG_PHOTO_MAX_BYTES+1,0xff),'image/jpeg'),/Invalid Instagram photo/);
 await assert.rejects(photos.get('../x'),/Invalid Instagram account id/);
 for(const options of [{bucket:'receipts',prefix:PREFIX('dev')},{bucket:BUCKET('dev'),prefix:'other/'}])assert.throws(()=>createIgPhotoStore(storage,options),/Invalid Instagram photo store/);
});

// ---- Muse handoff -----------------------------------------------------------------------------------------------------
const POLICY={environment:'dev',audience:runUrl('mw-credit-app-command-dev'),callerEmail:MUSE_EMAIL,callerSubject:MUSE_SUBJECT};
const claims=(over={})=>({aud:POLICY.audience,iss:'https://accounts.google.com',email:MUSE_EMAIL,sub:MUSE_SUBJECT,email_verified:true,exp:Math.floor(Date.now()/1000)+300,iat:Math.floor(Date.now()/1000)-5,...over});
/** rows: account id -> {state, sha, recent}; observe: the pwa_ig_observe_v1 answer or a function. */
async function muse({policy=POLICY,rows={},observe,token=claims(),photoFails=false}={}){
 const state={sql:[],params:[],logs:[],cleanups:0,released:[],puts:[],deletes:[]};
 const pool={connect:async()=>({release:quarantine=>state.released.push(!!quarantine),query:async(sql,params)=>{state.sql.push(sql);state.params.push(params);
  if(sql.includes('pwa_ig_observe_v1')){if(typeof observe==='function')return observe(params);return {rows:[{value:observe??{updated:1,flagged:2,unchanged:0,skipped:1}}]};}
  if(sql.includes('FOR UPDATE')){const row=rows[params[0]];return {rows:row?[{state:row.state,sha:row.sha??null,recent:row.recent??false}]:[]};}
  return {rows:[]};}})};
 const photos={put:async(id,bytes,type)=>{if(photoFails)throw Error('storage down');state.puts.push([id,sha(bytes),type]);},delete:async id=>{state.deletes.push(id);},get:async()=>null};
 const handler=createMuseHandoffHandler({next:(_req,res)=>{res.writeHead(299);res.end('next');},policy,pool,guardConnection:async()=>{},photos,cleanup:async()=>{state.cleanups++;},
  verifyOidc:async(raw,audience)=>{state.audience=audience;if(raw!=='synthetic-token')throw Error('bad token');return typeof token==='function'?token():token;},completionLogger:record=>state.logs.push(record)});
 const server=createServer((req,res)=>void handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const call=async(method,path,{body,headers={},auth='synthetic-token'}={})=>{const response=await fetch(origin+path,{method,headers:{...(auth?{Authorization:'Bearer '+auth}:{}),...headers},...(body===undefined?{}:{body})});
  const text=await response.text();return {status:response.status,body:response.headers.get('content-type')==='application/json'?JSON.parse(text):text,requestId:response.headers.get('x-request-id')};};
 return {state,call,close:()=>new Promise(resolve=>server.close(resolve))};
}
const OBS={igsid:'17841400000000001',username:'invented.one',groupUrl:'https://www.instagram.com/direct/t/100000000000001/',observedAt:'2026-12-20T03:04:05Z'};
const json=value=>({body:JSON.stringify(value),headers:{'Content-Type':'application/json'}});
const photo=(bytes,over={})=>({body:bytes,headers:{'Content-Type':'image/png','X-Content-SHA256':sha(bytes),...over}});
const PHOTO=`/internal/muse/ig-accounts/${ACCOUNT}/photo`;

test('R226 Muse routes: off answers 404 on every /internal/muse/ path before any check; other paths pass through',async()=>{
 const f=await muse({policy:null});
 try{
  for(const [method,path] of [['POST','/internal/muse/ig-accounts'],['PUT',PHOTO],['DELETE',PHOTO],['GET','/internal/muse/anything']])assert.deepEqual(await f.call(method,path,{auth:null}).then(r=>[r.status,r.body]),[404,{error:'not_found'}],method+' '+path);
  assert.equal((await f.call('GET','/api/dashboard')).status,299);assert.deepEqual(f.state.sql,[]);
 }finally{await f.close();}
});
test('R226 Muse routes: exactly Muse\'s account, a Google token for the command service, verified email; unknown routes 404',async()=>{
 for(const over of [{email:'someone@example.invalid'},{sub:'999999999999999999999'},{aud:'https://elsewhere.invalid'},{email_verified:false},{iss:'https://evil.invalid'},{exp:Math.floor(Date.now()/1000)-1},{iat:Math.floor(Date.now()/1000)+600}]){
  const f=await muse({token:claims(over)});
  try{assert.deepEqual(await f.call('POST','/internal/muse/ig-accounts',json({observations:[OBS]})).then(r=>[r.status,r.body]),[401,{error:'unauthorized'}],JSON.stringify(over));assert.deepEqual(f.state.sql,[]);}
  finally{await f.close();}
 }
 const f=await muse();
 try{
  assert.equal((await f.call('POST','/internal/muse/ig-accounts',{...json({observations:[]}),auth:'other-token'})).status,401);assert.equal((await f.call('POST','/internal/muse/ig-accounts',{...json({observations:[]}),auth:null})).status,401);
  f.state.audience=undefined;
  for(const [method,path] of [['GET','/internal/muse/ig-accounts'],['PUT','/internal/muse/ig-accounts'],['POST',PHOTO],['GET',PHOTO],['PUT','/internal/muse/ig-accounts/a.b/photo'],['PUT','/internal/muse/other']])
   assert.equal((await f.call(method,path)).status,404,method+' '+path);
  assert.equal(f.state.audience,undefined,'a refused route never verifies a token');
  await f.call('POST','/internal/muse/ig-accounts',json({observations:[]}));assert.equal(f.state.audience,POLICY.audience);
  const log=f.state.logs.at(-1);assert.deepEqual(Object.keys(log),['event','requestId','route','method','status','outcome','durationMs']);assert.equal(log.event,'muse_request');assert.equal(log.outcome,'observed');
  assert.doesNotMatch(JSON.stringify(f.state.logs),/invented|instagram|synthetic-token/,'no username, group or token in the logs');
 }finally{await f.close();}
});
test('R226 Muse observations: body exactly {observations}, at most 500; the counts of pwa_ig_observe_v1; 22023 is 400',async()=>{
 const f=await muse();
 try{
  assert.deepEqual(await f.call('POST','/internal/muse/ig-accounts',json({observations:[OBS]})).then(r=>[r.status,r.body]),[200,{updated:1,flagged:2,unchanged:0,skipped:1}]);
  assert.deepEqual(JSON.parse(f.state.params[f.state.sql.findIndex(sql=>sql.includes('pwa_ig_observe_v1'))][0]),[OBS]);assert.equal(f.state.cleanups,1,'one cleanup pass per call');
  const before=f.state.sql.length;
  for(const body of [{},{observations:{}},{observations:[],extra:1},[],{observations:Array(501).fill(OBS)}])assert.equal((await f.call('POST','/internal/muse/ig-accounts',json(body))).status,400,JSON.stringify(body).slice(0,40));
  assert.equal((await f.call('POST','/internal/muse/ig-accounts',{body:'{"observations":[]}',headers:{'Content-Type':'text/plain'}})).status,400);
  assert.equal((await f.call('POST','/internal/muse/ig-accounts',{body:'{',headers:{'Content-Type':'application/json'}})).status,400);
  assert.equal((await f.call('POST','/internal/muse/ig-accounts',{body:'x'.repeat(1048577),headers:{'Content-Type':'application/json'}})).status,413);
  assert.equal(f.state.sql.length,before,'no refused body reached the database');
 }finally{await f.close();}
 const refused=await muse({observe:()=>{throw Object.assign(Error('invalid_request'),{code:'22023'})}});
 try{assert.deepEqual(await refused.call('POST','/internal/muse/ig-accounts',json({observations:[{...OBS,igsid:'x'}]})).then(r=>[r.status,r.body]),[400,{error:'invalid_request'}]);assert.ok(refused.state.sql.includes('ROLLBACK'));}
 finally{await refused.close();}
 const down=await muse({observe:()=>{throw Object.assign(Error('down'),{code:'57P01'})}});
 try{assert.deepEqual(await down.call('POST','/internal/muse/ig-accounts',json({observations:[OBS]})).then(r=>[r.status,r.body]),[503,{error:'muse_unavailable'}]);}finally{await down.close();}
});
test('R226 Muse photo: JPEG or PNG by magic bytes, at most 512 KB, the declared digest, a linked account only; the same digest is a no-op',async()=>{
 const f=await muse({rows:{[ACCOUNT]:{state:'linked',sha:null},'pending-1':{state:'pending'},'removing-1':{state:'removing',sha:'c'.repeat(64)}}});
 try{
  assert.deepEqual(await f.call('PUT',PHOTO,photo(PNG)).then(r=>[r.status,r.body]),[200,{status:'stored'}]);
  assert.deepEqual(f.state.puts,[[ACCOUNT,sha(PNG),'image/png']]);
  const update=f.state.sql.findIndex(sql=>sql.startsWith('UPDATE public.borrower_ig_accounts SET photo_sha256=$2'));assert.deepEqual(f.state.params[update],[ACCOUNT,sha(PNG),'image/png',PNG.length]);
  assert.ok(f.state.sql.indexOf('COMMIT')>update,'the row is updated in the transaction that locked it');
  assert.deepEqual(await f.call('PUT',PHOTO,photo(JPEG,{'Content-Type':'application/octet-stream'})).then(r=>[r.status,r.body]),[200,{status:'stored'}]);
  const sql=f.state.sql.length;
  for(const [request,status,error] of [[photo(Buffer.from('GIF89a-synthetic-gif')),415,'unsupported_photo'],[photo(PNG,{'Content-Type':'image/jpeg'}),415,'unsupported_photo'],[photo(PNG,{'Content-Type':'image/gif'}),415,'unsupported_photo'],
   [photo(PNG,{'X-Content-SHA256':sha(JPEG)}),400,'hash_mismatch'],[photo(PNG,{'X-Content-SHA256':'ABC'}),400,'invalid_request'],[{body:PNG,headers:{'Content-Type':'image/png'}},400,'invalid_request'],
   [photo(Buffer.concat([PNG,Buffer.alloc(IG_PHOTO_MAX_BYTES)])),413,'body_too_large']])
   assert.deepEqual(await f.call('PUT',PHOTO,request).then(r=>[r.status,r.body]),[status,{error}],error);
  assert.equal(f.state.sql.length,sql,'no refused photo reached the database');
  assert.deepEqual(await f.call('PUT','/internal/muse/ig-accounts/pending-1/photo',photo(PNG)).then(r=>[r.status,r.body]),[409,{error:'not_linked'}]);
  assert.deepEqual(await f.call('PUT','/internal/muse/ig-accounts/removing-1/photo',photo(PNG)).then(r=>[r.status,r.body]),[409,{error:'not_linked'}]);
  assert.deepEqual(await f.call('PUT','/internal/muse/ig-accounts/unknown-1/photo',photo(PNG)).then(r=>[r.status,r.body]),[404,{error:'unknown_account'}]);
  assert.equal(f.state.puts.length,2,'nothing stored for a pending, removing or unknown account');
 }finally{await f.close();}
 const same=await muse({rows:{[ACCOUNT]:{state:'linked',sha:sha(PNG),recent:true}}});
 try{assert.deepEqual(await same.call('PUT',PHOTO,photo(PNG)).then(r=>[r.status,r.body]),[200,{status:'unchanged'}]);assert.deepEqual(same.state.puts,[]);assert.equal(same.state.sql.some(sql=>sql.startsWith('UPDATE')),false);}
 finally{await same.close();}
 const stale=await muse({rows:{[ACCOUNT]:{state:'linked',sha:sha(PNG),recent:false}}});
 try{assert.deepEqual(await stale.call('PUT',PHOTO,photo(PNG)).then(r=>[r.status,r.body]),[200,{status:'refreshed'}],'rewritten so the object is never older than its row says');assert.equal(stale.state.puts.length,1);}
 finally{await stale.close();}
 const down=await muse({rows:{[ACCOUNT]:{state:'linked'}},photoFails:true});
 try{assert.deepEqual(await down.call('PUT',PHOTO,photo(PNG)).then(r=>[r.status,r.body]),[503,{error:'muse_unavailable'}]);assert.equal(down.state.sql.some(sql=>sql.startsWith('UPDATE')),false);assert.ok(down.state.sql.includes('ROLLBACK'));}
 finally{await down.close();}
});
test('R226 Muse photo delete: the object, then the photo columns (linked) or the row (removing); none is 200 absent',async()=>{
 const f=await muse({rows:{[ACCOUNT]:{state:'linked',sha:'c'.repeat(64)},'removing-1':{state:'removing',sha:'d'.repeat(64)},'plain-1':{state:'linked'}}});
 try{
  assert.deepEqual(await f.call('DELETE',PHOTO).then(r=>[r.status,r.body]),[200,{status:'deleted'}]);
  assert.ok(f.state.sql.some(sql=>sql.startsWith('UPDATE public.borrower_ig_accounts SET photo_sha256=NULL')));
  assert.deepEqual(await f.call('DELETE','/internal/muse/ig-accounts/removing-1/photo').then(r=>[r.status,r.body]),[200,{status:'deleted'}]);
  assert.ok(f.state.sql.some(sql=>sql.startsWith("DELETE FROM public.borrower_ig_accounts WHERE id=$1 AND state='removing'")));
  assert.deepEqual(f.state.deletes,[ACCOUNT,'removing-1']);
  assert.deepEqual(await f.call('DELETE','/internal/muse/ig-accounts/plain-1/photo').then(r=>[r.status,r.body]),[200,{status:'absent'}]);
  assert.deepEqual(await f.call('DELETE','/internal/muse/ig-accounts/unknown-1/photo').then(r=>[r.status,r.body]),[404,{error:'unknown_account'}]);
  assert.equal(f.state.deletes.length,2);
 }finally{await f.close();}
});

// ---- Cleanup ----------------------------------------------------------------------------------------------------------
test('R226 cleanup: removing rows and photos not refreshed for 30 days, one row at a time under SKIP LOCKED, the object first',async()=>{
 const rows={'r-1':{state:'removing',due:true},'s-1':{state:'linked',due:true},'f-1':{state:'linked',due:false}},log=[],deleted=[];let failOn=null;
 const pool={connect:async()=>({release(){},query:async(sql,params)=>{log.push(sql);
  if(sql.includes('ORDER BY t.photo_fetched_at'))return {rows:Object.keys(rows).map(id=>({id}))};
  if(sql.includes('FOR UPDATE SKIP LOCKED')){const row=rows[params[0]];return {rows:row?[{state:row.state,due:row.due}]:[]};}
  return {rows:[]};}})};
 const cleanup=createIgPhotoCleanup({pool,guardConnection:async()=>{},photos:{delete:async id=>{if(id===failOn)throw Error('storage down');deleted.push(id);}},log:()=>{}});
 assert.deepEqual(await cleanup(),{deleted:1,cleared:1,failed:0});assert.deepEqual(deleted,['r-1','s-1']);
 assert.match(log.find(sql=>sql.includes('ORDER BY t.photo_fetched_at')),/t\.state='removing' OR t\.photo_fetched_at<clock_timestamp\(\)-interval '30 days'/);
 assert.ok(log.some(sql=>sql.startsWith("DELETE FROM public.borrower_ig_accounts WHERE id=$1 AND state='removing'")));
 assert.ok(log.some(sql=>sql.startsWith('UPDATE public.borrower_ig_accounts SET photo_sha256=NULL')));
 failOn='r-1';deleted.length=0;assert.deepEqual(await cleanup(),{deleted:0,cleared:1,failed:1},'a failed object deletion leaves its row for the next pass');
 assert.deepEqual(await cleanup({deadline:Date.now()-1}),{deleted:0,cleared:0,failed:0});
});

// ---- Avatar and pending reads -----------------------------------------------------------------------------------------
const ACTOR={issuer:'https://securetoken.google.com/synthetic',subject:'subject-1',partnerId:'partner-1',loginEmail:'member@example.invalid'};
async function reader({row,bytes=PNG,pending,photos=true}={}){
 const state={sql:[],gets:[],revocation:[],sweeps:0};
 const pool={connect:async()=>({release(){},query:async sql=>{state.sql.push(sql);
  if(sql.includes('AS ready'))return {rows:[{ready:true}]};
  if(sql.includes('t.position=1 AND t.photo_sha256 IS NOT NULL'))return {rows:row===undefined?[{id:ACCOUNT,sha:sha(PNG),mimeType:'image/png'}]:row?[row]:[]};
  if(sql.includes("WHERE t.state='pending'"))return {rows:pending??[]};
  return {rows:[{}]};}})};
 const store=createEnvironmentCommandStore({pool,guardConnection:async()=>{},principalAllowed:()=>true,resolveActor:async()=>ACTOR,actorIssuer:ACTOR.issuer,
  igPhotos:photos?{get:async id=>{state.gets.push(id);return bytes;}}:null,photoCleanup:async()=>{state.sweeps++;}});
 const handler=createPaymentCommandHandler({origins:['http://127.0.0.1:9'],store,verifyPrincipal:async(_header,options)=>{state.revocation.push(options?.checkRevoked!==false);return {ok:true,subject:ACTOR.subject,email:ACTOR.loginEmail};}});
 const server=createServer((req,res)=>void handler(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const call=async(path,method='GET')=>{const response=await fetch(origin+path,{method,headers:{Authorization:'Bearer synthetic'}});const type=response.headers.get('content-type');
  return {status:response.status,type,cache:response.headers.get('cache-control'),nosniff:response.headers.get('x-content-type-options'),body:type?.startsWith('image/')?Buffer.from(await response.arrayBuffer()):await response.json()};};
 return {state,call,close:()=>new Promise(resolve=>server.close(resolve))};
}
const AVATAR=`/api/borrowers/B-SYNTHETIC/avatar?v=${sha(PNG).slice(0,16)}`;
test('R226 avatar: the primary\'s photo for its current version, private and revalidated (no-cache), checked against its digest; otherwise 404',async()=>{
 const f=await reader();
 try{
  const ok=await f.call(AVATAR);assert.equal(ok.status,200);assert.equal(ok.type,'image/png');assert.equal(ok.cache,'private, no-cache');assert.equal(ok.nosniff,'nosniff');assert.deepEqual(ok.body,PNG);
  assert.deepEqual(f.state.gets,[ACCOUNT]);assert.deepEqual(f.state.revocation,[false],'a read: no revocation round trip');
  assert.equal(f.state.sql.filter(sql=>sql.startsWith('BEGIN')).length,2,'the row and digest again after the download');
  assert.deepEqual(await f.call(`/api/borrowers/B-SYNTHETIC/avatar?v=${'0'.repeat(16)}`).then(r=>[r.status,r.body]),[404,{ok:false,code:'not_found'}],'an earlier version');
  for(const path of ['/api/borrowers/B-SYNTHETIC/avatar','/api/borrowers/B-SYNTHETIC/avatar?v=xyz','/api/borrowers/B-SYNTHETIC/avatar?v=1&v=2',`${AVATAR}&size=2`])assert.equal((await f.call(path)).status,400,path);
  for(const method of ['POST','DELETE'])assert.equal((await f.call(AVATAR,method)).status,405,method);
 }finally{await f.close();}
 for(const options of [{row:null},{bytes:JPEG},{bytes:null},{row:{id:ACCOUNT,sha:sha(PNG),mimeType:'image/gif'}}]){
  const g=await reader(options);try{assert.deepEqual(await g.call(AVATAR).then(r=>[r.status,r.body]),[404,{ok:false,code:'not_found'}],JSON.stringify(Object.keys(options)));}finally{await g.close();}
 }
 const none=await reader({photos:false});try{assert.equal((await none.call(AVATAR)).status,503);}finally{await none.close();}
 assert.equal(isReadRoute({operation:'borrower_avatar'},'GET'),true);assert.equal(isReadRoute({operation:'ig_accounts_pending'},'GET'),true);
});
test('R226 pending accounts: the flagged accounts with a count and the borrower\'s avatarVersion; no query string; GET only',async()=>{
 const item={id:ACCOUNT,borrowerId:'B-SYNTHETIC',username:'invented.two',borrowerName:'สมชาย',borrowerDescription:'Invented',firstSeenAt:'2026-12-19T01:02:03.000Z',lastSeenAt:'2026-12-20T01:02:03.000Z'};
 const f=await reader({pending:[{...item,total:'3',photoSha256:'ab'.repeat(32)},{...item,id:'22222222-2222-4333-8444-555555555555',total:'3',photoSha256:null}]});
 try{
  assert.deepEqual(await f.call('/api/ig-accounts/pending').then(r=>[r.status,r.body]),[200,{ok:true,count:3,items:[{...item,avatarVersion:'ab'.repeat(8)},{...item,id:'22222222-2222-4333-8444-555555555555',avatarVersion:null}]}]);
  assert.equal((await f.call('/api/ig-accounts/pending?all=1')).status,400);assert.equal((await f.call('/api/ig-accounts/pending','POST')).status,405);
 }finally{await f.close();}
});

// B11 follow-up (orchestrator, departure 3): the PWA reduces a pasted profile link or "@name" to the username before it
// validates and sends (the borrower form and Add Account); anything else is left for the server to refuse.
test('PWA igUsernameFromInput: profile links and a leading @ become the username; anything else is unchanged',()=>{
 const source=ts.transpileModule(readFileSync(new URL('../../apps/pwa/src/ig-accounts.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};runInNewContext(source,{exports,require:()=>({})});
 const {igUsernameFromInput:from,normalizeIgUsername:pwaNormalize}=exports;
 for(const [input,name] of [['https://www.instagram.com/invented.one/','invented.one'],['http://instagram.com/invented_one','invented_one'],['instagram.com/invented.one','invented.one'],
  ['www.instagram.com/invented.one?igsh=SYNTHETIC','invented.one'],['https://m.instagram.com/Invented.One/#top','Invented.One'],['  HTTPS://WWW.INSTAGRAM.COM/invented.one/?a=1#b  ','invented.one'],
  ['@invented.one','invented.one'],[' @@invented.one ','invented.one'],['https://www.instagram.com/@invented.one/','invented.one']])assert.equal(from(input),name,input);
 // Not a profile link: unchanged (the server refuses an invalid one with the invalid-username message).
 for(const input of ['invented.one','Not Valid!','https://www.instagram.com/invented.one/reels/','https://www.instagram.com/','https://instagram.com.invalid/invented','https://l.instagram.com/invented','ftp://instagram.com/invented','https://www.instagram.com/direct/t/1/',' plain '])assert.equal(from(input),input,input);
 assert.equal(pwaNormalize(' https://www.instagram.com/Invented.One/ '),'invented.one');assert.equal(pwaNormalize('  @@Invented.One \t'),'invented.one');assert.equal(pwaNormalize('Not Valid!'),'not valid!');
});
