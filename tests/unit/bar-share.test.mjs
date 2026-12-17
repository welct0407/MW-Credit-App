import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
// R225 B5 CHART-01: the analytics share charts are bar lists. Rows sort largest first, a share is the row's part of the
// whole total and only shows when the total is complete and positive, and the bar length is relative to the largest
// positive row. Invented amounts only.
const source=readFileSync(new URL('../../apps/pwa/src/bar-share.ts',import.meta.url),'utf8');
const {barShares}=await import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText));
const item=(key,value)=>({key,label:'Synthetic '+key,value});

test('sorted largest first with the share of the whole total and the bar relative to the largest row',()=>{
 const rows=barShares([item('a','100'),item('b','300'),item('c','100.5')],'1000',true);
 assert.deepEqual(rows.map(row=>row.key),['b','c','a']);
 assert.deepEqual(rows.map(row=>row.share),[0.3,0.1005,0.1]);
 assert.deepEqual(rows.map(row=>row.length),[1,100.5/300,100/300]);
});

test('an incomplete or non-positive total shows values without shares',()=>{
 for(const [total,complete] of [['1000',false],['0',true],['-50',true],[null,true],[undefined,true]]){
  const rows=barShares([item('a','40'),item('b','60')],total,complete);
  assert.deepEqual(rows.map(row=>[row.key,row.value,row.share]),[['b',60,null],['a',40,null]]);
 }
});

test('unknown rows sort last and negative or zero rows draw no bar',()=>{
 const rows=barShares([item('u',null),item('n','-20'),item('z','0'),item('p','80'),item('v','')],'60',false);
 assert.deepEqual(rows.map(row=>row.key),['p','z','n','u','v']);
 assert.deepEqual(rows.map(row=>row.length),[1,0,0,0,0]);
 assert.equal(rows[3].value,null);
});

test('ties keep the source order and an empty page gives no rows',()=>{
 assert.deepEqual(barShares([item('x','5'),item('y','5')],'10',true).map(row=>row.key),['x','y']);
 assert.deepEqual(barShares([],'10',true),[]);
});
