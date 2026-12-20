import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
// R228 B1: the closed-app badge (pwa_notify_badge_v1, V172) is the PWA's todoCount. One shared fixture drives both sides:
// here todoCount on the decision shape of pwa_review_items_v1; in scripts/database/Test-NotifyBadge.sql the SQL function,
// which embeds the same JSON (compared below). Invented data only.
const load=async path=>import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText));
const review=await load('../../apps/pwa/src/review-items.ts');
const fixture=JSON.parse(readFileSync(new URL('../fixtures/review-badge-cases.json',import.meta.url),'utf8'));

// A pwa_review_items row as pwa_review_items_v1 returns it to `partner`: decision.state none | waiting | accepted | refused
// and mine = the slot's actor is the reader.
function asRead(row,index,partner){
 const slot=row.actor!==null;
 const state=!slot?'none':row.outcome===null?'waiting':row.outcome==='accepted'?'accepted':'refused';
 return {id:String(index).padStart(64,'0'),kind:row.kind??'approve',state:row.state,createdAt:'2026-12-20T02:00:00Z',expiresAt:null,closedAt:row.state==='closed'?'2026-12-20T03:00:00Z':null,hasImage:false,
  decision:{state,code:slot?'yes':null,outcome:row.outcome,requestedAt:slot?'2026-12-20T02:30:00Z':null,completedAt:row.outcome===null?null:'2026-12-20T02:40:00Z',
   by:slot?{partnerId:row.actor,name:'Synthetic'}:null,mine:slot&&row.actor===partner},
  decided:null,result:null};
}
const expand=items=>items.flatMap(row=>Array.from({length:row.count??1},()=>row));
// The app badge of a partner: no badge for someone who is not a current reviewer (the read answers 42501); else todoCount, at most 99.
function badge(partner,items){
 const who=fixture.partners.find(p=>p.id===partner);
 if(!(who.aiReviewer===true&&who.igEnabled===true))return null;
 return Math.min(99,review.todoCount(expand(items).map((row,index)=>asRead(row,index,partner))));
}

test('R228 B1 the shared badge fixture: todoCount gives every expected count',()=>{
 assert.ok(fixture.cases.length>=4);
 for(const c of fixture.cases){
  assert.deepEqual(Object.keys(c.expected).sort(),fixture.partners.map(p=>p.id).sort(),c.name);
  for(const [partner,expected] of Object.entries(c.expected))assert.equal(badge(partner,c.items),expected,`${c.name}: ${partner}`);
 }
});
test('R228 B1 the fixture cases cover the spec: own waiting answer excluded, the other reviewer counts it, closed excluded, cap',()=>{
 const first=fixture.cases[0];
 assert.equal(first.items.filter(i=>i.state==='open').length,3);
 assert.deepEqual([first.expected['RB-A'],first.expected['RB-B'],first.expected['RB-N']],[2,3,null]);
 assert.ok(fixture.cases.some(c=>Object.values(c.expected).includes(99)&&expand(c.items).filter(i=>i.state==='open').length>99));
 // A refused answer of mine is mineState 'mine-unused' and counts again; an accepted one still waits for the agent.
 const refused=asRead({state:'open',actor:'RB-A',outcome:'refused:STALE_REQUEST'},0,'RB-A'),accepted=asRead({state:'open',actor:'RB-A',outcome:'accepted'},0,'RB-A');
 assert.equal(review.mineState(refused),'mine-unused');assert.equal(review.mineState(accepted),'mine-waiting');
});
test('R228 B1 the SQL lab embeds the same fixture as the unit test',()=>{
 const sql=readFileSync(new URL('../../scripts/database/Test-NotifyBadge.sql',import.meta.url),'utf8');
 const embedded=sql.match(/\$fixture\$([\s\S]*?)\$fixture\$/);
 assert.ok(embedded,'Test-NotifyBadge.sql holds a $fixture$ block');
 assert.deepEqual(JSON.parse(embedded[1]),fixture);
});
test('R228 B1 V172 counts with the rule the PWA uses (open, minus my answer waiting or accepted, cap 99, current reviewers only)',()=>{
 const migration=readFileSync(new URL('../../database/migrations/V172__notify_badge.sql',import.meta.url),'utf8');
 assert.match(migration,/least\(count\(\*\),99\)::integer FROM public\.pwa_review_items t\s+WHERE t\.state='open'\s+AND NOT coalesce\(t\.decision_actor=partner AND t\.decision_request_id IS NOT NULL AND \(t\.decision_outcome IS NULL OR t\.decision_outcome='accepted'\),false\)/);
 assert.match(migration,/p\."AI Reviewer" IS TRUE AND p\."IG Integration Enabled" IS TRUE/);
 assert.match(review.todoCount.toString(),/mine-waiting/);
});
