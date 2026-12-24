// R243: the app's figures and entries for default losses paid back (apps/pwa/src/loss-figures.ts), and the rows a saved loan keeps.
import test from 'node:test';import assert from 'node:assert/strict';
import {hasDefaultLoss,lossEntry,recoveryHidden,withGrossWriteOffs} from '../../apps/pwa/src/loss-figures.ts';
import {projectViewedSnapshot} from '../../apps/pwa/src/viewed-snapshot.ts';

test('write-offs read gross, so gross profit - expenses - write-offs + recovered = net profit on screen',()=>{
 const month={operatingIncomeMtd:'500',expensesMtd:'-100',principalWriteOffsMtd:'30',principalWriteOffsGrossMtd:'40',principalRecoveriesMtd:'10',netProfitMtd:'370'},shown=withGrossWriteOffs(month);
 assert.equal(Number(shown.operatingIncomeMtd)+Number(shown.expensesMtd)-Number(shown.principalWriteOffsMtd)+Number(shown.principalRecoveriesMtd),Number(shown.netProfitMtd));
 assert.equal(month.principalWriteOffsMtd,'30','the response is not changed');
 assert.equal(withGrossWriteOffs({principalWriteOffs:'60',principalWriteOffsGross:'75'}).principalWriteOffs,'75');
 assert.deepEqual(withGrossWriteOffs({principalWriteOffsMtd:'30'}),{principalWriteOffsMtd:'30'},'a response from before V175 shows as before');
 assert.equal('principalWriteOffsMtd' in withGrossWriteOffs({}),false);
});
test('a loss-recovered line shows only above 0; other lines are never hidden by it',()=>{
 for(const value of [undefined,null,'0','0.00'])for(const key of ['principalRecoveriesMtd','principalRecoveries','defaultRecovered'])assert.equal(recoveryHidden(key,{[key]:value}),true,key+' '+value);
 assert.equal(recoveryHidden('defaultRecovered',{defaultRecovered:'630'}),false);assert.equal(recoveryHidden('principalWriteOffsMtd',{}),false);
});
test('a loan has a default loss as long as one was posted, paid back or not; an older read decides by the amount',()=>{
 assert.deepEqual([{hasDefaultLoss:true,defaultLoss:null},{hasDefaultLoss:false,defaultLoss:'0'},{defaultLoss:'40'},{defaultLoss:null},null].map(hasDefaultLoss),[true,false,true,false,false]);
});
test('accounting entries carry one label and a positive amount; ordinary rows carry none',()=>{
 assert.deepEqual(lossEntry({entryKind:'recovery',principal:'-1000.00'},false),{label:'Loss recovered',amount:'1000.00'});
 assert.deepEqual(lossEntry({entryKind:'recovery',principal:'-1000.00'},true),{label:'หนี้สูญได้รับคืน',amount:'1000.00'});
 assert.deepEqual(lossEntry({entryKind:'loss',principal:'6000.00'},false),{label:'Principal loss',amount:'6000.00'});
 assert.equal(lossEntry({entryKind:'loss',principal:'6000.00'},true).label,'หนี้สูญเงินต้น');
 assert.equal(lossEntry({entryKind:null,principal:'100'},false),null);assert.equal(lossEntry({principal:'100'},false),null);
});
test('a saved loan keeps what was recovered',()=>{
 const saved=projectViewedSnapshot('loan',{id:'L',version:'a'.repeat(64),defaultLoss:'5000',defaultRecovered:'1000',defaultLossDate:'2026-12-01',hasDefaultLoss:true},'2026-12-24');
 assert.deepEqual(saved.record,{id:'L',defaultLoss:'5000',defaultRecovered:'1000',defaultLossDate:'2026-12-01'});
});
