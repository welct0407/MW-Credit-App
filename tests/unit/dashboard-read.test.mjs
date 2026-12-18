import test from 'node:test';import assert from 'node:assert/strict';
import {readDashboard,LAST_MONTH_REALIZED_PROFIT_SQL,TODAY_COLLECTED_SQL} from '../../services/business/dashboard.mjs';
import {readFileSync} from 'node:fs';
// R109: the Dashboard read carries "Total Principal Loss" (olap_portfolio_summary, V120) as principalLoss, a numeric
// string beside the profit figures. A database before V120 has no such column: the field is omitted (the PWA hides the
// row), never fabricated as zero; a present non-numeric value is refused like any other metric.
const row={pendingPaymentAmount:'27',todayProfit:'4',yesterdayProfit:'3',netProfit:'-8',notPaid:'1',partiallyPaid:'0',overdue:'2',longOverdue:'1',fullyPaid:'0',
 expectedDailyInterest:'180',realizedProfitMtd:'4',forecastRemainingInterest:'900',projectedMonthlyProfit:'904',totalCashPool:'500000',activeLoanProfit:'-4000',profitCoverageRatio:'0',principalLoss:'4500'};
function client(summary){const queries=[];return {queries,async query(sql){queries.push(sql);
 if(sql.includes('olap_portfolio_summary'))return {rows:summary};
 if(sql.includes('"Operating Income MTD"'))return {rows:[{operatingIncomeMtd:'4'}]};
 if(sql.includes('"Ref Cash Account"'))return {rows:[]};
 if(sql.includes('"asOf"'))return {rows:[{asOf:'2026-11-01T05:00:00.000Z',businessDate:'2026-11-01'}]};
 return {rows:[{day:'2026-11-01'}]};}};}
test('principalLoss is read from Total Principal Loss and returned beside Net Profit',async()=>{
 const c=client([row]);const value=await readDashboard(c);
 assert.equal(value.principalLoss,'4500');assert.equal(value.netProfit,'-8');
 assert.match(c.queries.find(sql=>sql.includes('olap_portfolio_summary')),/to_jsonb\(s\)->>'Total Principal Loss' AS "principalLoss"/);
 assert.deepEqual(Object.keys(value.collection).sort(),['fullyPaid','longOverdue','notPaid','overdue','partiallyPaid'],'principalLoss is not a collection count');
 assert.equal((await readDashboard(client([{...row,principalLoss:'0'}]))).principalLoss,'0','zero is carried; the PWA hides the row');
});
test('a provider without the column omits the figure; a non-numeric value or a missing required metric is unavailable',async()=>{
 const before=await readDashboard(client([{...row,principalLoss:null}]));assert.equal('principalLoss' in before,false);assert.equal(before.netProfit,'-8');
 await assert.rejects(readDashboard(client([{...row,principalLoss:'n/a'}])),/Dashboard provider unavailable/);
 const {netProfit,...missing}=row;assert.ok(netProfit);
 await assert.rejects(readDashboard(client([missing])),/Dashboard provider unavailable/);
});

// R187: last month's Realized Profit (before write-offs) is read inline, gated on the V130 predicate and the V132 late
// columns, under a savepoint; it is omitted (never zero-filled, never failing the Dashboard) when gated off, failing or
// non-numeric. Net Profit and Principal Loss stay in the response.
function lastMonthClient({ready=true,value='1234.5',fail=false}={}){const c=client([{...row,principalLoss:'4500'}]);const base=c.query;c.query=async sql=>{
 if(sql.includes('is_principal_writeoff(text,text,numeric,numeric,text,numeric,numeric,bigint)')){c.queries.push(sql);return {rows:[{ready}]}}
 if(sql.includes('"lastMonthRealizedProfit"')){c.queries.push(sql);if(fail)throw Error('permission denied');return {rows:[{lastMonthRealizedProfit:value}]}}
 return base(sql)};return c}
test('R187 lastMonthRealizedProfit is the previous Bangkok month of the view\'s Realized Profit MTD',async()=>{
 const c=lastMonthClient(),value=await readDashboard(c);
 assert.equal(value.lastMonthRealizedProfit,'1234.5');assert.equal(value.netProfit,'-8');assert.equal(value.principalLoss,'4500');
 const sql=c.queries.find(text=>text.includes('"lastMonthRealizedProfit"'));
 assert.match(sql,/date_trunc\('month',d\)::date ms FROM \(SELECT public\.olap_reporting_date\(\) d\)/);
 assert.match(sql,/BETWEEN \(ctx\.ms-interval '1 month'\)::date AND ctx\.ms-1/);
 assert.match(sql,/sum\(r\."Interest Paid"::numeric\+r\."Late Charge Paid"::numeric\) FILTER\(WHERE NOT r\.loss_pair\)/);
 assert.doesNotMatch(sql,/wx\.\*/);
 assert.deepEqual(c.queries.filter(text=>/SAVEPOINT dashboard_last_month/.test(text)),['SAVEPOINT dashboard_last_month','RELEASE SAVEPOINT dashboard_last_month']);
});
test('R187 the last-month field is omitted when gated off, failing or non-numeric, and the Dashboard still answers',async()=>{
 const gated=lastMonthClient({ready:false}),off=await readDashboard(gated);assert.equal('lastMonthRealizedProfit' in off,false);assert.equal(gated.queries.some(text=>text.includes('"lastMonthRealizedProfit"')),false);
 const failing=lastMonthClient({fail:true}),failed=await readDashboard(failing);assert.equal('lastMonthRealizedProfit' in failed,false);assert.equal(failed.todayProfit,'4');
 assert.deepEqual(failing.queries.filter(text=>/SAVEPOINT dashboard_last_month/.test(text)),['SAVEPOINT dashboard_last_month','ROLLBACK TO SAVEPOINT dashboard_last_month','RELEASE SAVEPOINT dashboard_last_month']);
 for(const value of ['n/a','',null,'1e3'])assert.equal('lastMonthRealizedProfit' in await readDashboard(lastMonthClient({value})),false,String(value));
 assert.equal((await readDashboard(lastMonthClient({value:'-20'}))).lastMonthRealizedProfit,'-20');
});
test('R187 the real-SQL test runs the Dashboard read verbatim',()=>{
 const script=readFileSync(new URL('../../scripts/database/Test-LastMonthRealizedProfit.sql',import.meta.url),'utf8');
 assert.ok(script.includes(LAST_MONTH_REALIZED_PROFIT_SQL),'scripts/database/Test-LastMonthRealizedProfit.sql must hold LAST_MONTH_REALIZED_PROFIT_SQL unchanged');
});

// R225 B10a item 9 (owner, Will): the card's Received rows read Total, Principal and gross Profit of today's repayments and gross
// Profit of yesterday's inline, from the same rows and write-off predicate as the last-month read, gated and under its own
// savepoint. R225 B10 D1 (decided): the card's Profit is gross (interest plus late charge), so Total = Profit + Principal. All
// four are optional and go together (omitted, never zero-filled, when gated off, failing or any is non-numeric).
const FIELDS=['todayTotal','todayPrincipal','todayProfitGross','yesterdayProfitGross'];
function todayClient({ready=true,total='1165',principal='1000',gross='165',yesterday='45',fail=false}={}){const c=client([{...row,principalLoss:'4500'}]);const base=c.query;c.query=async sql=>{
 if(sql.includes('is_principal_writeoff(text,text,numeric,numeric,text,numeric,numeric,bigint)')){c.queries.push(sql);return {rows:[{ready}]}}
 if(sql.includes('"lastMonthRealizedProfit"')){c.queries.push(sql);return {rows:[{lastMonthRealizedProfit:'7'}]}}
 if(sql.includes('"todayTotal"')){c.queries.push(sql);if(fail)throw Error('permission denied');return {rows:[{todayTotal:total,todayPrincipal:principal,todayProfitGross:gross,yesterdayProfitGross:yesterday}]}}
 return base(sql)};return c}
test('R225 B10 today: Total, Principal and gross Profit of the reporting date, yesterday gross, write-off pairs excluded, Total = Profit + Principal',async()=>{
 const c=todayClient(),value=await readDashboard(c);
 assert.equal(value.todayTotal,'1165');assert.equal(value.todayPrincipal,'1000');assert.equal(value.todayProfitGross,'165');assert.equal(value.yesterdayProfitGross,'45');
 assert.equal(Number(value.todayTotal),Number(value.todayProfitGross)+Number(value.todayPrincipal),'Total = gross Profit + Principal');
 assert.equal(value.todayProfit,'4');assert.equal(value.yesterdayProfit,'3');assert.equal(value.lastMonthRealizedProfit,'7');
 const sql=c.queries.find(text=>text.includes('"todayTotal"'));assert.equal(sql,TODAY_COLLECTED_SQL);
 assert.match(sql,/WITH ctx AS \(SELECT public\.olap_reporting_date\(\) d\)/);assert.match(sql,/WHERE wx\."Payment Date" IN \(ctx\.d,ctx\.d-1\)\) r$/);
 const today='FILTER\\(WHERE NOT r\\.loss_pair AND r\\.day=r\\.d\\)';
 assert.match(sql,new RegExp('sum\\(r\\."Interest Paid"::numeric\\+r\\."Late Charge Paid"::numeric\\+r\\."Principal Paid"::numeric\\) '+today+',0\\)::text AS "todayTotal"'));
 assert.match(sql,new RegExp('sum\\(r\\."Principal Paid"::numeric\\) '+today+',0\\)::text AS "todayPrincipal"'));
 assert.match(sql,new RegExp('sum\\(r\\."Interest Paid"::numeric\\+r\\."Late Charge Paid"::numeric\\) '+today+',0\\)::text AS "todayProfitGross"'));
 assert.match(sql,/sum\(r\."Interest Paid"::numeric\+r\."Late Charge Paid"::numeric\) FILTER\(WHERE NOT r\.loss_pair AND r\.day=r\.d-1\),0\)::text AS "yesterdayProfitGross"/);
 assert.doesNotMatch(sql,/wx\.\*/);
 // The same write-off pair test and "Charges" lookup as the last-month read (and so as the view's rr).
 const pair=text=>text.slice(text.indexOf('public.is_principal_writeoff('),text.indexOf(') wc ON true'));assert.equal(pair(sql),pair(LAST_MONTH_REALIZED_PROFIT_SQL));
 assert.deepEqual(c.queries.filter(text=>/SAVEPOINT dashboard_today/.test(text)),['SAVEPOINT dashboard_today','RELEASE SAVEPOINT dashboard_today']);
 const zero=await readDashboard(todayClient({total:'0',principal:'0',gross:'0',yesterday:'0'}));for(const key of FIELDS)assert.equal(zero[key],'0',key);
});
test('R225 B10 the today fields are omitted together when gated off, failing or any is non-numeric, and the Dashboard still answers',async()=>{
 const none=value=>FIELDS.every(key=>!(key in value));
 const gated=todayClient({ready:false}),off=await readDashboard(gated);assert.ok(none(off));assert.equal(gated.queries.some(text=>text.includes('"todayTotal"')),false);
 const failing=todayClient({fail:true}),failed=await readDashboard(failing);assert.ok(none(failed));assert.equal(failed.todayProfit,'4');assert.equal(failed.lastMonthRealizedProfit,'7');
 assert.deepEqual(failing.queries.filter(text=>/SAVEPOINT dashboard_today/.test(text)),['SAVEPOINT dashboard_today','ROLLBACK TO SAVEPOINT dashboard_today','RELEASE SAVEPOINT dashboard_today']);
 for(const bad of [{total:'n/a'},{principal:''},{total:null},{principal:'1e3'},{gross:'x'},{yesterday:null},{yesterday:'1,0'}]){const value=await readDashboard(todayClient(bad));assert.ok(none(value),JSON.stringify(bad))}
 const plain=await readDashboard(client([{...row,principalLoss:'4500'}]));assert.ok(none(plain),'a schema without the predicate omits the fields');
});
// The real-SQL proof holds the read verbatim.
test('R225 B10 scripts/database/Test-TodayCollected.sql holds TODAY_COLLECTED_SQL unchanged',()=>{
 const script=readFileSync(new URL('../../scripts/database/Test-TodayCollected.sql',import.meta.url),'utf8');
 assert.ok(script.includes(TODAY_COLLECTED_SQL),'scripts/database/Test-TodayCollected.sql must hold TODAY_COLLECTED_SQL unchanged');
});
