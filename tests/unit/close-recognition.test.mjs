import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import ts from 'typescript';
// R128 (owner, 5 November 2026): slip recognition on the Close Loan page (pure module, transpiled as the PWA build does).
const source=ts.transpileModule(readFileSync(new URL('../../apps/pwa/src/close-recognition.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const {readCloseSlip,closeSlipInputs,closeSlipNotes,closeConfirmNotes,normalizedCloseReference,endSentence,slipFieldNotes,slipNotReadText,accountByHandText}=await import('data:text/javascript,'+encodeURIComponent(source));
const context={businessDate:'2026-11-05',accounts:[{id:'dad'},{id:'lisa'}]};
const empty={account:'',method:'Bank Transfer',bankReference:'',accountChosen:false,touched:new Set()};
const read=(suggestion,warnings=[],form=empty,extra={})=>readCloseSlip('r1',true,{status:'recognized',provider:'gemini',suggestion,warnings,...extra},context,form);
const money=value=>'฿'+Number(value).toLocaleString('en-US'),day=value=>value.slice(8,10)+'-Nov';
const notes=(recognition,form={},thai=false)=>closeSlipNotes(recognition,{amount:'1100',account:'dad',accountLabel:id=>({dad:'Dad SCB',lisa:'Lisa KBank'})[id],method:'Bank Transfer',bankReference:'',...form},thai,{money,day});
const slip={amountReceived:'1100',cashAccountId:'dad',bankReference:'SLIPREF123',paymentDate:'2026-11-05',transferTime:'13:16'};

test('the amount is never filled; the account, method and reference fill empty fields; the transfer time rides with an accepted date',()=>{
 const {recognition,fill}=read(slip,[],{...empty,method:'Cash'});
 assert.deepEqual(fill,{account:'dad',method:'Bank Transfer',bankReference:'SLIPREF123',transferTime:'13:16'});
 assert.equal('amount' in fill,false);
 assert.deepEqual(recognition.filled,['account','reference']);assert.equal(recognition.slipAmount,'1100');assert.equal(recognition.provider,'Gemini');
 assert.equal(recognition.dateNotUsed,null);assert.equal(recognition.accountNote,null);
});
test('R076: an account chosen by hand stays; a typed reference or method stays; the method is left when already Bank Transfer',()=>{
 let {recognition,fill}=read(slip,[],{...empty,account:'lisa',accountChosen:true,bankReference:'MINE01'});
 assert.deepEqual(fill,{transferTime:'13:16'});assert.deepEqual(recognition.filled,[]);
 ({fill}=read(slip,[],{...empty,account:'lisa'}));assert.equal(fill.account,'dad','an account not chosen by hand is replaced');
 ({fill}=read(slip,[],{...empty,method:'Cash',touched:new Set(['method','reference'])}));assert.equal(fill.method,undefined);assert.equal(fill.bankReference,undefined);
 ({fill}=read(slip,[],{...empty,bankReference:' - '}));assert.equal(fill.bankReference,'SLIPREF123','spaces and dashes are empty');
});
test('a slip date other than the business date is not used (named when readable) and carries no transfer time',()=>{
 for(const [paymentDate,warnings,expected] of [['2026-11-04',[],'2026-11-04'],[null,[{code:'date_outside_window',date:'2026-10-01'}],'2026-10-01'],['bad',[],''],[null,[],null]]){
  const {recognition,fill}=read({...slip,paymentDate},warnings);
  assert.equal(recognition.dateNotUsed,expected,String(paymentDate));assert.equal(fill.transferTime,'',String(paymentDate));
 }
 assert.equal(read({...slip,transferTime:'25:00'}).fill.transferTime,'');
});
test('unrecognized, failed and malformed responses; unmatched and ambiguous accounts; an invalid reference is not filled',()=>{
 assert.deepEqual(readCloseSlip('r1',true,{status:'unrecognized'},context,empty),{recognition:{receiptId:'r1',phase:'unconfirmed'},fill:null});
 for(const [ok,data] of [[false,{status:'recognized',suggestion:slip}],[true,{status:'recognized'}],[true,null],[true,{status:'other'}]])
  assert.deepEqual(readCloseSlip('r1',ok,data,context,empty),{recognition:{receiptId:'r1',phase:'failed'},fill:null});
 assert.equal(read({...slip,cashAccountId:'other'}).recognition.accountNote,'unmatched');
 assert.equal(read({...slip,cashAccountId:null},[{code:'account_ambiguous'}]).recognition.accountNote,'ambiguous');
 assert.equal(read({...slip,cashAccountId:null},[{code:'account_unmatched'}]).recognition.accountNote,'unmatched');
 const short=read({...slip,bankReference:'AB1'});assert.equal(short.fill.bankReference,undefined);assert.equal(short.recognition.slipReference,null);
 assert.equal(read(slip,[],empty,{provider:'Bad Name!'}).recognition.provider,null);
});
test('Echo LC-UX notes: status lines, amount match and mismatch (recompared with the preview), summary, account, date and reference',()=>{
 assert.equal(notes({receiptId:'r1',phase:'reading'}).status,'Reading slip…');
 assert.equal(notes({receiptId:'r1',phase:'failed'}).status,'Slip not read — enter details manually.');
 assert.equal(notes({receiptId:'r1',phase:'unconfirmed'},{},true).status,'สลิปไม่แสดงการโอนที่สำเร็จ — กรุณากรอกรายละเอียดเอง');
 assert.equal(notes(null).summary,null);
 const {recognition}=read(slip);
 assert.deepEqual(notes(recognition).amount,{match:true,text:'Slip amount matches the closing amount.'});
 assert.deepEqual(notes(recognition,{},true).amount,{match:true,text:'ยอดในสลิปตรงกับยอดปิด'});
 const other={...recognition,slipAmount:'1050'};
 assert.equal(notes(other).amount.text,'Slip shows a different amount: ฿1,050. Closing amount ฿1,100.');
 assert.equal(notes(other,{},true).amount.text,'สลิปแสดงยอดที่ต่างกัน: ฿1,050 ยอดปิด ฿1,100');
 assert.equal(notes(other,{amount:'1050'}).amount.match,true,'a refreshed closing amount is compared again');
 assert.equal(notes(recognition).summary,'From slip (Gemini): account, reference. Check before review.');
 assert.equal(notes(recognition,{},true).summary,'จากสลิป (Gemini): บัญชี, เลขอ้างอิง. ตรวจสอบก่อนกดตรวจสอบรายการ');
 assert.equal(notes({...recognition,filled:[]}).summary,'Slip read; no empty fields to fill. Check before review.');
 assert.equal(notes(recognition,{account:'lisa'}).account,'Slip shows a different account: Dad SCB.');assert.equal(notes(recognition).account,null);
 // R231: the not-read account note shows only while the account is empty (the old "not matched" note is gone).
 assert.equal(notes({...recognition,slipAccountId:null,accountNote:'unmatched'}).accountNote,null,'an account chosen by hand clears the note');
 assert.equal(notes({...recognition,slipAccountId:null,accountNote:'unmatched'},{account:''}).accountNote,'Account not read from slip — choose the receiving account.');
 assert.equal(notes({...recognition,dateNotUsed:'2026-11-04'}).date,'Slip date not used: 04-Nov.');
 assert.equal(notes({...recognition,dateNotUsed:''},{},true).date,'ไม่ได้ใช้วันที่ตามสลิป');
 // LC-UX-D1: a Thai month abbreviation already ends in a full stop; no second one.
 assert.equal(closeSlipNotes({...recognition,dateNotUsed:'2026-10-08'},{amount:'1100',account:'dad',accountLabel:()=>undefined,method:'Bank Transfer',bankReference:''},true,{money,day:()=>'08-ต.ค.'}).date,'ไม่ได้ใช้วันที่ตามสลิป: 08-ต.ค.');
 assert.equal(endSentence('Slip date not used: 08-Oct'),'Slip date not used: 08-Oct.');assert.equal(endSentence('x.'),'x.');
 const duplicate={...recognition,referenceExists:true};
 assert.equal(notes(duplicate,{bankReference:'slipref-123'}).reference,'This reference is already on a recorded payment.');
 assert.equal(notes(duplicate,{bankReference:'OTHER1'}).reference,null);assert.equal(notes(duplicate,{bankReference:'SLIPREF123',method:'Cash'}).reference,null);
 assert.deepEqual(closeConfirmNotes(notes({...other,dateNotUsed:'2026-11-04',referenceExists:true},{account:'lisa',bankReference:'SLIPREF123'})),
  ['Slip shows a different amount: ฿1,050. Closing amount ฿1,100.','Slip shows a different account: Dad SCB.','Slip date not used: 04-Nov.','This reference is already on a recorded payment.']);
 assert.deepEqual(closeConfirmNotes(notes(null)),[]);
});
test('the command carries bankReference and transferTime only when present, normalized, for a bank transfer',()=>{
 assert.deepEqual(closeSlipInputs('Bank Transfer','slip-ref 123','13:16'),{bankReference:'SLIPREF123',transferTime:'13:16'});
 assert.deepEqual(closeSlipInputs('Bank Transfer','',''),{});
 assert.deepEqual(closeSlipInputs('Bank Transfer','AB1','13:16'),{transferTime:'13:16'});
 assert.deepEqual(closeSlipInputs('Cash','SLIPREF123','13:16'),{});
 assert.equal(normalizedCloseReference(' ab-12 cd '),'AB12CD');
});

// R231 (owner, 21 December 2026; incident: an 800 payment sent to Lisa recorded under SCB because the borrower default stayed
// selected after an unmatched read): the account and reference start empty, only a read fills them, and a field the read did
// not give stays empty with an alert note until chosen or typed.
const settled=form=>({account:'',bankReference:'',method:'Bank Transfer',...form});
test('R231 unmatched, ambiguous, failed and unconfirmed reads leave the account empty with the not-read note',()=>{
 const unmatched=read({...slip,cashAccountId:'other'}),ambiguous=read({...slip,cashAccountId:null},[{code:'account_ambiguous'}]),unreadable=read({...slip,cashAccountId:null},[{code:'account_unmatched'}]);
 for(const {fill,recognition} of [unmatched,ambiguous,unreadable]){assert.equal(fill.account,undefined);assert.equal(recognition.slipAccountId,null);}
 const note='Account not read from slip — choose the receiving account.';
 assert.equal(slipFieldNotes(unmatched.recognition,settled(),false).account,note);
 assert.equal(slipFieldNotes(unreadable.recognition,settled(),false).account,note);
 assert.equal(slipFieldNotes(ambiguous.recognition,settled(),false).account,'Account not read from slip (matches more than one account) — choose the receiving account.');
 assert.equal(slipFieldNotes(unmatched.recognition,settled(),true).account,'อ่านบัญชีจากสลิปไม่ได้ — กรุณาเลือกบัญชีรับเงิน');
 // OCR-UX-20: Receive payment names its own field.
 assert.equal(slipFieldNotes(unmatched.recognition,settled(),true,'บัญชีรับชำระ').account,'อ่านบัญชีจากสลิปไม่ได้ — กรุณาเลือกบัญชีรับชำระ');
 assert.equal(slipFieldNotes(ambiguous.recognition,settled(),true,'บัญชีรับชำระ').account,'อ่านบัญชีจากสลิปไม่ได้ (ตรงกับหลายบัญชี) — กรุณาเลือกบัญชีรับชำระ');
 for(const phase of ['failed','unconfirmed']){
  const r={receiptId:'r1',phase};
  assert.deepEqual(slipFieldNotes(r,settled(),false),{account:note,reference:'Reference not read from slip — enter it or leave empty.'},phase);
  const shown=notes(r,{account:'',bankReference:''});assert.equal(shown.accountNote,note,phase);assert.equal(shown.referenceNote,'Reference not read from slip — enter it or leave empty.',phase);
 }
 assert.equal(slipFieldNotes({receiptId:'r1',phase:'failed'},settled(),true).reference,'อ่านเลขอ้างอิงจากสลิปไม่ได้ — กรอกเองหรือเว้นว่าง');
 // While reading, and without a slip, nothing is noted.
 assert.deepEqual(slipFieldNotes({receiptId:'r1',phase:'reading'},settled(),false),{account:null,reference:null});
 assert.deepEqual(slipFieldNotes(null,settled(),false),{account:null,reference:null});
 // Choosing an account or typing a reference clears that field's note at once; the reference note is for a bank transfer only.
 assert.equal(slipFieldNotes(unmatched.recognition,settled({account:'lisa'}),false).account,null);
 const noRef=read({...slip,cashAccountId:'other',bankReference:null}).recognition;
 assert.equal(slipFieldNotes(noRef,settled(),false).reference,'Reference not read from slip — enter it or leave empty.');
 assert.equal(slipFieldNotes(noRef,settled({bankReference:'MINE01'}),false).reference,null);
 assert.equal(slipFieldNotes(noRef,settled({method:'Cash'}),false).reference,null);
});
test('R231 a matched read fills the empty account; the summary names what was not read in warning tone',()=>{
 const {recognition,fill}=read(slip);assert.equal(fill.account,'dad');
 assert.deepEqual(slipFieldNotes(recognition,settled(),false),{account:null,reference:null},'a matched account is read even before it is applied');
 const bt={account:'',method:'Bank Transfer'};
 assert.deepEqual(slipNotReadText(recognition,bt,false),{text:'',warning:false});
 const both=read({...slip,cashAccountId:'other',bankReference:null}).recognition;
 assert.deepEqual(slipNotReadText(both,bt,false),{text:'Not read: account, reference.',warning:true});
 assert.deepEqual(slipNotReadText(both,bt,true),{text:'อ่านไม่ได้: บัญชี, เลขอ้างอิง',warning:true});
 assert.deepEqual(slipNotReadText(both,{account:'',method:'Cash'},false),{text:'Not read: account.',warning:true});
 // OCR-UX-17/18: the optional reference alone is no warning; an unread account picked by hand is named neutrally.
 assert.deepEqual(slipNotReadText(read({...slip,bankReference:null}).recognition,bt,false),{text:'Not read: reference.',warning:false});
 assert.deepEqual(slipNotReadText(both,{account:'lisa',method:'Bank Transfer'},false),{text:'Not read: reference. Account chosen by hand.',warning:false});
 assert.deepEqual(slipNotReadText(both,{account:'lisa',method:'Bank Transfer'},true),{text:'อ่านไม่ได้: เลขอ้างอิง เลือกบัญชีเอง',warning:false});
 assert.deepEqual(slipNotReadText(both,{account:'lisa',method:'Cash'},false),{text:'Account chosen by hand.',warning:false});
 assert.deepEqual(slipNotReadText({receiptId:'r1',phase:'failed'},bt,false),{text:'',warning:false},'a failed read says so in its status line');
 const partial=read({...slip,cashAccountId:'other'}).recognition;
 const shown=notes(partial,{account:'',bankReference:'SLIPREF123'});
 assert.equal(shown.summary,'From slip (Gemini): reference. Check before review. Not read: account.');assert.equal(shown.notRead,true);
 assert.equal(notes({...both,filled:[]},{account:'',bankReference:''}).summary,'Slip read. Check before review. Not read: account, reference.');
 assert.equal(notes(partial,{account:'',bankReference:'SLIPREF123'},true).summary,'จากสลิป (Gemini): เลขอ้างอิง. ตรวจสอบก่อนกดตรวจสอบรายการ อ่านไม่ได้: บัญชี');
 assert.equal(notes(recognition).notRead,false);
 const picked=notes(partial,{account:'lisa',bankReference:'SLIPREF123'});
 assert.equal(picked.summary,'From slip (Gemini): reference. Check before review. Account chosen by hand.');assert.equal(picked.notRead,false);
});
test('R231 a hand pick before attaching is cleared by the attach (form emptied), a pick made after attaching stays with the mismatch note',()=>{
 // LoanClose.upload empties the account, reference, hand-choice flag and touched set when a slip is attached; the read then
 // finds an empty, unchosen account and fills it from the slip.
 const afterAttach={account:'',method:'Bank Transfer',bankReference:'',accountChosen:false,touched:new Set()};
 assert.equal(read(slip,[],afterAttach).fill.account,'dad');
 assert.equal(read({...slip,cashAccountId:'other'},[],afterAttach).fill.account,undefined);
 // A pick while the slip is read (after the attach) is kept; the matched slip account is named with "Use Slip Account".
 const picked={...afterAttach,account:'lisa',accountChosen:true,touched:new Set(['account'])};
 const {recognition,fill}=read(slip,[],picked);assert.equal(fill.account,undefined);
 const shown=notes(recognition,{account:'lisa'});
 assert.equal(shown.account,'Slip shows a different account: Dad SCB.');assert.equal(shown.accountNote,null);
 assert.equal(shown.byHand,'Account chosen by hand (not from slip).');
 assert.equal(accountByHandText(recognition,'dad',false),null,'the slip account is not by hand');
 assert.equal(accountByHandText({receiptId:'r1',phase:'failed'},'lisa',true),'เลือกบัญชีเอง (ไม่ได้มาจากสลิป)');
 assert.equal(accountByHandText({receiptId:'r1',phase:'reading'},'lisa',false),null);assert.equal(accountByHandText(null,'lisa',false),null);
 // The source: attaching empties the fields; Review is disabled while the slip is read or the account is empty.
 const close=readFileSync(new URL('../../apps/pwa/src/LoanClose.tsx',import.meta.url),'utf8'),receive=readFileSync(new URL('../../apps/pwa/src/SelectedCharges.tsx',import.meta.url),'utf8');
 assert.match(close,/if\(!file\)return;[\s\S]*?setAccount\(''\);setBankReference\(''\);accountChosen\.current=false;touched\.current=new Set\(\);/);
 assert.match(receive,/if\(!file\)return;[\s\S]*?file\.size<=5242880\)\{setAccount\(''\);setBankReference\(''\);accountChosen\.current=false;recognitionTouched\.current=new Set\(\);\}/);
 assert.match(close,/<button type="submit" disabled=\{checking\|\|!account\|\|recognition\?\.phase==='reading'\|\|/);
 assert.match(receive,/disabled=\{\(!queueEnabled&&\(access\.offlineOnly\|\|!online\)\)\|\|!validPlan\|\|!account\|\|recognition\?\.phase==='reading'\|\|/);
 // D1: removing a read slip empties the account it filled (unless chosen by hand) and the reference (unless typed).
 assert.match(close,/if\(!file&&recognition\?\.phase==='done'\)\{if\(!accountChosen\.current\)setAccount\(''\);if\(!touched\.current\.has\('reference'\)\)setBankReference\(''\);\}/);
 assert.match(receive,/function dropSlipFields\(\)\{if\(recognition\?\.phase!=='done'\)return;if\(!accountChosen\.current\)setAccount\(''\);if\(!recognitionTouched\.current\.has\('reference'\)\)setBankReference\(''\);\}/);
 assert.match(receive,/onRemove=\{\(\)=>\{edit\(\);uploadGeneration\.current\+\+;dropSlipFields\(\);/);
 // No borrower default anywhere in the receiving form; a draft restores its account only when it was chosen.
 assert.doesNotMatch(receive,/preferredReceivingAccountId/);
 assert.match(receive,/setAccount\(saved\?\.value\.accountChosen===true&&typeof saved\.value\.account==='string'\?saved\.value\.account:''\)/);
});
