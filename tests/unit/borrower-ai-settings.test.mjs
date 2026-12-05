import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import * as patchModule from '../../services/lib/offline-dataset-digest.mjs';
import {canonicalBorrowerFields} from '../../services/business/borrowers.mjs';
const {aiSettingsGroups,filterAiSettingsRows,pendingByBorrower,shownFlag,aiFlagCommand,conflictCode,BORROWER_CORE_FIELDS,AI_FLAGS}=await import('../../apps/pwa/src/borrower-ai-settings.ts');

// R210 (owner request; Archie D3, D4): Borrowers > AI settings. The local read lists the Borrowers list rows (same groups,
// order and hidden rule) joined with their records; a toggle is borrower.update with the eleven fields and only that flag.
const source=ts.transpileModule(readFileSync(new URL('../../apps/pwa/src/offline-dataset.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const sandbox={exports:{},require:name=>name==='./dataset-patch'?patchModule:name==='./client-events'?{recordClientEvent:()=>{}}:{activitySnapshot:()=>0,subscribeActivity:()=>()=>{}},window:new EventTarget(),document:new EventTarget(),navigator:{onLine:true},setTimeout,clearTimeout,URL,structuredClone,Intl,CustomEvent,Event,AbortController,TextEncoder,crypto:globalThis.crypto};
runInNewContext(source,sandbox);
const v=c=>c.repeat(64);
const core={name:null,description:null,communicationName:null,instagramUsername:null,city:null,workingLocation:null,address:null,hidden:false,referrerId:null,preferredReceivingAccountId:null,note:null};
const record=(id,extra={})=>({...core,id,name:'Name '+id,version:v('a'),aiCollectionEnabled:true,aiMessagesEnabled:false,igGroupUrl:'https://example.invalid/'+id,...extra});
// The Borrowers list already leaves hidden borrowers out (the server's list and the bundle's borrowerList).
const borrowerList=[
 {id:'I-2',name:'Inactive two',borrowerDisplayName:'Inactive two - English',hasActiveLoan:false,createdDate:'2026-10-05'},
 {id:'U-1',name:'Unknown one',hasActiveLoan:null,createdDate:null},
 {id:'A-2',name:'Active two',hasActiveLoan:true,createdDate:null},
 {id:'A-1',name:'Active one',hasActiveLoan:true,createdDate:'2026-10-02'},
 {id:'I-1',name:'Inactive one',hasActiveLoan:false,createdDate:'2026-10-01'},
 {id:'A-0',name:'Active zero',hasActiveLoan:true,createdDate:'2026-10-02'},
];
const borrowers=['I-2','U-1','A-2','A-1','I-1','A-0','H-1'].map(id=>record(id,id==='H-1'?{hidden:true}:id==='A-1'?{instagramUsername:'insta.one'}:{}));
delete borrowers.find(row=>row.id==='U-1').aiMessagesEnabled;// a record read before V161
const bundle={schemaVersion:1,complete:true,domain:'records',asOf:'2026-12-05T01:00:00.000Z',businessDate:'2026-12-05',data:{borrowerList,borrowers}};
const access={origin:'https://command.synthetic.invalid',offline:{environment:'synthetic',syncAuthorized:async()=>true,readDataset:async()=>structuredClone(bundle)}};
const read=async path=>{const value=await sandbox.exports.readOfflineDataset(access,path);return value==null?value:JSON.parse(JSON.stringify(value))};

test('R210 the AI settings read has the Borrowers list rows, groups and order, each joined with its record',async()=>{
 const list=await read('/api/borrowers?limit=100'),settings=await read(sandbox.exports.BORROWER_AI_SETTINGS_PATH);
 assert.equal(sandbox.exports.BORROWER_AI_SETTINGS_PATH,'/local/borrower-ai-settings');
 assert.deepEqual(settings.items.map(row=>row.id),list.items.map(row=>row.id),'the same rows in the same order as the Borrowers list');
 assert.deepEqual(settings.items.map(row=>row.id),['A-0','A-1','A-2','I-1','I-2','U-1']);
 assert.equal(settings.items.some(row=>row.id==='H-1'),false,'a hidden borrower is not listed');
 assert.equal(settings.items.find(row=>row.id==='I-2').name,'Inactive two - English','the list display name');
 assert.equal(settings.items.find(row=>row.id==='A-1').record.instagramUsername,'insta.one');
 assert.equal(Object.hasOwn(settings.items.find(row=>row.id==='U-1').record,'aiMessagesEnabled'),false);
 assert.deepEqual(aiSettingsGroups(settings.items).map(group=>[group.key,group.rows.map(row=>row.id)]),[['active',['A-0','A-1','A-2']],['inactive',['I-1','I-2']],['unknown',['U-1']]]);
 assert.deepEqual(aiSettingsGroups(settings.items.filter(row=>row.hasActiveLoan!==false)).map(group=>group.key),['active','unknown'],'an empty group is left out');
 const missing=await sandbox.exports.readOfflineDataset({...access,offline:{...access.offline,readDataset:async()=>({...structuredClone(bundle),data:{borrowerList,borrowers:[]}})}},sandbox.exports.BORROWER_AI_SETTINGS_PATH);
 assert.equal(missing.items.every(row=>row.record===null),true,'a row whose record is missing keeps record null');
 assert.equal(await sandbox.exports.readOfflineDataset({...access,offline:{...access.offline,readDataset:async()=>({...structuredClone(bundle),complete:false})}},sandbox.exports.BORROWER_AI_SETTINGS_PATH),null,'no complete bundle, no rows');
});

test('R210 the local search matches every word over the name, the record name and description, and the Instagram username',async()=>{
 const rows=(await read(sandbox.exports.BORROWER_AI_SETTINGS_PATH)).items;
 assert.deepEqual(filterAiSettingsRows(rows,'').map(row=>row.id),rows.map(row=>row.id));
 assert.deepEqual(filterAiSettingsRows(rows,'  INACTIVE   two ').map(row=>row.id),['I-2']);
 assert.deepEqual(filterAiSettingsRows(rows,'insta.one').map(row=>row.id),['A-1']);
 assert.deepEqual(filterAiSettingsRows(rows,'english').map(row=>row.id),['I-2']);
 assert.deepEqual(filterAiSettingsRows(rows,'nothing like this'),[]);
});

const saved=(requestId,targetId,inputs,{savedAt=1,sync,domain='borrower',aiSettings=true,operation='borrower.update'}={})=>({key:'pending:'+requestId,savedAt,value:{domain,aiSettings,command:{requestId,operation,targetId,inputs}},...(sync?{sync}:{})});
test('R210 saved borrower changes lock their row; the latest change not refused overlays the flag it carries',()=>{
 const rows=[
  saved('r3','A-1',{...core,aiMessagesEnabled:true},{savedAt:3,sync:{state:'queued',attempted:false}}),
  saved('r1','A-1',{...core,aiCollectionEnabled:false},{savedAt:1,sync:{state:'blocked',attempted:true,code:'source_conflict',outcome:{kind:'conflict'}}}),
  saved('r2','A-1',{...core,aiMessagesEnabled:false},{savedAt:2,sync:{state:'queued',attempted:true}}),
  saved('n1','A-2',{...core,note:'note'},{aiSettings:false,sync:{state:'syncing',attempted:true}}),
  saved('p1','A-0',{},{domain:'payment'}),
 ];
 const map=pendingByBorrower(rows);
 assert.deepEqual([...map.keys()].sort(),['A-1','A-2'],'only borrower commands, by target');
 assert.deepEqual(map.get('A-1').map(entry=>[entry.requestId,entry.state,entry.fromPage]),[['r1','blocked',true],['r2','unknown',true],['r3','queued',true]],'oldest first; sent and not settled is an unknown outcome');
 assert.equal(map.get('A-1')[0].code,'source_conflict');assert.deepEqual(map.get('A-1')[0].flags,{aiCollectionEnabled:false});
 assert.deepEqual(map.get('A-2').map(entry=>[entry.state,entry.fromPage]),[['queued',false]],'a change being sent waits; another page’s change locks the row too');
 const base=record('A-1');
 assert.equal(shownFlag(base,map.get('A-1'),'aiMessagesEnabled'),true,'the latest saved value');
 assert.equal(shownFlag(base,map.get('A-1'),'aiCollectionEnabled'),true,'a refused change does not overlay');
 assert.equal(shownFlag(base,undefined,'aiMessagesEnabled'),false);
 const old=record('U-1');delete old.aiMessagesEnabled;assert.equal(shownFlag(old,undefined,'aiMessagesEnabled'),undefined,'a record without the key offers no switch');
 assert.equal(shownFlag(null,undefined,'aiCollectionEnabled'),undefined);
 assert.equal(pendingByBorrower(undefined).size,0);
});

test('R210 a toggle is borrower.update with the eleven fields as read, only that flag and the record version',()=>{
 assert.deepEqual(AI_FLAGS,['aiCollectionEnabled','aiMessagesEnabled']);
 const source=record('A-1',{name:'Synthetic ไทย',note:'kept',referralRebateRate:15,referralRebateCap:1500,igGroupInviteLink:'https://example.invalid/invite',version:v('b')});
 for(const flag of AI_FLAGS)for(const value of [true,false]){
  const command=aiFlagCommand(source,flag,value,'7c7ae274-c4e9-44e9-bff4-900c3bf37c9b');
  assert.deepEqual(command,{requestId:'7c7ae274-c4e9-44e9-bff4-900c3bf37c9b',operation:'borrower.update',targetId:'A-1',expectedVersion:v('b'),predecessorRequestId:null,inputs:{...Object.fromEntries(BORROWER_CORE_FIELDS.map(key=>[key,source[key]])),[flag]:value},receiptId:null});
  assert.deepEqual(Object.keys(command.inputs),[...BORROWER_CORE_FIELDS,flag]);
  // The service accepts it as is: canonical order, the optional flag last, no other optional input (the server keeps them).
  const canonical=canonicalBorrowerFields(command.inputs);assert.equal(canonical[flag],value);
  for(const other of ['referralRebateRate','referralRebateCap','igGroupUrl','igGroupInviteLink',...AI_FLAGS.filter(key=>key!==flag)])assert.equal(Object.hasOwn(canonical,other),false,other);
 }
 const partial={id:'A-9',version:v('c'),name:'Only a name',aiMessagesEnabled:true};
 assert.deepEqual(aiFlagCommand(partial,'aiMessagesEnabled',false,'r').inputs,{...core,name:'Only a name',hidden:null,aiMessagesEnabled:false},'a missing field is sent as null (the server compares the version)');
 const old=record('U-1');delete old.aiMessagesEnabled;
 assert.throws(()=>aiFlagCommand(old,'aiMessagesEnabled',true,'r'),/Record unavailable/,'never sends a flag the record does not carry');
 for(const bad of [null,{...source,version:'short'},{...source,id:7}])assert.throws(()=>aiFlagCommand(bad,'aiCollectionEnabled',true,'r'),/Record unavailable/);
 assert.equal(conflictCode('source_conflict'),true);assert.equal(conflictCode('record_conflict'),true);assert.equal(conflictCode('invalid_request'),false);assert.equal(conflictCode(undefined),false);
});
