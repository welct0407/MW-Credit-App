import test from 'node:test';
import assert from 'node:assert/strict';
const {closeRefusalText,closeBasisText,showLateCharge}=await import('../../apps/pwa/src/close-quote-text.ts');

// R209 (V159): the Close loan texts of the one closing quote.
test('a refused preview says why in both languages; anything else is the general message',()=>{
 const general=['This loan cannot be reviewed for closing. Check the current terms and charge balances.','ไม่สามารถตรวจสอบยอดปิด ตรวจสอบเงื่อนไขและยอดเรียกเก็บปัจจุบัน'];
 const reasons={defaulted:['A defaulted loan or a loan with a principal loss cannot be closed.','สินเชื่อที่ผิดนัดหรือมีหนี้สูญเงินต้นปิดไม่ได้'],closed:['This loan is already closed.','สินเชื่อนี้ปิดแล้ว'],
  type:['This loan type cannot be closed here.','ปิดสินเชื่อประเภทนี้ที่นี่ไม่ได้'],date:['The loan starts after today and cannot be closed yet.','สินเชื่อเริ่มหลังวันนี้ ยังปิดไม่ได้'],
  terms:['The loan terms are incomplete. Check the principal, due date and daily payment.','เงื่อนไขสินเชื่อไม่ครบ ตรวจสอบเงินต้น วันครบกำหนด และยอดผ่อนรายวัน'],nothing:['Nothing is left to pay on this loan.','สินเชื่อนี้ไม่มียอดคงเหลือ'],reconcile:general};
 for(const [reason,[en,th]] of Object.entries(reasons)){assert.equal(closeRefusalText(422,{ok:false,code:'record_requires_reconciliation',reason},false),en);assert.equal(closeRefusalText(422,{reason},true),th)}
 for(const [status,data] of [[422,{}],[422,null],[422,{reason:'toString'}],[422,{reason:7}],[503,{reason:'defaulted'}],[404,{reason:'closed'}],[422,'defaulted']])
  assert.equal(closeRefusalText(status,data,false),general[0],JSON.stringify([status,data]));
});
test('the basis line: accrued, billed, the remaining instalments (none at 0), nothing before V159',()=>{
 assert.equal(closeBasisText({kind:'accrued'},false),'Interest accrued to today');assert.equal(closeBasisText({kind:'accrued'},true),'ดอกเบี้ยคิดถึงวันนี้');
 assert.equal(closeBasisText({kind:'billed'},false),'Interest billed to date');assert.equal(closeBasisText({kind:'billed'},true),'ดอกเบี้ยที่เรียกเก็บถึงวันนี้');
 assert.equal(closeBasisText({kind:'schedule',remaining:7},false),'Includes interest of 7 remaining instalments');assert.equal(closeBasisText({kind:'schedule',remaining:7},true),'รวมดอกเบี้ยงวดที่เหลือ 7 งวด');
 assert.equal(closeBasisText({kind:'schedule',remaining:1},false),'Includes interest of 1 remaining instalment');
 for(const basis of [{kind:'schedule',remaining:0},{kind:'schedule'},{kind:'schedule',remaining:'7'},{kind:'schedule',remaining:1.5},{kind:'other'},null,undefined,'accrued'])assert.equal(closeBasisText(basis,false),'',JSON.stringify(basis));
});
test('the late charges row only for a positive amount',()=>{
 for(const value of ['20','20.00','0.01'])assert.equal(showLateCharge(value),true,value);
 for(const value of ['0','0.00',null,undefined,20,'','-5','abc'])assert.equal(showLateCharge(value),false,String(value));
});
