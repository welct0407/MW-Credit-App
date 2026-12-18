import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
// R225 B10a (owner, Will; option A): the app icon badge is the Review count while the app is open. Feature-detected: set above
// zero, cleared at zero (clearAppBadge, or setAppBadge(0) where only that exists), nothing where the API is absent; a refusal
// (NotAllowedError, e.g. an iPhone Home Screen app without notification permission) is swallowed. A fake navigator only.
const source=readFileSync(new URL('../../apps/pwa/src/app-badge.ts',import.meta.url),'utf8');
const badge=await import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText));
const fake=(options={})=>{const calls=[];return {calls,nav:{setAppBadge:async value=>{calls.push(['set',value]);if(options.refuse)throw new DOMException('denied','NotAllowedError')},...(options.noClear?{}:{clearAppBadge:async()=>{calls.push(['clear'])}})}}};

test('a count above zero sets the badge to that count',()=>{
 const {calls,nav}=fake();
 assert.equal(badge.syncAppBadge(3,nav),'set');assert.equal(badge.syncAppBadge(12.7,nav),'set');
 assert.deepEqual(calls,[['set',3],['set',12]]);
});

test('zero (also after sign-out, a non-reviewer or a bad count) clears the badge',()=>{
 const {calls,nav}=fake();
 for(const count of [0,-2,Number.NaN])assert.equal(badge.syncAppBadge(count,nav),'cleared');
 assert.deepEqual(calls,[['clear'],['clear'],['clear']]);
 const only=fake({noClear:true});assert.equal(badge.syncAppBadge(0,only.nav),'cleared');assert.deepEqual(only.calls,[['set',0]]);
});

test('without the API nothing is called and nothing throws',()=>{
 assert.equal(badge.syncAppBadge(4,{}),'unsupported');
 assert.equal(badge.syncAppBadge(4,undefined),'unsupported');
 assert.equal(badge.syncAppBadge(0,{clearAppBadge:async()=>{throw Error('must not be called')}}),'unsupported');
});

test('a refusal is ignored: no unhandled rejection, the call still reports set',async()=>{
 const {calls,nav}=fake({refuse:true});let unhandled=0;const count=()=>{unhandled++};process.on('unhandledRejection',count);
 try{assert.equal(badge.syncAppBadge(2,nav),'set');await new Promise(r=>setTimeout(r,10));assert.equal(unhandled,0);assert.deepEqual(calls,[['set',2]])}
 finally{process.off('unhandledRejection',count)}
 const throwing={setAppBadge:()=>{throw new DOMException('denied','NotAllowedError')}};assert.equal(badge.syncAppBadge(5,throwing),'set');
});
