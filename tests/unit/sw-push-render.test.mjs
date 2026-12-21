import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';
// R080: a v2 push shows its own title and body; v1, malformed or out-of-bounds text shows the neutral fallback.
// The worker source runs unmodified in a stub scope (same harness as sw-notification-click.test.mjs).
const source=readFileSync(new URL('../../apps/pwa/pwa/sw.js',import.meta.url),'utf8');
const eventId='00000000-0000-4000-8000-000000000001',origin='https://app.example.test';
const fallback={title:'MW Credit',body:'New activity · มีรายการใหม่'};
function load(shown,navigator){
 const listeners={};const self={location:{origin},addEventListener:(type,fn)=>{listeners[type]=fn},clients:{},registration:{showNotification:async(title,options)=>{shown.push({title,...options})}},...(navigator?{navigator}:{})};
 vm.runInNewContext(source,{self,URL,MessageChannel,Response,TextDecoder,caches:{},fetch:()=>{throw Error('unused')},setTimeout,clearTimeout});
 return listeners.push;
}
async function push(data){const shown=[];let work;load(shown)({data:data===undefined?undefined:{json:()=>typeof data==='string'?JSON.parse(data):data},waitUntil:promise=>{work=promise}});await work;return shown;}
// R232 B1: the notification carries the app icon (precached), so a Windows toast shows the new logo; no Android badge image.
const shape=(title,body)=>[{title,body,tag:'mw-credit-'+eventId,icon:'/icons/icon-192.png',data:{eventId}}];
test('a v2 push shows the event title and body with the unchanged tag and event id',async()=>{
 const shown=await push({v:2,eventId,title:'รับชำระแล้ว ฿5,000',body:'สมชาย ใจดี',url:'/?notification='+eventId,tag:'mw-credit-'+eventId});
 assert.deepEqual(JSON.parse(JSON.stringify(shown)),shape('รับชำระแล้ว ฿5,000','สมชาย ใจดี'));
});
test('v1, missing or out-of-bounds text uses the neutral fallback, never the old update wording',async()=>{
 for(const payload of [
  {v:1,eventId,title:'MW Credit',body:'An update is available.'},
  {v:2,eventId},{v:2,eventId,title:'Payment received'},{v:2,eventId,title:'Payment received',body:null},{v:2,eventId,title:'',body:'x'},{v:2,eventId,title:'',body:''},
  {v:2,eventId,title:'x'.repeat(61),body:'x'},{v:2,eventId,title:'x',body:'x'.repeat(201)},{v:2,eventId,title:['x'],body:'x'}]){
  const shown=JSON.parse(JSON.stringify(await push(payload)));assert.deepEqual(shown,shape(fallback.title,fallback.body),JSON.stringify(payload));assert.doesNotMatch(JSON.stringify(shown),/update/i);
 }
 assert.deepEqual(JSON.parse(JSON.stringify(await push({v:2,eventId,title:'x'.repeat(60),body:'y'.repeat(200)}))),shape('x'.repeat(60),'y'.repeat(200)),'bounds are inclusive');
});
test('unknown versions, invalid event ids and unparsable data show nothing',async()=>{
 for(const payload of [{v:3,eventId,title:'t',body:'b'},{v:2,eventId:'not-an-id',title:'t',body:'b'},{v:'2',eventId,title:'t',body:'b'},null])assert.deepEqual(await push(payload),[],JSON.stringify(payload));
 assert.deepEqual(await push(undefined),[]);
 const shown=[];let work;load(shown)({data:{json:()=>{throw SyntaxError('bad')}},waitUntil:promise=>{work=promise}});await work;assert.deepEqual(shown,[]);
});
test('R081: a v2 push with an empty body shows the title alone (English recipient without an English name)',async()=>{
 assert.deepEqual(JSON.parse(JSON.stringify(await push({v:2,eventId,title:'Payment received ฿1,000',body:''}))),shape('Payment received ฿1,000',''));
 assert.deepEqual(JSON.parse(JSON.stringify(await push({v:1,eventId,title:'Payment received ฿1,000',body:''}))),shape('MW Credit','New activity · มีรายการใหม่'),'v1 still falls back');
});

// R228 B1: a v2 push may carry the Review count for the closed app's icon badge (0 clears it). Only an integer from 0 to 99
// where the Badging API exists; anything else leaves the badge alone; a refusal never stops the notification; v1 unchanged.
function badgeNavigator({refuse=false,throws=false,noClear=false}={}){
 const calls=[];
 return{calls,navigator:{setAppBadge(value){calls.push(['set',value]);if(throws)throw Error('sync failure');return refuse?Promise.reject(new Error('NotAllowedError')):Promise.resolve()},
  ...(noClear?{}:{clearAppBadge(){calls.push(['clear']);return refuse?Promise.reject(new Error('NotAllowedError')):Promise.resolve()}})}};
}
async function pushWith(data,options){const shown=[],nav=badgeNavigator(options);let work;load(shown,nav.navigator)({data:{json:()=>data},waitUntil:promise=>{work=promise}});await work;return{shown:JSON.parse(JSON.stringify(shown)),calls:nav.calls};}
const v2=badge=>({v:2,eventId,title:'Review needed',body:'Synthetic',url:'/?notification='+eventId,tag:'mw-credit-'+eventId,...(badge===undefined?{}:{badge})});
test('R228 B1 badge 2 sets the app badge and still shows the notification',async()=>{
 const {shown,calls}=await pushWith(v2(2));assert.deepEqual(calls,[['set',2]]);assert.deepEqual(shown,shape('Review needed','Synthetic'));
 assert.deepEqual((await pushWith(v2(99))).calls,[['set',99]]);
});
test('R228 B1 badge 0 clears the app badge (setAppBadge(0) where clearAppBadge is missing)',async()=>{
 assert.deepEqual((await pushWith(v2(0))).calls,[['clear']]);
 assert.deepEqual((await pushWith(v2(0),{noClear:true})).calls,[['set',0]]);
});
test('R228 B1 no badge, a string, a negative, a fraction or over 99 makes no badge call',async()=>{
 for(const badge of [undefined,'2',-1,2.5,100,null,true]){
  const {shown,calls}=await pushWith(v2(badge));assert.deepEqual(calls,[],String(badge));assert.deepEqual(shown,shape('Review needed','Synthetic'),String(badge));
 }
});
test('R228 B1 a refused or throwing setAppBadge, or no Badging API, still shows the notification',async()=>{
 for(const options of [{refuse:true},{throws:true}]){const {shown,calls}=await pushWith(v2(3),options);assert.deepEqual(calls,[['set',3]]);assert.deepEqual(shown,shape('Review needed','Synthetic'),JSON.stringify(options));}
 assert.deepEqual((await pushWith(v2(0),{refuse:true})).shown,shape('Review needed','Synthetic'));
 assert.deepEqual(JSON.parse(JSON.stringify(await push(v2(2)))),shape('Review needed','Synthetic'),'no navigator: shows');
});
test('R228 B1 the v1 path is unchanged: a badge on a v1 push is ignored',async()=>{
 const {shown,calls}=await pushWith({v:1,eventId,title:'x',body:'y',badge:2});assert.deepEqual(calls,[]);assert.deepEqual(shown,shape(fallback.title,fallback.body));
});
