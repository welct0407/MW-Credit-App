import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
// R241 (owner, 23 December 2026): the pending expenses grouped by payee: the group key, order and exact totals.
const load=(file,require)=>{const exports={};runInNewContext(ts.transpileModule(readFileSync(new URL('../../apps/pwa/src/'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require,TextEncoder});return exports;};
const {groupByPayee,owedAmount}=load('expense-groups.ts',()=>load('referrer-text.ts'));
const nameOf=row=>row.payeeBorrowerName??row.payeeName??null;
const groups=rows=>Array.from(groupByPayee(rows,nameOf),group=>[group.name,group.total,group.rows.map(row=>row.id).join(',')]);
const row=(id,pendingAmount,payee={})=>({id,amount:'999.00',pendingAmount,...payee});
const mai={payeeBorrowerId:'B-1',payeeBorrowerName:'Mai',payeeName:'Mai at booking'};
test('a borrower groups by id, a typed name by its trimmed text whatever the case, and no payee comes last',()=>{
 assert.deepEqual(groups([row('a','5000.00'),row('b','10.00',{payeeName:'Somchai Garage'}),row('c','20.00',mai),row('d','1.00',{payeeName:' somchai garage '}),row('e','30.00',{...mai,payeeName:null}),row('f','2.00',{payeeName:'  '})]),
  [['Mai','50.00','c,e'],['Somchai Garage','11.00','b,d'],[null,'5002.00','a,f']]);
 // A typed name equal to a borrower's name is still another payee, and a nameless borrower reads its id.
 assert.deepEqual(groups([row('a','1.00',mai),row('b','1.00',{payeeName:'Mai'})]).map(group=>group[2]),['a','b']);
 assert.equal(groups([row('a','1.00',{payeeBorrowerId:'B-9'})])[0][0],'B-9');
});
test('most owed first, then by name; the rows keep the list order',()=>{
 assert.deepEqual(groups([row('a','100.00',{payeeName:'Zed'}),row('b','100.00',{payeeName:'Ann'}),row('c','900.00',{payeeName:'Bo'}),row('d','1000.00',{payeeName:'Cat'})]).map(group=>group[0]),['Cat','Bo','Ann','Zed']);
 assert.deepEqual(groups([]),[]);
});
test('totals add the pending amounts exactly in satang; a row without one adds its amount',()=>{
 assert.deepEqual(groups([row('a','0.10',mai),row('b','0.20',mai),row('c','1234567.89',mai)])[0].slice(0,2),['Mai','1234568.19']);
 assert.equal(owedAmount({amount:'400.00',pendingAmount:'150.10'}),'150.10');assert.equal(owedAmount({amount:'400.00',pendingAmount:null}),'400.00');
});
