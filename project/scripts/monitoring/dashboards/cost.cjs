/* Dashboard 5 · Cost (mw-cost): month to date, refresh 1 h; every current Cost panel survives. */
'use strict';
const L = require('./lib.cjs');
const {DS, COLOR, col, target, pos, byName, steps, valueMap, jq, COST} = L;

/* COST-5 (owner review): no exchange-rate tile. TOTAL hosts today's panel 2 queries (visible, so they always
 * run) and the provider tiles read them through the Dashboard datasource; the FX rate stays applied in the
 * conversions, only not shown. The GCP budget has its own small tile.
 * Owner, 8 November 2026: Azure is no longer used (VM-01 deleted), so it leaves the Cost page: TOTAL hosts only
 * queries C (GCP), D (Railway) and E (FX), and the panel 2 chain loses its Azure steps. */
const HOST = 1;
const AZURE_REFS = ['A', 'B'];
const isAzureStep = t => t.id === 'calculateField' && /^Azure/.test(t.options.alias);
const costTargets = () => L.findPanel(COST, 2).targets.filter(t => !AZURE_REFS.includes(t.refId)).map(t => structuredClone(t));
function sourceChain() {
  const chain = structuredClone(L.findPanel(COST, 2).transformations).filter(t => !isAzureStep(t));
  for (const t of chain) {
    if (t.id === 'filterFieldsByName') t.options.include.names = t.options.include.names.filter(n => n !== 'Azure');
    if (t.id === 'organize') t.options.indexByName = {Category: 0, GCP: 1, Railway: 2};
  }
  if (JSON.stringify(chain).includes('Azure')) throw Error('Azure left in the Cost source chain');
  return chain;
}
const consumer = () => [{datasource: DS.dashboard, panelId: HOST, refId: 'A', withTransforms: false}];
const SGD = {unit: 'prefix:S$', decimals: 2};
// USD money (Anthropic, Railway detail): a US$ prefix, never Grafana's bare-$ currencyUSD.
const USD = {unit: 'prefix:US$', decimals: 2};
// Owner, 29 December 2026 (US$200 before): the Claude API monthly limit in USD (tile 65; see the Anthropic section below).
const ANTHROPIC_LIMIT_USD = 100;
const WINDOW = "usage_start_time >= TIMESTAMP('${__timeFrom:date:iso}') AND usage_start_time < TIMESTAMP('${__timeTo:date:iso}')";

function bigQueryBody(t, query) {
  const body = JSON.parse(t.url_options.data);
  body.query = query;
  return {...t.url_options, data: JSON.stringify(body)};
}

function total() {
  const chain = sourceChain().filter(t => t.id !== 'filterFieldsByName' && t.id !== 'organize');
  return {
    id: HOST, type: 'stat', title: 'Total · this month', gridPos: pos(0, 0, 8, 4),
    description: 'SGD. Available costs only: the sum of the platforms that answered (GCP for the selected dates, Railway for its billing cycle), Railway converted from USD at the current ECB USD/SGD reference rate. When a platform cannot be read its tile shows the error and this total is incomplete (it then covers only the other platform). Query host for the GCP and Railway tiles. The Claude API · US$' + ANTHROPIC_LIMIT_USD + ' limit tile (USD) is not included. The previous month\'s figure is below.',
    datasource: DS.mixed, targets: costTargets(),
    transformations: [...chain,
      {id: 'calculateField', options: {alias: 'This month', mode: 'reduceRow', reduce: {include: ['GCP', 'Railway'], reducer: 'sum'}, replaceFields: false}},
      {id: 'filterFieldsByName', options: {include: {names: ['This month']}}}],
    fieldConfig: {defaults: {color: {fixedColor: COLOR.text, mode: 'fixed'}, displayName: 'This month', ...SGD, noValue: 'No data', thresholds: steps([null, COLOR.ok])},
      overrides: []},
    options: L.statOptions({colorMode: 'value', reduceOptions: {calcs: ['lastNotNull'], fields: '', values: false}, ...L.SINGLE_VALUE})
  };
}

// Previous month to the same moment: today's panel 2 query C (GCP) with its own window, shifted by the panel's
// relative time now/M and time shift 1M. Railway has no past-cycle figure; Azure left the page (owner, 8 November 2026).
function lastMonth() {
  const gcp = L.liftTarget(COST, 2, 'C');
  if (!JSON.parse(gcp.url_options.data).query.includes(WINDOW)) throw Error('GCP query must keep the picker window');
  return {
    id: 9, type: 'stat', title: 'Last month, same day · GCP', gridPos: pos(0, 4, 8, 4),
    description: 'SGD. GCP from the 1st of the previous month to the same moment of that month (relative time now/M shifted 1M). Railway has no past-cycle figure (cycle only). A reference, not a forecast.',
    datasource: gcp.datasource, timeFrom: 'now/M', timeShift: '1M', hideTimeOverride: true,
    targets: [gcp],
    transformations: [{id: 'filterFieldsByName', options: {include: {names: ['GCP']}}}],
    fieldConfig: {defaults: {color: {fixedColor: COLOR.text, mode: 'fixed'}, displayName: 'GCP', ...SGD, noValue: 'No data', thresholds: steps([null, COLOR.ok])}, overrides: []},
    options: L.statOptions({colorMode: 'value', reduceOptions: {calcs: ['lastNotNull'], fields: '', values: false}})
  };
}

function platform(oldId, id, x, title) {
  const p = L.lift(COST, oldId, {id, gridPos: pos(x, 0, 8, 4), title, panelIds: {2: HOST}});
  // Echo COST-C1: the lifted wording named the retired stacked-bar panel.
  p.description = p.description.replace('Conversion and coverage are shown below.', 'A platform that cannot be read shows its error here.')
    .replace('SGD amount from the shared stacked-bar results.', 'SGD amount from TOTAL\'s shared queries.')
    .replace('Azure/GCP use selected dates;', 'GCP uses the selected dates;');
  if (/stacked-bar/.test(p.description)) throw Error('Platform panel ' + oldId + ' description still names the stacked bars');
  if (/Azure/.test(p.description)) throw Error('Platform panel ' + oldId + ' description still names Azure');
  if (!p.description.includes('SGD')) throw Error('Platform panel ' + oldId + ' description lost its currency');
  p.targets = consumer();
  p.transformations = [...sourceChain(), ...p.transformations];
  return p;
}

const BUDGET = 'GCP budget (billing account) / day';
const DAILY_SERIES = [['GCP', '#FF9830']];
const BUDGET_URL = 'https://billingbudgets.googleapis.com/v1/billingAccounts/0125EC-78CB0F-A74AAD/budgets';
const budgetQuery = () => '(\n' + jq('budget.jq') + ')';
// Budget tile: "S$20.00 / month · Budget-GCP · whole billing account"; no Budget-GCP is "no budget", never 0.
function budgetCellSelector() {
  return 'def money: (. * 100 | round) as $c | ($c / 100 | floor) as $u | ($u | tostring) + "." + (($c - $u * 100) | tostring | if length < 2 then "0" + . else . end);\n' +
    budgetQuery() + ' |\n{Category: "Reported costs", Budget: (if .Kind == "specified" then "S$" + (.SGD | money) + " / month · " + .Name + " · " + .Scope ' +
    'elif .Kind == "last period" then "last period amount · " + .Name + " · " + .Scope else "no budget" end)}';
}
function budgetTile() {
  return L.stat({id: 8, title: 'GCP budget', gridPos: pos(8, 4, 8, 4),
    description: 'The GCP budget Budget-GCP read live from the Cloud Billing Budget API: monthly amount, name and scope. It covers the whole billing account, while GCP on this page is this project only; no such budget reads "no budget", never 0. The red dashed line of the daily chart is this amount ÷ the days of the month.',
    targets: [target('A', DS.gcp, BUDGET_URL, budgetCellSelector(), [col('Category', 'Category', 'string'), col('Budget', 'GCP budget', 'string')])],
    defaults: {color: {mode: 'fixed', fixedColor: COLOR.info}, mappings: [L.nullMap('No report')], noValue: 'No report'},
    // FINAL4-1: money and info text carry no fill (colour mode none), so the theme text keeps full contrast.
    options: {reduceOptions: {calcs: ['last'], fields: L.namedFields(['GCP budget']), values: false}, textMode: 'value', colorMode: 'none', text: L.TEXT_TILE}});
}
// Budget line rows: one per Singapore date of the last 32 (the month the picker shows at most), each the
// monthly amount ÷ the days of that date's month; no row (no line) unless a fixed amount exists. The series
// is labelled billing account, so a budget narrowed to projects or services fails visibly instead.
const DAILY_DAYS = 32;
const DAY_KEYS = 'def sgtdays: (now | ((. + 28800) / 86400 | floor) * 86400 - 28800) as $t | range(0; ' + DAILY_DAYS + ') | $t - . * 86400;\n';
function budgetLineSelector() {
  return DAY_KEYS + 'def monthdays: (. + 28800 | gmtime) as $g | ((([$g[0], $g[1] + 1, 1, 0, 0, 0, 0, 0] | mktime) - ([$g[0], $g[1], 1, 0, 0, 0, 0, 0] | mktime)) / 86400);\n' +
    budgetQuery() + ' as $b |\nif $b.Kind != "specified" then empty elif $b.Scope != "whole billing account" then error("GCP budget scope is " + $b.Scope + ", not the whole billing account") else sgtdays | {Time: ((. + 43200) * 1000), Budget: ($b.SGD / monthdays)} end';
}
/* COST-6 (owner review): one daily chart in SGD over the dashboard's range (month to date by default, the owner's
 * billing month for GCP). Owner, 8 November 2026: Azure left the page, so GCP is the only series. Every query keys
 * its rows by the Singapore date at 12:00 SGT (epoch ms; noon, so each date's bar sits inside its day and the
 * month's first bar is not cut at the range start, FINAL2-8) under one field Time, so the merge transformation
 * puts one date on one row with the budget line. Railway is left out: its estimate exists only from its billing
 * cycle's start (mid-month), so it would not cover the same days. A query that fails leaves its field out, so no
 * series is drawn for it and the panel shows the error badge; nothing is drawn as zero for a failed provider. */
function dailyCost() {
  // The tiles' BigQuery window over the picker's range, grouped by Singapore date.
  const g = L.liftTarget(COST, 201);
  if (!JSON.parse(g.url_options.data).query.includes(WINDOW)) throw Error('GCP daily query must keep the picker window');
  const gcp = {...g, refId: 'C',
    root_selector: '[\n' + g.root_selector + '] | if any(.[]; .Currency != null and .Currency != "SGD") then error("Unexpected GCP currency") else\n' +
      '  map(select(.Net != null and .Date != null)) | group_by(.Date)[] | {Time: (.[0].Date + 43200000), GCP: (map(.Net) | add)} end',
    columns: [col('Time', 'Time', 'timestamp_epoch'), col('GCP', 'GCP')]};
  const budget = target('F', DS.gcp, BUDGET_URL, budgetLineSelector(), [col('Time', 'Time', 'timestamp_epoch'), col('Budget', BUDGET)]);
  return L.timeseries({id: 6, title: 'Daily cost · this month', gridPos: pos(0, 8, 16, 15),
    description: 'SGD per date over the selected range (month to date by default, the billing month of GCP): GCP (orange, BigQuery billing export, net = cost + credits per Singapore date, same 100 MB billed-query cap). Railway is not drawn: its estimate covers only its own billing cycle, which starts mid-month (see the Railway tile). An export that cannot be read shows the panel error badge and draws no bars, never zero; a day GCP has not reported draws no bar. Red dashed line = the GCP budget Budget-GCP (Budget API, monthly SGD amount) ÷ the days of that month, drawn only when it has a fixed amount. The budget covers the whole billing account while the GCP bars are this project only (the export is filtered to clever-oasis-508610-n7), so the line is a reference, not like-for-like if another project bills to the account.',
    targets: [gcp, budget], datasource: DS.gcp,
    transformations: [{id: 'merge', options: {}},
      {id: 'filterFieldsByName', options: {include: {names: ['Time', ...DAILY_SERIES.map(([name]) => name), BUDGET]}}},
      {id: 'organize', options: {indexByName: {Time: 0, GCP: 1, [BUDGET]: 2}}},
      {id: 'sortBy', options: {fields: {}, sort: [{desc: false, field: 'Time'}]}}],
    defaults: {...SGD, min: 0, noValue: 'No data', custom: {drawStyle: 'bars', fillOpacity: 80, lineWidth: 1, stacking: {group: 'A', mode: 'normal'}}},
    overrides: [...DAILY_SERIES.map(([name, color]) => byName(name, {color: {fixedColor: color, mode: 'fixed'}})),
      byName(BUDGET, {color: {fixedColor: 'red', mode: 'fixed'}, 'custom.drawStyle': 'line', 'custom.lineStyle': {dash: [10, 10], fill: 'dash'},
        'custom.fillOpacity': 0, 'custom.lineWidth': 2, 'custom.stacking': {group: 'A', mode: 'none'}})],
    // A date without a GCP row or a budget row is null after the merge: keep zeros out of the tooltip.
    options: {tooltip: {hideZeros: true, mode: 'multi', sort: 'none'}}});
}

function byService() {
  const t = structuredClone(L.findPanel(COST, 2).targets[2]);
  const category = "CASE WHEN STARTS_WITH(service.description,'Cloud SQL') THEN 'Cloud SQL' WHEN STARTS_WITH(service.description,'Cloud Run') THEN 'Cloud Run' " +
    "WHEN STARTS_WITH(service.description,'Vertex AI') THEN 'Vertex AI' WHEN service.description='Compute Engine' THEN 'Compute Engine' " +
    "WHEN STRPOS(service.description,'Monitoring')>0 OR STRPOS(service.description,'Logging')>0 THEN 'Monitoring and Logging' " +
    "WHEN STRPOS(service.description,'Network')>0 THEN 'Networking' WHEN STRPOS(service.description,'Firestore')>0 THEN 'Firestore' " +
    "WHEN service.description='Cloud Storage' THEN 'Cloud Storage' ELSE 'other' END";
  const query = "DECLARE export_table STRING;\nSET export_table=(SELECT table_name FROM `clever-oasis-508610-n7.mw_cloud_billing.INFORMATION_SCHEMA.TABLES` WHERE STARTS_WITH(table_name,'gcp_billing_export_resource_v1_') ORDER BY table_name LIMIT 1);\n" +
    "IF export_table IS NULL THEN\n SELECT CAST(NULL AS STRING) AS Service, CAST(NULL AS FLOAT64) AS Gross, CAST(NULL AS FLOAT64) AS Credits, 'SGD' AS Currency;\nELSE\n" +
    " EXECUTE IMMEDIATE FORMAT('''SELECT " + category + " AS Service, SUM(cost) AS Gross, SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c),0)) AS Credits, currency AS Currency " +
    "FROM `clever-oasis-508610-n7.mw_cloud_billing.%s` WHERE project.id='clever-oasis-508610-n7' AND " + WINDOW + " GROUP BY Service, Currency''',export_table);\nEND IF;";
  if (query.replace(/%s/g, '').includes('%')) throw Error('Unescaped % inside FORMAT');
  return L.table({id: 7, title: 'GCP by service · net', gridPos: pos(16, 8, 8, 15),
    description: 'SGD. BigQuery billing export for the selected dates grouped by service: cost before credits per service (Vertex AI is the variable line) and one Credits row, so the total is the net cost. Same 100 MB billed-query cap; a missing export shows no rows, not zero.',
    targets: [{...t, refId: 'A', root_selector: jq('gcp-by-service.jq'), columns: [col('Service', 'Service', 'string'), col('SGD', 'SGD')], url_options: bigQueryBody(t, query)}],
    // FINAL2-8: Service first with the room it needs, the amount in a narrow right column.
    transformations: [{id: 'organize', options: {indexByName: {Service: 0, SGD: 1}}}],
    defaults: {...SGD, noValue: 'No data'},
    overrides: [byName('SGD', {'custom.width': 110})],
    options: {footer: {countRows: false, fields: ['SGD'], reducer: ['sum'], show: true}}});
}

// NOW-12: one-line source descriptions for the lifted provider panels that had none.
const DESCRIPTIONS = {
  202: 'GCP billing export (BigQuery) cost before credits, SGD, from the daily resource detail below.',
  203: 'GCP credits (SGD) from the billing export daily resource detail below.',
  204: 'GCP net cost (cost + credits, SGD) from the billing export daily resource detail below.',
  205: 'How the GCP billing export is read and why a missing export shows no data, not zero.',
  302: 'Railway accrued resource usage (USD) for the current billing cycle, from the billing period table.',
  301: 'Railway workspace billing period and accrued usage (GraphQL API), current cycle only.',
  303: 'How the Railway estimate is built from published rates.'
};
// Echo COST-C5: lifted wording that names a retired system (AppSheet is retired; the export is this project's).
const DESCRIPTION_FIXES = {201: ['Restricted to the AppSheet project;', 'Restricted to project ' + L.PROJECT + ';']};
function fixDescription(p) {
  const fix = DESCRIPTION_FIXES[p.id];
  if (!fix) return p;
  if (!p.description.includes(fix[0])) throw Error('Panel ' + p.id + ' description changed; review DESCRIPTION_FIXES');
  return {...p, description: p.description.replace(...fix)};
}
// Collapsed provider rows: today's panels unchanged, moved under their row with relative positions kept.
// FINAL2-2: lifted titles shortened to one line on a phone.
const ROW_TITLES = {206: 'GCP · daily cost (SGD)',
  302: 'Railway · accrued usage', 301: 'Railway · billing period', 304: 'Railway · resources (USD est.)', 305: 'Railway · daily estimate (USD)'};
function providerRow(id, title, y, oldRowId, ids) {
  const oldRow = L.findPanel(COST, oldRowId);
  const children = ids.map(old => {
    const p = L.findPanel(COST, old);
    return L.lift(COST, old, {id: old, gridPos: pos(p.gridPos.x, y + 1 + p.gridPos.y - oldRow.gridPos.y - 1, p.gridPos.w, p.gridPos.h),
      title: ROW_TITLES[old] || p.title, panelIds: {201: 201, 301: 301}});
  }).map(p => (p.description ? p : {...p, description: DESCRIPTIONS[p.id]})).map(fixDescription);
  return L.row({id, title, gridPos: pos(0, y, 24, 1), collapsed: true, panels: children});
}

function rules() {
  return L.text({id: 40, title: 'Unchanged rules of reading', gridPos: pos(0, 23, 24, 4),
    description: 'How to read every figure on this dashboard: GCP groups by Singapore date, Railway always shows its current cycle and the Claude API tile the current UTC calendar month in complete UTC days (up to yesterday, UTC; today appears after 07:00 Bangkok), so the top rows are not a common-period invoice. There is no forecast: the previous-month figure and the budget line are references. Refresh hourly; frequent manual refreshes can reach provider limits.',
    // Echo COST-C4: short enough for the 4-row tile on a phone without scrolling (test_build_dashboards.cjs).
    content: 'Delayed, provisional; no data is not zero; not an invoice. ' +
      'The Claude API tile is USD against its US$' + ANTHROPIC_LIMIT_USD + ' monthly limit (UTC month, to yesterday) and is not in the SGD total.'});
}

/* Owner, 8 November 2026 ("switch Railway to US$"): every USD money unit on the page is prefix:US$ with 2 decimals,
 * as the Anthropic panels (Grafana's currencyUSD shows a bare $ that could read as SGD). The lifted Railway detail
 * panels carried currencyUSD in their defaults; any override carrying it is converted the same way. */
function usdPrefix(panel) {
  const fix = config => { if (config && config.unit === 'currencyUSD') Object.assign(config, USD); };
  if (panel.fieldConfig) {
    fix(panel.fieldConfig.defaults);
    for (const o of panel.fieldConfig.overrides || []) {
      const unit = o.properties.find(p => p.id === 'unit' && p.value === 'currencyUSD');
      if (!unit) continue;
      unit.value = USD.unit;
      const decimals = o.properties.find(p => p.id === 'decimals');
      if (decimals) decimals.value = USD.decimals; else o.properties.push({id: 'decimals', value: USD.decimals});
    }
  }
  for (const child of panel.panels || []) usdPrefix(child);
  return panel;
}

// COLOUR-1: money is neutral (theme text) on every stat, including the lifted provider tiles that carried
// provider colours (an orange GCP figure read as a warning). The budget comparison would need the budget in
// the same query, so no money tile is coloured by it.
function neutralMoney(panel) {
  if (panel.type === 'stat') panel.fieldConfig.defaults.color = {mode: 'fixed', fixedColor: COLOR.text};
  for (const child of panel.panels || []) neutralMoney(child);
  return panel;
}

/* R090 (owner, 22 October 2026), R091, R093 (owner Option A): the in-app chat's usage and cost. Text and token counts
 * come straight from loan_manager_prod through Grafana PDC (monitoring.pwa_chat_recent_turns_v1 and
 * monitoring.pwa_chat_usage_v1, V108); nothing is copied to Cloud Monitoring. Cost = uncached input, cached input
 * and output plus thinking tokens at the unit prices in model-prices.json (SGD per million tokens: Vertex AI's billed
 * prices for Gemini, Anthropic's Claude API prices for Claude, owner 8 November 2026), the one
 * price rule of every chat panel below (priced(), so the panels cannot drift apart). */
const PRICES = require('../model-prices.json');
const PRICE_TABLE = '(VALUES ' + Object.entries(PRICES.models).map(([model, p]) => "('" + model + "', " + p.input + ', ' + p.cached + ', ' + p.output + ')').join(', ') +
  ') AS p(model, input, cached, output)';
// SQL cost in SGD of a row with input_tokens (cached part included), cached_tokens, output_tokens and thinking_tokens.
function priced(q) {
  return '((' + q + '.input_tokens - coalesce(' + q + '.cached_tokens, 0)) * p.input + coalesce(' + q + '.cached_tokens, 0) * p.cached\n' +
    '    + (' + q + '.output_tokens + coalesce(' + q + '.thinking_tokens, 0)) * p.output) / 1000000.0';
}
const PRICE_TEXT = Object.entries(PRICES.models).map(([model, p]) => model + ' S$' + p.input.toFixed(2) + ' input, S$' + p.cached.toFixed(2) + ' cached, S$' + p.output.toFixed(2) + ' output').join('; ');
const sqlTarget = rawSql => ({refId: 'A', datasource: L.DS.chatQuestions, editorMode: 'code', format: 'table', rawQuery: true, rawSql});
// Month to date: the picker's start (now/M, Asia/Bangkok) as the function's p_since.
const USAGE = 'monitoring.pwa_chat_usage_v1($__timeFrom()) u';

function turnsSql() {
  return ['SELECT q.asked_at AS "Asked", q.question AS "Question", q.model AS "Model",',
    "  CASE WHEN q.status = 'failed' THEN q.error_code ELSE q.status END AS \"Outcome\",",
    '  q.rounds AS "Rounds", q.latency_ms / 1000.0 AS "Time",',
    '  q.input_tokens - coalesce(q.cached_tokens, 0) AS "Input", q.output_tokens + coalesce(q.thinking_tokens, 0) AS "Output",',
    '  round(' + priced('q') + ', 4) AS "Cost (SGD)"',
    'FROM monitoring.pwa_chat_recent_turns_v1(10) q',
    'LEFT JOIN ' + PRICE_TABLE + ' ON p.model = q.model',
    'ORDER BY q.asked_at DESC'].join('\n');
}
function usageSql() {
  // An unpriced model makes the estimate unknown (null, "No price"), never an understated total.
  return ['SELECT coalesce(sum(u.turns), 0) AS "Turns", coalesce(sum(u.failed), 0) AS "Failed",',
    '  CASE WHEN bool_or(p.model IS NULL) THEN NULL ELSE coalesce(round(sum(' + priced('u') + '), 2), 0) END AS "Est. cost",',
    '  CASE WHEN bool_or(p.model IS NULL) OR coalesce(sum(u.turns), 0) = 0 THEN NULL',
    '    ELSE round(sum(' + priced('u') + ') / sum(u.turns), 4) END AS "Per turn"',
    'FROM ' + USAGE,
    'LEFT JOIN ' + PRICE_TABLE + ' ON p.model = u.model'].join('\n');
}
function byModelSql() {
  return ['SELECT u.model AS "Model", u.turns AS "Turns", u.failed AS "Failed",',
    '  u.input_tokens - coalesce(u.cached_tokens, 0) AS "Input", u.cached_tokens AS "Cached",',
    '  u.output_tokens + coalesce(u.thinking_tokens, 0) AS "Output + thinking",',
    '  round(' + priced('u') + ', 4) AS "Cost (SGD)"',
    'FROM ' + USAGE,
    'LEFT JOIN ' + PRICE_TABLE + ' ON p.model = u.model',
    'ORDER BY u.turns DESC, u.model'].join('\n');
}
const CHAT_Y = 27;
const USAGE_H = 8, TURNS_H = 15;
const SOURCE = 'read live from loan_manager_prod through Grafana PDC (not stored in Cloud Monitoring)';
const COST_RULE = 'Cost = input, cached input and output + thinking tokens (thinking bills as output; every round of a turn, tool calls included) at the unit prices in model-prices.json (Claude API prices for Claude models, converted at a fixed rate; Vertex AI billed prices for Gemini), SGD per million tokens: ' + PRICE_TEXT + '.';
// Where each model's billed cost is shown: Claude on the Claude API tile and the Anthropic row (USD), Gemini on GCP by service.
const BILLED_TRUTH = 'An estimate: the billed truth is the Claude API · US$' + ANTHROPIC_LIMIT_USD + ' limit tile and the collapsed Anthropic row (USD) for Claude models, the Vertex AI line of GCP by service · net for Gemini.';
function month() {
  const names = ['Turns', 'Failed', 'Est. cost', 'Per turn'];
  const panel = L.stat({id: 51, title: 'In-app chat · this month', gridPos: pos(0, CHAT_Y + 1, 8, USAGE_H),
    description: 'The selected range (month to date by default): chat turns (Turns = answered and failed, as on Now and PWA & APIs; a question that got no reply is not counted), failed turns (orange above 0) and the estimated cost, in total and per turn, from monitoring.pwa_chat_usage_v1, ' + SOURCE + '. ' + COST_RULE + ' A model without a price shows No price. ' + BILLED_TRUTH,
    targets: [sqlTarget(usageSql())],
    transformations: [{id: 'filterFieldsByName', options: {include: {names}}}],
    defaults: {color: L.NEUTRAL, noValue: 'No report', mappings: []},
    overrides: [byName('Turns', {color: L.NEUTRAL}), byName('Failed', L.problemColor('orange')),
      byName('Est. cost', {color: L.NEUTRAL, unit: 'prefix:S$', decimals: 2, mappings: [L.nullMap('No price')]}),
      byName('Per turn', {color: L.NEUTRAL, unit: 'prefix:S$', decimals: 4, mappings: [L.nullMap('—')]})],
    options: {reduceOptions: {calcs: ['lastNotNull'], fields: '', values: false}}});
  return panel;
}
function byModel() {
  return L.table({id: 52, title: 'In-app chat · by model', gridPos: pos(8, CHAT_Y + 1, 16, USAGE_H),
    description: 'One row per model over the selected range (month to date by default) from monitoring.pwa_chat_usage_v1, ' + SOURCE + ': turns, failed turns (orange above 0), Input = uncached input tokens, Cached = cached input, Output + thinking = generated tokens, and the estimated cost. ' + COST_RULE + ' The footer sums the cost. ' + BILLED_TRUTH,
    targets: [sqlTarget(byModelSql())],
    defaults: {noValue: 'No turns', decimals: 0, unit: 'none', custom: {align: 'auto', cellOptions: {type: 'auto'}, inspect: false}},
    overrides: [byName('Model', {'custom.width': 140}), byName('Turns', {'custom.width': 60}),
      byName('Failed', {'custom.width': 60, ...L.problemColor('orange'), 'custom.cellOptions': {type: 'color-background', mode: 'basic'}}),
      ...['Input', 'Cached'].map(name => byName(name, {unit: 'short', 'custom.width': 80})),
      byName('Output + thinking', {unit: 'short', 'custom.width': 130}),
      byName('Cost (SGD)', {unit: 'prefix:S$', decimals: 2, 'custom.width': 100})],
    options: {cellHeight: 'md', footer: {show: true, reducer: ['sum'], fields: ['Cost (SGD)'], countRows: false}}});
}
// Outcome cell: Answered and a pending turn neutral, any failure (an error code or no reply) on the Degraded fill.
const OUTCOME_TEXT = {...L.CHAT_OUTCOMES, ok: 'Answered', pending: 'Pending', unanswered: 'No reply'};
function questions() {
  const outcome = Object.entries(OUTCOME_TEXT).map(([code, text]) => [code, text, code === 'ok' || code === 'pending' ? COLOR.info : COLOR.degraded]);
  const panel = L.table({id: 50, title: 'In-app chat · last 10 questions', gridPos: pos(0, CHAT_Y + 1 + USAGE_H, 24, TURNS_H),
    description: 'The 10 latest in-app chat questions (Chat in the PWA), newest first, from monitoring.pwa_chat_recent_turns_v1, ' + SOURCE + '. Outcome = Answered, the error the asker saw (orange), No reply (the claim expired without one) or Pending; Rounds = model rounds; Time = the turn\'s duration; Input = uncached input tokens; Output = generated tokens including thinking. ' + COST_RULE + ' The footer sums the listed questions.',
    targets: [sqlTarget(turnsSql())],
    defaults: {noValue: 'No questions', decimals: 0, unit: 'none', custom: {align: 'auto', cellOptions: {type: 'auto'}, inspect: false}},
    overrides: [byName('Asked', {unit: 'dateTimeAsLocal', 'custom.width': 150}),
      byName('Question', {'custom.cellOptions': {type: 'auto', wrapText: true}, 'custom.minWidth': 220}),
      byName('Model', {'custom.width': 120, mappings: [L.nullMap('—')]}),
      byName('Outcome', {'custom.width': 110, mappings: valueMap(outcome), 'custom.cellOptions': {type: 'color-background', mode: 'basic'},
        color: {mode: 'fixed', fixedColor: COLOR.info}}),
      byName('Rounds', {'custom.width': 60, mappings: [L.nullMap('—')]}),
      byName('Time', {unit: 's', decimals: 1, 'custom.width': 70, mappings: [L.nullMap('—')]}),
      ...['Input', 'Output'].map(name => byName(name, {unit: 'short', 'custom.width': 80})),
      byName('Cost (SGD)', {unit: 'prefix:S$', decimals: 2, 'custom.width': 100})],
    options: {cellHeight: 'md', footer: {show: true, reducer: ['sum'], fields: ['Cost (SGD)'], countRows: false}}});
  return [L.row({id: 49, title: 'In-app chat · usage and cost', gridPos: pos(0, CHAT_Y, 24, 1)}), month(), byModel(), panel];
}
/* Owner request (8 November 2026): Anthropic's billed Claude API cost, beside the chat's own estimate above.
 * Read live from the Admin API cost report (USD, UTC days, the whole Anthropic organization) through
 * datasource mw-anthropic-cost; its Admin key is the encrypted field, canonical copy in Secret Manager
 * mw-anthropic-admin-cost-key. limit=31 covers a month; a longer range errors rather than undercounting.
 * Live read (8 November 2026): the report returns complete UTC days only (the start rounds up to the next UTC
 * midnight, the end down), so today's cost appears after 00:00 UTC (07:00 Bangkok), and a range without one
 * complete UTC day is refused (HTTP 400).
 * Owner, 8 November 2026: "Limit is 200 usd and keep it in USD. Don't include in total amount, but keep it separate
 * on the upper part of the dashboard." So the top tile 65 shows the current UTC calendar month against the limit with
 * its own query (a collapsed row's panels do not run), in USD and never in the SGD total; the collapsed row 60
 * keeps the detail by model and type for the selected range (its table query; stat 61 sums it). The tile reads a
 * rolling 31 days (now/M would hold no complete UTC day from the 1st, 00:00 Bangkok, to the 2nd, 07:00, and fail)
 * and its selector keeps the current UTC month's days; the start rounds up, so at most 31 buckets. */
// Limit used: orange from 80 % of the limit, red from 100 % (COLOUR-1 class limit).
const ANTHROPIC_WARN_PERCENT = 80;
const ANTHROPIC_H = 10;
const ANTHROPIC_DETAIL = 62;
const ANTHROPIC_FIELD = 'Claude API USD';
// Echo COST-A2: the amount is named by what it covers (complete UTC days); COST-A1: US$ prefix, never read as SGD.
const ANTHROPIC_MONTH_FIELDS = ['To yesterday (UTC)', 'Limit used'];
const ANTHROPIC_REPORT = 'https://api.anthropic.com/v1/organizations/cost_report?starting_at=' + L.FROM + '&ending_at=' + L.TO + '&bucket_width=1d&limit=31';
const ANTHROPIC_URL = ANTHROPIC_REPORT + '&group_by%5B%5D=description';
const ANTHROPIC_OPTIONS = {method: 'GET', headers: [{key: 'anthropic-version', value: '2023-06-01'}]};
const ANTHROPIC_SOURCE = 'Anthropic\'s billed Claude API cost from the Admin API cost report, USD, every API key and workspace of the organization';
// Live read, 8 November 2026: the report holds complete UTC days only.
const ANTHROPIC_DAYS = 'complete UTC days only, so up to yesterday (UTC); today\'s cost appears after 07:00 Bangkok';
function anthropicMonth() {
  const [usd, share] = ANTHROPIC_MONTH_FIELDS;
  return L.stat({id: 65, title: 'Claude API · US$' + ANTHROPIC_LIMIT_USD + ' limit', gridPos: pos(16, 4, 8, 4), timeFrom: 'now-31d', hideTimeOverride: true,
    // Echo COST-A3: "up to yesterday (UTC)" once, then the 1st, then the total.
    description: 'Anthropic\'s billed Claude API cost for the current UTC calendar month, whatever the selected range, every API key and workspace of the organization, against the owner\'s US$' + ANTHROPIC_LIMIT_USD +
      ' monthly limit: ' + usd + ' in USD and Limit used (orange from ' + ANTHROPIC_WARN_PERCENT + ' %, red from 100 %). Complete UTC days only, so up to yesterday (UTC); today\'s cost appears after 07:00 Bangkok. ' +
      'On the 1st it is 0. Not included in the SGD total. Admin API cost report over the last 31 days, kept to this UTC month; detail by model in the collapsed Anthropic row.',
    targets: [target('A', DS.anthropic, ANTHROPIC_REPORT, jq('anthropic-cost-month.jq', {LIMIT: ANTHROPIC_LIMIT_USD}),
      [col('USD', usd), col('Share', share)], {options: ANTHROPIC_OPTIONS})],
    defaults: {noValue: 'No data', mappings: [], color: {mode: 'fixed', fixedColor: COLOR.text}},
    // Value colour mode: the money text keeps the theme text colour (transparent would hide it).
    overrides: [byName(usd, {...USD, color: {mode: 'fixed', fixedColor: COLOR.text}}),
      byName(share, {unit: 'percent', decimals: 0, color: {mode: 'thresholds'}, thresholds: steps([null, COLOR.ok], [ANTHROPIC_WARN_PERCENT, COLOR.degraded], [100, COLOR.down])})],
    // Two rows at the text-tile size so both fit a 4-row tile; the value is coloured, never the tile (money stays neutral).
    options: {colorMode: 'value', textMode: 'value_and_name', text: L.TEXT_TILE, reduceOptions: {calcs: ['lastNotNull'], fields: '', values: false}}});
}
function anthropicRow(y) {
  const top = y + 1;
  const total = L.stat({id: 61, title: 'Claude API · selected range', gridPos: pos(0, top, 8, 4),
    description: 'Sum of the table beside it: ' + ANTHROPIC_SOURCE + ', for the selected range (month to date by default): ' + ANTHROPIC_DAYS + '.',
    datasource: DS.dashboard, targets: [{datasource: DS.dashboard, panelId: ANTHROPIC_DETAIL, refId: 'A', withTransforms: false}],
    transformations: [{id: 'filterFieldsByName', options: {include: {names: [ANTHROPIC_FIELD]}}}],
    defaults: {displayName: ANTHROPIC_FIELD, ...USD, noValue: 'No data'},
    options: {colorMode: 'value', textMode: 'value', reduceOptions: {calcs: ['sum'], fields: '', values: false}}});
  const note = L.text({id: 64, title: 'How to read Anthropic cost', gridPos: pos(0, top + 4, 8, ANTHROPIC_H - 4),
    description: 'What the Anthropic figures include.',
    content: 'Billed **Claude API** cost in USD for every API key and workspace in the Anthropic organization, by UTC day: ' + ANTHROPIC_DAYS + '. ' +
      'The limit tile at the top counts the UTC calendar month. ' +
      'Prepaid credit balance, invoice credits and taxes are not shown. The **In-app chat** row above is MW Credit\'s own token estimate ' +
      'for the PWA chat only. [Open Claude Console cost](https://platform.claude.com/cost).'});
  const detail = L.table({id: ANTHROPIC_DETAIL, title: 'Claude API · by model', gridPos: pos(8, top, 16, ANTHROPIC_H),
    description: 'The selected range by model and cost type (input, cached and output tokens; web search; code execution), summed over the days: ' + ANTHROPIC_SOURCE + '; ' + ANTHROPIC_DAYS + '. A range without one complete UTC day (month to date on the 1st, or before 07:00 Bangkok on the 2nd) returns an error from Anthropic. The footer sums the cost.',
    targets: [target('A', DS.anthropic, ANTHROPIC_URL, L.jq('anthropic-cost-detail.jq'),
      [col('Model', 'Model', 'string'), col('Type', 'Type', 'string'), col('USD', ANTHROPIC_FIELD)],
      {options: ANTHROPIC_OPTIONS})],
    defaults: {noValue: 'No cost', decimals: 2, custom: {align: 'auto', cellOptions: {type: 'auto'}, inspect: false}},
    overrides: [byName('Model', {'custom.width': 120}), byName('Type', {'custom.width': 130, 'custom.cellOptions': {type: 'auto', wrapText: true}}),
      byName(ANTHROPIC_FIELD, {...USD, 'custom.width': 90})],
    options: {cellHeight: 'md', footer: {show: true, reducer: ['sum'], fields: [ANTHROPIC_FIELD], countRows: false}}});
  return L.row({id: 60, title: 'Anthropic · Claude API · billed cost (USD)', gridPos: pos(0, y, 24, 1), collapsed: true, panels: [total, note, detail]});
}
const PROVIDERS_Y = CHAT_Y + 1 + USAGE_H + TURNS_H;

// Owner, 8 November 2026: Azure removed (no longer used); the Claude API month against its limit on the second row.
function build() {
  return L.dashboard({uid: 'mw-cost', description: 'Cloud spending month to date in SGD (GCP and Railway) with every provider detail in collapsed rows; the Claude API UTC month (complete UTC days) in USD against its US$' + ANTHROPIC_LIMIT_USD + ' limit, kept out of the SGD total.',
    time: {from: 'now/M', to: 'now'}, refresh: '1h',
    timepicker: {refresh_intervals: ['1h', '2h', '1d']},
    panels: [total(), platform(6, 3, 8, 'GCP'), platform(7, 4, 16, 'Railway'), lastMonth(), budgetTile(), anthropicMonth(), dailyCost(), byService(),
      rules(), ...questions(),
      providerRow(20, L.findPanel(COST, 307).title, PROVIDERS_Y, 307, [202, 203, 204, 205, 207, 206, 201]),
      providerRow(30, L.findPanel(COST, 308).title, PROVIDERS_Y + 1, 308, [302, 301, 303, 304, 305]),
      anthropicRow(PROVIDERS_Y + 2)].map(neutralMoney).map(usdPrefix)});
}
module.exports = {build, HOST, ANTHROPIC_LIMIT_USD};
