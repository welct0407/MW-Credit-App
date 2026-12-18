/** R225 B5 (owner feedback): the profit figures in the positive role above zero and the negative role below (the label colour
 * at zero): Today's, Yesterday's, Realized this and last month, Total Profit of Outstanding Loans, Projected Monthly Profit and
 * Net Profit. R225 B10a (owner, Will; R224 regression): Net Profit This Month, Unsettled Profit This Month and Gross Profit This
 * Month (operatingIncomeMtd) were green above zero in R224 and are again. No imports, so the unit test can load it alone. */
export const PROFIT_SIGNAL:readonly string[]=['todayProfit','yesterdayProfit','realizedProfitMtd','lastMonthRealizedProfit','activeLoanProfit','projectedMonthlyProfit','netProfit','netProfitMtd','unsettledProfitMtd','operatingIncomeMtd'];

/** The signal colour of a profit figure, or undefined when `key` is not one of PROFIT_SIGNAL (or the value is missing). */
export function profitSignalColour(key:string,value:unknown):string|undefined{
 if(!PROFIT_SIGNAL.includes(key)||value===null||value===undefined||value==='')return undefined;
 const amount=Number(value);
 if(!Number.isFinite(amount))return undefined;
 return amount===0?'var(--label)':amount<0?'var(--negative)':'var(--positive)';
}
