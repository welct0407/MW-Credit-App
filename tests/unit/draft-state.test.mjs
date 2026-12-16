import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync}from'node:fs';import ts from'typescript';
const source=ts.transpileModule(readFileSync(new URL('../../apps/pwa/src/draft-state.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext}}).outputText;
const{draftFailure,loanDraftEnabled,draftLimitMessage,savedDraftRows,draftDomain}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
test('loan defaults do not consume a draft slot; user edits save only in editable state',()=>{assert.equal(loanDraftEnabled(false,false,false,false),false);assert.equal(loanDraftEnabled(true,false,false,false),true);assert.equal(loanDraftEnabled(true,true,false,false),false);assert.equal(loanDraftEnabled(true,false,true,false),false);assert.equal(loanDraftEnabled(true,false,false,true),false);});
test('draft limit and expired authorization remain distinct from real storage errors',()=>{assert.equal(draftFailure(Error('Offline draft limit reached')),'limit');assert.equal(draftFailure(Error('Offline owner lease expired')),'authorization');assert.equal(draftFailure(Error('Offline owner scope revoked')),'authorization');assert.equal(draftFailure(Error('Offline storage unavailable')),'storage');assert.equal(draftFailure(new DOMException('Quota exceeded','QuotaExceededError')),'storage');assert.equal(draftFailure(undefined),'storage');});
test('draft limit message names Saved changes › Saved drafts; the loan form names this loan',()=>{assert.equal(draftLimitMessage(false),'Five drafts are saved. Remove one under Saved changes › Saved drafts to keep this draft on this device.');assert.equal(draftLimitMessage(true),'มีร่างที่บันทึกไว้ห้ารายการ ลบหนึ่งรายการที่ รายการที่บันทึก › ร่างที่บันทึกไว้ เพื่อเก็บร่างนี้บนอุปกรณ์');assert.equal(draftLimitMessage(false,{en:'this loan',th:'สินเชื่อนี้'}),'Five drafts are saved. Remove one under Saved changes › Saved drafts to keep this loan on this device.');assert.equal(draftLimitMessage(true,{en:'this loan',th:'สินเชื่อนี้'}),'มีร่างที่บันทึกไว้ห้ารายการ ลบหนึ่งรายการที่ รายการที่บันทึก › ร่างที่บันทึกไว้ เพื่อเก็บสินเชื่อนี้บนอุปกรณ์');});
test('saved draft rows: newest first, label fallback, type in the current language, tied to a waiting saved change',()=>{
 const drafts=[{key:'draft:loan:a',savedAt:100,value:{domain:'loan',label:'Somchai',draft:{}}},{key:'draft:management:b',savedAt:300,value:{domain:'management',label:'  ',draft:{}}},{key:'draft:payment:c',savedAt:200,value:{domain:'payment',draft:{}}},{key:'draft:mystery:d',savedAt:300,value:{domain:'mystery',label:'Odd'}},{key:'draft:referrer:e',savedAt:50,value:{domain:'referrer',label:'Pay rebates'}}];
 const rows=savedDraftRows(drafts,['payment:c',null,undefined,'borrower:z'],false);
 assert.deepEqual(rows.map(row=>row.key),['management:b','mystery:d','payment:c','loan:a','referrer:e']);
 assert.deepEqual(rows.map(row=>[row.label,row.type,row.tied]),[['Account draft','Account draft',false],['Odd','Draft',false],['Payment draft','Payment draft',true],['Somchai','Loan draft',false],['Pay rebates','Referrer draft',false]]);
 assert.equal(rows[3].savedAt,100);
 const thai=savedDraftRows(drafts,new Set(['loan:a']),true);
 assert.deepEqual(thai.map(row=>[row.type,row.tied]),[['ร่างบัญชี',false],['ร่าง',false],['ร่างรับชำระ',false],['ร่างสินเชื่อ',true],['ร่างผู้แนะนำ',false]]);
 assert.deepEqual(savedDraftRows([{key:'draft:borrower:x',savedAt:1,value:{domain:'borrower'}},{key:'draft:charge:y',savedAt:1,value:{domain:'charge'}},{key:'draft:expense:z',savedAt:1,value:{domain:'expense'}},{key:'draft:preference:w',savedAt:1,value:{domain:'preference'}}],[],true).map(row=>row.label),['ร่างผู้กู้','ร่างยอดเรียกเก็บ','ร่างค่าใช้จ่าย','ร่างการตั้งค่า']);
 assert.deepEqual(savedDraftRows([],[],false),[]);
 assert.equal(drafts[0].key,'draft:loan:a');
});
test('receiving payment drafts: legacy rows without a domain are payment drafts; tied by the borrower id key',()=>{
 assert.equal(draftDomain({formVersion:6,selectionRows:[],notes:''}),'payment');assert.equal(draftDomain({selectionRows:[]}),'payment');assert.equal(draftDomain({domain:'loan',draft:{}}),'loan');assert.equal(draftDomain({borrowerId:'B1',allocationMethod:'Selected Charges',selectedChargeIds:[]}),'payment');assert.equal(draftDomain({borrowerId:'B1'}),undefined);assert.equal(draftDomain({draft:{}}),undefined);assert.equal(draftDomain(undefined),undefined);
 const rows=savedDraftRows([{key:'draft:B1',savedAt:2,value:{formVersion:6,selectionRows:[]}},{key:'draft:B2',savedAt:1,value:{formVersion:6,domain:'payment',label:'Somchai',selectionRows:[]}}],['B1'],false);
 assert.deepEqual(rows.map(row=>[row.key,row.label,row.type,row.tied]),[['B1','Payment draft','Payment draft',true],['B2','Somchai','Payment draft',false]]);
});
test('a default label equal to the type in either language is shown once, as the type in the current language',()=>{
 const drafts=[{key:'draft:expense:a',savedAt:3,value:{domain:'expense',label:'Expense draft'}},{key:'draft:expense:b',savedAt:2,value:{domain:'expense',label:'ร่างค่าใช้จ่าย '}},{key:'draft:expense:c',savedAt:1,value:{domain:'expense',label:'SYNTHETIC payee'}}];
 assert.deepEqual(savedDraftRows(drafts,[],false).map(row=>[row.label,row.type]),[['Expense draft','Expense draft'],['Expense draft','Expense draft'],['SYNTHETIC payee','Expense draft']]);
 assert.deepEqual(savedDraftRows(drafts,[],true).map(row=>[row.label,row.type]),[['ร่างค่าใช้จ่าย','ร่างค่าใช้จ่าย'],['ร่างค่าใช้จ่าย','ร่างค่าใช้จ่าย'],['SYNTHETIC payee','ร่างค่าใช้จ่าย']]);
});
