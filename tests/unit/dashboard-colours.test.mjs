import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
// R225 B10a (owner, Will; R224 regression): the Dashboard's profit signal. Net Profit This Month, Unsettled Profit This Month and
// Gross Profit This Month (operatingIncomeMtd) are green above zero again, as in R224, beside the seven R225 B5 figures; red below
// zero, the label colour at zero. Cash, interest forecasts and costs are not profit signals. Invented values only.
const source=readFileSync(new URL('../../apps/pwa/src/dashboard-colours.ts',import.meta.url),'utf8');
const colours=await import('data:text/javascript,'+encodeURIComponent(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText));

test('the three R224 month figures are back in the profit signal: positive above zero, negative below, label at zero',()=>{
 for(const key of ['netProfitMtd','unsettledProfitMtd','operatingIncomeMtd']){
  assert.ok(colours.PROFIT_SIGNAL.includes(key),key);
  assert.equal(colours.profitSignalColour(key,'1000'),'var(--positive)',key);
  assert.equal(colours.profitSignalColour(key,1),'var(--positive)',key);
  assert.equal(colours.profitSignalColour(key,'-1000.50'),'var(--negative)',key);
  assert.equal(colours.profitSignalColour(key,'0'),'var(--label)',key);
 }
});

test('every figure R224 drew green above zero is a profit signal; the B5 figures stay',()=>{
 for(const key of ['todayProfit','yesterdayProfit','netProfit','activeLoanProfit','realizedProfitMtd','lastMonthRealizedProfit','projectedMonthlyProfit','netProfitMtd','unsettledProfitMtd','operatingIncomeMtd'])assert.ok(colours.PROFIT_SIGNAL.includes(key),key);
 assert.equal(colours.PROFIT_SIGNAL.length,10);
});

test('cash, interest forecasts, costs and missing values have no profit signal',()=>{
 for(const key of ['totalCashPool','availableCashPool','expectedDailyInterest','forecastRemainingInterest','expensesMtd','principalWriteOffsMtd'])assert.equal(colours.profitSignalColour(key,'1000'),undefined,key);
 for(const value of [null,undefined,'','not a number'])assert.equal(colours.profitSignalColour('netProfitMtd',value),undefined,String(value));
});
