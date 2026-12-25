/* Dashboard 3 · Agent & Receipts (mw-agent): Debian-backed, last 6 hours, refresh 1 m. */
'use strict';
const L = require('./lib.cjs');
const {DS, COLOR, col, target, pos, byName, byRef, AGE, steps, valueMap, monitoringUrl, customFilter, jq} = L;

const wt = component => monitoringUrl(customFilter('worker_timing', {component}));
const ops = (refId, component, fields) => target(refId, DS.gcp, wt(component), jq('ops-health.jq', {FIELDS: fields}), fields.map(f => col(f.label, f.label)));

/* AGENT-ROWS (owner review): the page is grouped into titled rows by component, and every tile title names
 * its component, so no tile is ambiguous. Panel ids are kept; rows 20-24 and tile 12 are new. R091: the Partner
 * conversation row (22, tiles 3, 4, 5 and 15) is gone with the Instagram conversation; the rows below moved up. */
// R166: the group chat summary row (25, tiles 26-33) after the recognizer; the workers timeline gains its lane (height 10).
// Echo's grid with the heights the READ-1 layout model needs at 32 px values (3 values h7, 2 values h5, 5 values h10).
// A state field (0 Down, 1 OK, 2 Degraded, 3 Paused, 4 Unknown on their colours): an override on that field alone, never the
// panel defaults, which Grafana 13.4 also applies to the panel's numeric fields.
const stateField = () => ({mappings: L.stateMappings(L.STATE_TEXT, 'No report'), color: {mode: 'fixed', fixedColor: COLOR.unknown}});
// R177: the receipt first-time-right chart and tile (34, 35) below the pipeline tiles; the later rows move down by 9.
// R204: the Review app row (36, tiles 37-41) after the group chat row; the workers timeline gains the Review watch lane.
// R242: the three receipt stage panels (42-44) below the first-time-right panels (+27) and the Muse row (45, tiles 46-52)
// after the Review app row (+23).
const ROW = {pipeline: 0, recognizer: 52, groupChat: 64, reviewApp: 88, muse: 101, workers: 129, connectivity: 140};

// LIVE-12: one six-value stat built like Now 4 (same queries: group-scanning.jq and receipt-pipeline.jq per
// stage field), stage names per AGENT-2 shortened for the larger text; today's panel 108 beside it as panel 2.
function pipeline() {
  const y = ROW.pipeline;
  const reviews = L.stat({id: 14, title: 'Receipts · ingress reviews', gridPos: pos(0, y + 13, 8, 3),
    description: 'Debian receipt pipeline snapshot receipt_pipeline{ingress_review_open}: ingress items waiting for review; orange above 0.',
    targets: [target('A', DS.gcp, monitoringUrl(customFilter('receipt_pipeline')), L.receiptFields([['ingress_review_open', 'Open ingress reviews']]),
      [col('ingress_review_open', 'Open ingress reviews')])],
    defaults: {mappings: [L.nullMap('No report')], thresholds: steps([null, COLOR.ok], [1, COLOR.degraded])},
    options: {reduceOptions: {calcs: ['last'], fields: '', values: false}, ...L.SINGLE_VALUE}});
  return [L.row({id: 20, title: 'Receipt pipeline · Instagram to recorded payment', gridPos: pos(0, y, 24, 1)}),
    require('./now.cjs').stagesStat({id: 1, title: 'Receipt pipeline · stages', gridPos: pos(0, y + 1, 8, 12), scan: 'Group scan · last run',
      stages: [['pending_images', 'Extraction waiting', 'stalled'], ['unnotified_holds', 'Validation holds', 'red'],
        ['pending_reviews', 'Reviews waiting', 'overdue'], ['unconfirmed_postings', 'Posting unconfirmed', 'red'],
        ['failed_notifications', 'Notify failures', 'red']],
      description: 'Instagram to recorded payment, Debian receipt pipeline snapshot (receipt_pipeline) and IG scan timing (worker_timing polling): group scan last run, receipts waiting for extraction, validation holds, reviewer decisions waiting, unconfirmed payment postings and notification failures. Every stage is coloured by its health: group scan by the IG polling state (green OK, orange Degraded, red Down, blue Paused) with the last completion time (ICT); extraction waiting green unless the oldest waiting image is older than 10 minutes (orange, stalled); reviews waiting green unless a review is overdue (orange), waiting itself is normal work; holds, unconfirmed postings and notification failures green at 0, red above. Paused does not page. Unconfirmed postings need reconciliation, never a repeated Add.'}),
    L.lift(L.PERF, 108, {id: 2, gridPos: pos(8, y + 1, 16, 15), title: 'Receipts · queue over time'}),
    reviews, ...firstTimeRight(y + 16), ...stageTimes(y + 25)];
}

/* R177 item D (owner, 20 November 2026; Echo UX-R177-08..13): the daily first-time-right % with the counts behind it, read
 * live from the agent database (monitoring.receipt_ftr_daily_v1, agent migration V15) through the datasource
 * mw-agent-receipts. One row per Bangkok day of slip arrival; the function always returns the whole history (receipt
 * jobs start 21 September 2026). R178 (owner, 20 November 2026): the chart keeps its own range of the last 30 days, like
 * tile 35, so the dashboard's 6 hours do not apply; the whole history stays in the function. */
const FTR_SOURCE = 'monitoring.receipt_ftr_daily_v1()';
const FTR_SERIES = [['auto_first_pass', 'Recorded automatically', COLOR.ok], ['after_review', 'Recorded after review', '#7FB77E'],
  ['manual_in_app', 'Recorded by hand in the app', COLOR.degraded], ['rejected_or_held', 'Rejected or still held', COLOR.unknown]];
const FTR_PERCENT = 'First-time right %';
const FTR_RULE = 'First-time right = slips recorded automatically on the first pass with no human action ÷ genuine incoming slips. Not counted: non-receipts, repeats of a slip already handled, our own outgoing transfers (also before R177).';
const ftrTarget = rawSql => ({refId: 'A', datasource: DS.agentReceipts, editorMode: 'code', format: 'table', rawQuery: true, rawSql});
function ftrDailySql() {
  return ["SELECT (day::timestamp AT TIME ZONE 'Asia/Bangkok') AS \"time\",",
    ...FTR_SERIES.map(([column, name]) => '  ' + column + ' AS "' + name + '",'),
    '  ftr_percent AS "' + FTR_PERCENT + '"',
    'FROM ' + FTR_SOURCE,
    'ORDER BY 1'].join('\n');
}
/* R180 (owner, 21 November 2026: "replace this card ... with previous day statistics, percentage and count for each
 * category"; Echo UX-R180-01..09): the previous Bangkok day as one bar per category, panel 34's order and colours, the
 * count in the bar's name and the share of genuine slips as the bar (0-100 %), then the genuine total at 100 % with the
 * date. One wide row of the function, unpivoted into named rows in a fixed order (the order column is not selected);
 * rowsToFields keeps that order as the field order. No row (no genuine slip yesterday) shows the noValue text.
 * R180 correction (live 21 November 2026: every bar drew in the transparent default, the name-prefix overrides did not take):
 * each row also carries its colour, which rowsToFields maps to the field's own fixed colour (handler 'color', config from
 * the query results); the byRegexp overrides stay as a second path with the same colours, and no panel default colour is
 * set. The total is the theme text colour (neutral, visible). */
const YESTERDAY = [['First-time right', 'auto_first_pass', COLOR.ok], ['After review', 'after_review', '#7FB77E'],
  ['By hand in the app', 'manual_in_app', COLOR.degraded], ['Rejected or held', 'rejected_or_held', COLOR.unknown]];
const YESTERDAY_TOTAL = 'Genuine slips';
const YESTERDAY_TOTAL_COLOR = COLOR.text;
function ftrYesterdaySql() {
  return ["WITH y AS (SELECT f.* FROM " + FTR_SOURCE + " f",
    "  WHERE f.day = (now() AT TIME ZONE 'Asia/Bangkok')::date - 1 AND f.genuine > 0)",
    'SELECT v.name AS "Category", v.share AS "Share", v.color AS "Color"',
    'FROM y CROSS JOIN LATERAL (VALUES',
    ...YESTERDAY.map(([name, column, color], i) => "  (" + (i + 1) + ", '" + name + " · ' || y." + column + ', 100.0 * y.' + column + " / y.genuine, '" + color + "'),"),
    "  (" + (YESTERDAY.length + 1) + ", '" + YESTERDAY_TOTAL + ", ' || to_char(y.day, 'FMDD Mon') || ' · ' || y.genuine, 100.0, '" + YESTERDAY_TOTAL_COLOR + "')",
    ') AS v(ord, name, share, color)',
    'ORDER BY v.ord'].join('\n');
}
function firstTimeRight(y) {
  const chart = L.timeseries({id: 34, title: 'Receipts · daily first-time right', gridPos: pos(0, y, 16, 9),
    description: FTR_RULE + ' The last 30 Bangkok days, as the tile beside it; ignores the dashboard time range (history from 21 Sep 2026 stays in the function). Bars per day of slip arrival: recorded automatically, recorded after review (a Reviewer approval or choice, a loan close, or automatic only after a recheck), recorded by hand in the app (the agent handed it over: manual, stale or expired) and rejected or still held; a slip still in progress counts once it settles. Line: the first-time right % on the right axis, a gap on a day without a genuine slip. Read live from ' + FTR_SOURCE + ' in the agent database through Grafana PDC.',
    targets: [ftrTarget(ftrDailySql())],
    defaults: {unit: 'short', decimals: 0, min: 0, noValue: 'No slips in range', custom: {drawStyle: 'bars', fillOpacity: 100, lineWidth: 1,
      stacking: {group: 'A', mode: 'normal'}, axisLabel: 'Slips', axisPlacement: 'left'}},
    overrides: [...FTR_SERIES.map(([, name, color]) => byName(name, {color: {mode: 'fixed', fixedColor: color}})),
      // UX-R177-09: the % is a line on its own 0-100 axis; it carries no legend total (a sum of daily % misleads).
      byName(FTR_PERCENT, {unit: 'percent', decimals: 0, min: 0, max: 100, color: {mode: 'fixed', fixedColor: COLOR.text},
        'custom.drawStyle': 'line', 'custom.stacking': {group: 'A', mode: 'none'}, 'custom.axisPlacement': 'right', 'custom.axisLabel': FTR_PERCENT,
        'custom.fillOpacity': 0, 'custom.lineWidth': 2, 'custom.showPoints': 'always', 'custom.pointSize': 5, 'custom.spanNulls': false,
        'custom.hideFrom': {legend: true, tooltip: false, viz: false}})],
    options: {legend: {calcs: ['sum'], displayMode: 'table', placement: 'bottom', showLegend: true}, tooltip: {hideZeros: false, mode: 'multi', sort: 'none'}},
    extra: {timeFrom: '30d', hideTimeOverride: false}});
  const yesterday = {id: 35, type: 'bargauge', title: 'Receipts · yesterday', gridPos: pos(16, y, 8, 9),
    description: "The previous Bangkok day (the date is in the last bar's name): each category's count (in the name) and share of genuine slips (the bar). " + FTR_RULE + ' Shares are rounded and may add to 99–101 %. Read live from ' + FTR_SOURCE + '.',
    datasource: DS.agentReceipts, targets: [ftrTarget(ftrYesterdaySql())],
    transformations: [{id: 'rowsToFields', options: {mappings: [{fieldName: 'Category', handlerKey: 'field.name'}, {fieldName: 'Share', handlerKey: 'field.value'},
      {fieldName: 'Color', handlerKey: 'color'}]}}],
    fieldConfig: {defaults: {decimals: 0, min: 0, max: 100, unit: 'percent',
      noValue: 'No genuine slips yesterday', thresholds: steps([null, COLOR.ok])},
    overrides: [byRef('A', {max: 100}),
      ...YESTERDAY.map(([name, , color]) => ({matcher: {id: 'byRegexp', options: '^' + name}, properties: [{id: 'color', value: {mode: 'fixed', fixedColor: color}}]})),
      {matcher: {id: 'byRegexp', options: '^' + YESTERDAY_TOTAL}, properties: [{id: 'color', value: {mode: 'fixed', fixedColor: YESTERDAY_TOTAL_COLOR}}]}]},
    options: {displayMode: 'lcd', legend: {showLegend: false}, maxVizHeight: 300, minVizHeight: 16, minVizWidth: 8, namePlacement: 'top',
      orientation: 'horizontal', reduceOptions: {calcs: ['lastNotNull'], fields: '', values: false}, showUnfilled: true, sizing: 'auto',
      text: {titleSize: 16, valueSize: 22}, valueMode: 'text'}};
  return [chart, yesterday];
}

/* R242 (owner, 23 December 2026: "visibility of receipt processing time, by stage"; the owner-confirmed mock-up): stacked
 * horizontal bars from monitoring.receipt_stage_times_v1() (agent migration V17), one row per posted slip of the last 8 Bangkok
 * days. Each panel is one table frame: the string field Slip is the row (its total in the label) and one numeric field per
 * stage. A stage that is not known is null: it draws nothing and the rest of the slip still draws. No row (every
 * morning) shows the noValue sentence (checked in Grafana 13.4.1). The bars are minutes,
 * as in the mock-up. */
const STAGE_SOURCE = 'monitoring.receipt_stage_times_v1()';
const STAGES = [['noticed_seconds', 'Noticed', '#338ced'], ['waiting_seconds', 'Waiting its turn', '#e76624'], ['reading_seconds', 'Reading', '#00a888'],
  ['posting_seconds', 'Checking and posting', '#d28e05'], ['acknowledged_seconds', 'Acknowledged in chat', '#e24d8b']];
const PERSON = [['posted_seconds', 'Sent to posted, including the wait for a person', '#7b7e87'], STAGES[4]];
const TODAY = "(now() AT TIME ZONE 'Asia/Bangkok')::date";
// 56s, 5m 26s, 2h 05m: the mock-up's totals.
const duration = t => 'CASE WHEN ' + t + ' < 60 THEN ' + t + " || 's' WHEN " + t + ' < 3600 THEN ' + t + " / 60 || 'm ' || lpad((" + t + " % 60)::text, 2, '0') || 's' ELSE " +
  t + " / 3600 || 'h ' || lpad((" + t + " % 3600 / 60)::text, 2, '0') || 'm' END";
const total = columns => columns.map(c => 'coalesce(' + c + ', 0)').join(' + ');
const EMPTY_AVERAGE = 'No automatic group slip in the last 8 days', EMPTY_AUTOMATIC = 'No automatic slip yet today', EMPTY_PERSON = 'No slip needed a person today';
const rowsOf = columns => ['SELECT label AS "Slip", ' + columns.map(([c, name]) => 'round(' + c + ' / 60.0, 2) AS "' + name + '"').join(', ') + ' FROM r', 'ORDER BY ord'];
function stageAverageSql() {
  const columns = STAGES.map(([c]) => c);
  return ['WITH a AS (SELECT day = ' + TODAY + ' AS today, count(*) AS slips, ' + columns.map(c => 'round(avg(' + c + '))::int AS ' + c).join(', '),
    '  FROM ' + STAGE_SOURCE + " WHERE source = 'group' AND automatic AND coalesce(" + columns.join(', ') + ') IS NOT NULL GROUP BY 1),',
    "t AS (SELECT a.*, " + total(columns) + ' AS total FROM a),',
    "r AS (SELECT CASE WHEN today THEN 1 ELSE 2 END AS ord, CASE WHEN today THEN 'Today' ELSE '7 days' END || ' (' || slips || ') · ' || " + duration('total') + ' AS label, ' + columns.join(', ') + ' FROM t)',
    ...rowsOf(STAGES)].join('\n');
}
// The label's total is — when a stage before the posting is not known: a sum would be too short. A group slip without a
// seen acknowledgment ends in +. All labels stay within the 23 characters a 390 px phone shows.
function stageSlipsSql(automatic) {
  const before = STAGES.slice(0, 4).map(([c]) => c);
  return ['WITH t AS (SELECT s.*, ' + before.join(' + ') + ' AS posted_seconds, ' + before.join(' + ') + ' + coalesce(acknowledged_seconds, 0) AS total',
    '  FROM ' + STAGE_SOURCE + ' s WHERE day = ' + TODAY + ' AND ' + (automatic ? '' : 'NOT ') + 'automatic),',
    "r AS (SELECT sent_at AS ord, coalesce(to_char(sent_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI'), 'time not known') || ' · ' || source || ' · ' ||",
    "  CASE WHEN total IS NULL THEN '—' ELSE " + duration('total') + " || CASE WHEN source = 'group' AND acknowledged_seconds IS NULL THEN '+' ELSE '' END END AS label, " + (automatic ? STAGES : PERSON).map(([c]) => c).join(', ') + ' FROM t)',
    ...rowsOf(automatic ? STAGES : PERSON)].join('\n');
}
function stageChart({id, title, description, gridPos, sql, series, noValue}) {
  return {id, type: 'barchart', title, description, gridPos, datasource: DS.agentReceipts, targets: [ftrTarget(sql)],
    fieldConfig: {defaults: {color: {mode: 'fixed', fixedColor: COLOR.unknown}, custom: {axisBorderShow: false, axisCenteredZero: false, axisColorMode: 'text', axisLabel: '',
      axisPlacement: 'auto', fillOpacity: 100, gradientMode: 'none', hideFrom: {legend: false, tooltip: false, viz: false}, lineWidth: 0,
      scaleDistribution: {type: 'linear'}, thresholdsStyle: {mode: 'off'}}, mappings: [], min: 0, noValue, thresholds: steps([null, COLOR.ok]), unit: 'suffix:min'},
    overrides: series.map(([, name, color]) => byName(name, {color: {mode: 'fixed', fixedColor: color}}))},
    options: {barRadius: 0, barWidth: 0.75, fullHighlight: false, groupWidth: 0.7, legend: {calcs: [], displayMode: 'list', placement: 'bottom', showLegend: true},
      orientation: 'horizontal', showValue: 'never', stacking: 'normal', tooltip: {hideZeros: false, mode: 'multi', sort: 'none'}, xField: 'Slip',
      xTickLabelRotation: 0, xTickLabelSpacing: 0}};
}
const STAGE_RULE = 'Noticed: sent to captured by the agent. Waiting its turn: captured to the first reading. Reading: first reading to the last one finished. Checking and posting: read to the payment recorded. Acknowledged in chat: recorded to our next message in the group within 30 minutes; a direct-message slip has none, only Muse knows that time. A stage that is not known is left out.';
function stageTimes(y) {
  return [
    stageChart({id: 42, title: 'Receipts · average time by stage', gridPos: pos(0, y, 24, 7), sql: stageAverageSql(), series: STAGES, noValue: EMPTY_AVERAGE,
      description: 'Automatic group slips only: the average minutes of each stage today beside the previous 7 Bangkok days, each over the slips where the stage is known (a slip without any known stage is left out); the label ends in the total. In brackets: number of slips. 7 days excludes today. ' + STAGE_RULE + ' Read live from ' + STAGE_SOURCE + ' in the agent database through Grafana PDC; ignores the dashboard time range.'}),
    stageChart({id: 43, title: 'Receipts · today, automatic slips', gridPos: pos(0, y + 7, 24, 13), sql: stageSlipsSql(true), series: STAGES, noValue: EMPTY_AUTOMATIC,
      description: 'One bar per slip captured today (Bangkok) and recorded automatically, from the moment it was sent: time sent, group or direct message, and the total (— when a stage is not known). + = no acknowledgment seen yet. ' + STAGE_RULE + ' Read live from ' + STAGE_SOURCE + '; ignores the dashboard time range.'}),
    stageChart({id: 44, title: 'Receipts · today, needed a person', gridPos: pos(0, y + 20, 24, 7), sql: stageSlipsSql(false), series: PERSON, noValue: EMPTY_PERSON,
      description: 'Slips captured today (Bangkok) and recorded after a Reviewer decision or other human action, on their own scale because the wait for a person would hide the other stages: sent to posted in one grey bar, then acknowledged in chat (our next message in the group within 30 minutes). + = no acknowledgment seen yet. Read live from ' + STAGE_SOURCE + '; ignores the dashboard time range.'})];
}

function recognizer() {
  const y = ROW.recognizer;
  const service = L.stat({id: 6, title: 'Recognizer · service', gridPos: pos(0, y + 1, 8, 6),
    description: 'Debian collector GET /healthz of mw-receipt-recognition (Paused when disabled, grey after 6 minutes) and time since the service last started. Callers: the DEV and PROD command services.',
    targets: [
      target('A', DS.gcp, monitoringUrl(customFilter('health', {component: 'recognizer'})), L.stateSelector(1), [col('time', 'Time', 'timestamp'), col('value', 'Service')], {format: 'timeseries'}),
      ops('B', 'recognizer', [{key: 'restart_age_seconds', label: 'Running for'}])
    ],
    // R167 (Grafana 13.4): the state words sit on the Service field only; in the defaults they also turned a 0-4 s age into a state word.
    defaults: {mappings: [L.nullMap('No report')], color: L.NEUTRAL},
    overrides: [byName('Service', stateField()),
      byName('Running for', {unit: AGE.unit, decimals: AGE.decimals, mappings: [L.nullMap('No report')], color: {mode: 'fixed', fixedColor: COLOR.info}})],
    options: {reduceOptions: {calcs: ['last'], fields: L.namedFields(['Service', 'Running for']), values: false}}});
  const model = L.modelTile({id: 12, title: 'Recognizer · model', gridPos: pos(0, y + 7, 8, 5), component: 'recognizer',
    description: 'The recognizer\'s provider and model for the PROD caller\'s route (R142 per-caller routing: the mw-credit-app-command-prod entry\'s provider, else the global default) from the Debian collector (worker_timing{recognizer} provider and model:<id> fields), e.g. Claude · claude-opus-5-6; the provider alone when the model is not readable.'});
  const extractions = L.stat({id: 7, title: 'Recognizer · extractions 24 h', gridPos: pos(8, y + 1, 8, 8),
    description: 'Debian collector worker_timing{recognizer} from mw_agent audit records, read-only: extractions in 24 h by the PWA route and the Instagram cycle, valid forms, timeouts and unreadable amounts (both orange above 0). Outcome categories only.',
    targets: [ops('A', 'recognizer', [{key: 'extractions_24h', label: 'Extractions'}, {key: 'valid_24h', label: 'Valid'},
      {key: 'timeouts_24h', label: 'Timed out'}, {key: 'unreadable_24h', label: 'Unreadable'}])],
    defaults: {color: {mode: 'fixed', fixedColor: COLOR.info}, mappings: [L.nullMap('No report')]},
    // FINAL4-3: timeouts and unreadable amounts need attention (0 is the expectation): green at 0, orange above.
    overrides: ['Timed out', 'Unreadable'].map(name => byName(name, L.problemColor('orange')))});
  const time = L.timeseries({id: 8, title: 'Recognizer · extraction time', gridPos: pos(16, y + 1, 8, 11),
    description: 'Debian collector worker_timing{recognizer_call}: the newest extraction completed since each run, at its end time; red dashed line = the 25 s per-attempt bound.',
    targets: [target('A', DS.gcp, monitoringUrl(customFilter('worker_timing', {component: 'recognizer_call', field: 'seconds'})), L.numericSelector(),
      [col('time', 'Time', 'timestamp'), col('value', 'Extraction')], {format: 'timeseries'})],
    transformations: noValueRows('Extraction'),
    defaults: {unit: 's', decimals: 1, min: 0, noValue: 'No extractions in selected range', ...L.dashedLine(25), custom: {drawStyle: 'points', pointSize: 6, showPoints: 'always', thresholdsStyle: {mode: 'dashed'}}}});
  return [L.row({id: 21, title: 'Receipt recognizer · mw-receipt-recognition on Debian', gridPos: pos(0, y, 24, 1)}), service, model, extractions, time];
}

/* R166 (owner, 17 November 2026; Echo's grid): the group chat summary (mw-group-chat-summary, every 2 minutes) from the
 * Debian collector worker_timing{group_chat_summary} and health{group_chat_summary}. The collector sends counts as 0 and
 * durations as -1 when there is nothing to report, so a quiet day reads None (never a healthy-looking zero), and a missing
 * value is No report. Durations are ages in seconds. */
const GROUP_CHAT = 'group_chat_summary';
// The summariser's fixed error codes in words (a key ending in * is a prefix); an unknown code reads "Other error".
// UX-CSMON-10: at most 15 characters each, so the phrase fills one line of the tile and "+N · age" the second.
const GROUP_CHAT_ERRORS = {MODEL_TIMEOUT: 'Model timeout', MODEL_UNREACHABLE: 'Model offline', 'MODEL_HTTP_*': 'Model error',
  MODEL_REFUSAL: 'Model refused', MODEL_UNFINISHED: 'Reply cut off', MODEL_RESPONSE_INVALID: 'Bad model reply',
  MODEL_RESPONSE_TOO_LARGE: 'Reply too large', 'MODEL_OUTPUT_INVALID*': 'Bad summary', MODEL_CREDENTIAL_UNAVAILABLE: 'Model sign-in',
  MODEL_FEDERATION_CONFIG: 'Model setup', MODEL_ENV_CREDENTIAL: 'Model setup', GROUP_NOT_FOUND: 'Group not found',
  GROUP_PARTICIPANTS_INCOMPLETE: 'Members unclear', GROUP_TOO_MANY_SUBJECTS: 'Group too large', POST_REFUSED: 'Post refused',
  POST_UNKNOWN_BORROWER: 'Borrower gone', RECEIPT_API_OUTCOME_UNCERTAIN: 'Post uncertain', 'RECEIPT_API_NOT_SENT_*': 'Post not sent',
  GROUP_SUMMARY_FAILED: 'Internal error',
  // R172: the R171 Instagram codes (INSTAGRAM_HTTP_<status>[_<graph code>], INSTAGRAM_TIMEOUT, INSTAGRAM_UNREACHABLE) and the
  // conversation-list codes of the poll (POLL_*), which the summariser shares.
  'INSTAGRAM_HTTP_*': 'IG error', INSTAGRAM_TIMEOUT: 'IG timeout', INSTAGRAM_UNREACHABLE: 'IG offline',
  'POLL_*': 'Chat read error'};
// Echo (real Grafana 12.2.1): an empty Infinity frame draws empty axes; series-to-rows plus organize makes the time
// series show its noValue text on zero rows, and leaves a busy chart unchanged.
const noValueRows = name => [{id: 'seriesToRows', options: {}}, {id: 'organize', options: {excludeByName: {Metric: true}, renameByName: {Value: name}}}];
// A value mapping for the collector's "nothing" (0 for a count, -1 for a duration) plus No report for a missing value.
const none = (value, text, color) => [{type: 'value', options: {[String(value)]: {text, color, index: 0}}}, L.nullMap('No report')];
const gc = fields => fields.map(([key, label, signed]) => ({key, label, ...(signed ? {signed: true} : {})}));
const limits = (...pairs) => ({color: {mode: 'thresholds'}, thresholds: steps([null, COLOR.ok], ...pairs)});
const age = (limit, text, color) => ({unit: AGE.unit, decimals: AGE.decimals, ...L.ageColor(limit), mappings: none(-1, text, color)});
const count = (text = 'None', color = COLOR.info) => ({color: L.NEUTRAL, mappings: none(0, text, color)});
const failures = () => ({...L.problemColor('orange'), mappings: none(0, 'None', COLOR.ok)});

function groupChat() {
  const y = ROW.groupChat;
  const lastRun = L.stat({id: 26, title: 'Group chat · last run', gridPos: pos(0, y + 1, 8, 7),
    description: 'Debian collector health{group_chat_summary}: OK, Degraded when the oldest waiting group has waited over 20 minutes, Down when no run finished for 10 minutes (the timer runs every minute), Paused when group_chat_summary_enabled is off (blue, does not page), Unknown when the agent database is unreadable. Last run is the time since the newest run finished (orange from 6 minutes); Run took its duration (orange from 120 s, red from 150 s, the run budget). None: no run recorded yet.',
    targets: [
      target('A', DS.gcp, monitoringUrl(customFilter('health', {component: GROUP_CHAT})), L.stateSelector(1), [col('time', 'Time', 'timestamp'), col('value', 'State')], {format: 'timeseries'}),
      ops('B', GROUP_CHAT, gc([['last_run_age_seconds', 'Last run', true], ['last_run_seconds', 'Run took', true]]))
    ],
    // R167 (Grafana 13.4): the state words sit on the State field only; in the defaults they turned an idle run's
    // Run took of 0 s into "Down" (byName mappings did not replace them).
    defaults: {mappings: [L.nullMap('No report')], color: L.NEUTRAL},
    overrides: [byName('State', stateField()), byName('Last run', age(360, 'None', COLOR.unknown)),
      byName('Run took', {unit: 's', decimals: 0, ...limits([120, COLOR.degraded], [150, COLOR.down]), mappings: none(-1, 'None', COLOR.info)})],
    options: {reduceOptions: {calcs: ['last'], fields: L.namedFields(['State', 'Last run', 'Run took']), values: false}}});
  const waiting = L.stat({id: 27, title: 'Group chat · waiting', gridPos: pos(8, y + 1, 8, 7),
    description: 'Debian collector worker_timing{group_chat_summary} from runtime.group_chat_summary_state: groups with new messages waiting for a summary, and how long the oldest has waited (orange from 15 minutes; 10 is the designed longest wait; the backlog alert pages after 20). None (green): nothing waiting, also while Paused.',
    targets: [ops('A', GROUP_CHAT, gc([['waiting', 'Waiting'], ['oldest_wait_seconds', 'Oldest wait', true]]))],
    defaults: {color: L.NEUTRAL, mappings: [L.nullMap('No report')]},
    overrides: [byName('Waiting', count('None', COLOR.ok)), byName('Oldest wait', age(900, 'None', COLOR.ok))]});
  const errors = target('B', DS.gcp, wt(GROUP_CHAT), jq('group-chat-error.jq', {WORDS: GROUP_CHAT_ERRORS}), [col('Last error', 'Last error', 'string')]);
  const failuresTile = L.stat({id: 28, title: 'Group chat · failures', gridPos: pos(16, y + 1, 8, 7),
    description: 'In back-off: groups whose last summary run failed and that wait for their retry (10 minutes doubling to 6 hours); orange above 0. A group that keeps failing keeps its marker, so the backlog alert stays on until it is fixed (owner decision). Last error: the most frequent code of the newest run with a failure in 7 days, in words, +N for its other codes, and how long ago; None when there was none. The previous summary always stays.',
    targets: [ops('A', GROUP_CHAT, gc([['backoff_groups', 'In back-off']])), errors],
    defaults: {color: L.NEUTRAL, mappings: [L.nullMap('No report')]},
    overrides: [byName('In back-off', failures()),
      byName('Last error', {color: L.NEUTRAL, mappings: [{type: 'value', options: {None: {text: 'None', color: COLOR.ok, index: 0}}}, L.nullMap('No report')]})],
    // UX-CSMON-10: Last error is text, so the tile uses the text-tile size (READ-1: 20 px values, as the model tiles).
    options: {reduceOptions: {calcs: ['last'], fields: L.namedFields(['In back-off', 'Last error']), values: false}, text: L.TEXT_TILE}});
  const outcomes = L.stat({id: 29, title: 'Group chat · outcomes 24 h', gridPos: pos(0, y + 8, 8, 10),
    description: 'Summary runs in the last 24 hours, from the run records (runtime.job_runs): a new summary stored, unchanged (no new messages, or a newer summary from another group), cleared (nothing collection-relevant left, the card goes), postponed by the run budget, and failed (orange above 0). None: nothing of that kind in 24 hours.',
    targets: [ops('A', GROUP_CHAT, gc([['stored_24h', 'New summary'], ['unchanged_24h', 'Unchanged'], ['cleared_24h', 'Cleared'], ['deferred_24h', 'Postponed'], ['failed_24h', 'Failed']]))],
    defaults: {color: L.NEUTRAL, mappings: [L.nullMap('No report')]},
    overrides: [...['New summary', 'Unchanged', 'Cleared', 'Postponed'].map(name => byName(name, count())), byName('Failed', failures())]});
  const delay = L.stat({id: 30, title: 'Group chat · delay 24 h', gridPos: pos(8, y + 8, 8, 5),
    description: 'How long groups waited from their first new message to the summary, over the runs of the last 24 hours (median and longest); orange from 15 minutes (10 is the designed longest wait). None · 24 h: no summary of a waiting group in 24 hours.',
    targets: [ops('A', GROUP_CHAT, gc([['wait_median_seconds', 'Median', true], ['wait_max_seconds', 'Longest', true]]))],
    defaults: {color: L.NEUTRAL, mappings: [L.nullMap('No report')]},
    // UX-CSMON-11: a quiet day's None is neutral; grey is kept for No report only.
    overrides: ['Median', 'Longest'].map(name => byName(name, age(900, 'None · 24 h', COLOR.info)))});
  const model = L.modelTile({id: 31, title: 'Group chat · model', gridPos: pos(8, y + 13, 8, 5), component: GROUP_CHAT,
    description: 'The summariser\'s provider and model (Claude, group_chat_summary_model in the agent configuration) from the Debian collector worker_timing{group_chat_summary} provider and model:<id> fields.'});
  const refresh = L.stat({id: 32, title: 'Group chat · refresh 24 h', gridPos: pos(16, y + 8, 8, 10),
    description: 'Refresh taps on the Collection page served in the last 24 hours (R165): how many, the median and longest time from the tap to the agent\'s answer (orange from 4 minutes), how many took longer than the PWA\'s 6-minute wait (Timed out, orange above 0), and how many failed or found no group (Failed, orange above 0). None · 24 h: no tap in 24 hours.',
    targets: [ops('A', GROUP_CHAT, gc([['refresh_taps_24h', 'Taps'], ['refresh_median_seconds', 'Median wait', true], ['refresh_max_seconds', 'Longest wait', true],
      ['refresh_late_24h', 'Timed out'], ['refresh_failed_24h', 'Failed']]))],
    defaults: {color: L.NEUTRAL, mappings: [L.nullMap('No report')]},
    overrides: [byName('Taps', count('None · 24 h', COLOR.info)), ...['Median wait', 'Longest wait'].map(name => byName(name, age(240, 'None', COLOR.info))),
      byName('Timed out', failures()), byName('Failed', failures())]});
  const time = L.timeseries({id: 33, title: 'Group chat · model time', gridPos: pos(0, y + 18, 24, 6),
    description: 'Debian collector worker_timing{group_chat_summary_call}: the slowest summary model call that ended since the collector\'s previous run, at its end time (each call once); red dashed line = the 36 s model timeout.',
    targets: [target('A', DS.gcp, monitoringUrl(customFilter('worker_timing', {component: 'group_chat_summary_call', field: 'seconds'})), L.numericSelector(),
      [col('time', 'Time', 'timestamp'), col('value', 'Model call')], {format: 'timeseries'})],
    transformations: noValueRows('Model call'),
    defaults: {unit: 's', decimals: 1, min: 0, noValue: 'No summaries in selected range', ...L.dashedLine(36), custom: {drawStyle: 'points', pointSize: 6, showPoints: 'always', thresholdsStyle: {mode: 'dashed'}}}});
  return [L.row({id: 25, title: 'Group chat summary · mw-group-chat-summary on Debian', gridPos: pos(0, y, 24, 1)}),
    lastRun, waiting, failuresTile, outcomes, delay, model, refresh, time];
}

/* R204 (owner, 3 December 2026): the Review app (the PWA Review page's answers) from the Debian collector
 * worker_timing{review_app} and health{review_app}. Same conventions as the group chat row: counts 0 and durations -1 read
 * None, a missing value reads No report. The waiting answers come from the newer of the cycle's and the watcher's
 * snapshots, at most 2 minutes old. */
const REVIEW_APP = 'review_app';
function reviewApp() {
  const y = ROW.reviewApp;
  const plain = {color: L.NEUTRAL, mappings: [L.nullMap('No report')]};
  const seconds = (text, color, ...pairs) => ({unit: AGE.unit, decimals: AGE.decimals, ...limits(...pairs), mappings: none(-1, text, color)});
  const lastPush = L.stat({id: 37, title: 'Review app · last update', gridPos: pos(0, y + 1, 8, 7),
    description: 'Debian collector health{review_app}: OK, Degraded when no projection pass completed for 2 minutes or an app answer has waited over a minute, Down after 10 minutes without a completed pass (the alert pages), Paused when review_app_enabled is off, No report while the agent has not written its status file. Last update: the age of the last completed projection pass of the receipt cycle, including one with nothing to send (orange from 2 minutes, red from 10). Items open: review items open in the app.',
    targets: [
      target('A', DS.gcp, monitoringUrl(customFilter('health', {component: REVIEW_APP})), L.stateSelector(1), [col('time', 'Time', 'timestamp'), col('value', 'State')], {format: 'timeseries'}),
      ops('B', REVIEW_APP, gc([['last_push_age_seconds', 'Last update', true], ['items_open', 'Items open']]))
    ],
    defaults: plain,
    overrides: [byName('State', stateField()), byName('Last update', seconds('Paused', COLOR.paused, [120, COLOR.degraded], [600, COLOR.down])), byName('Items open', count())],
    options: {reduceOptions: {calcs: ['last'], fields: L.namedFields(['State', 'Last update', 'Items open']), values: false}}});
  const waiting = L.stat({id: 38, title: 'Review app · not applied yet', gridPos: pos(8, y + 1, 8, 7),
    description: 'Answers given in the app that the agent has not applied yet, and how long the oldest has waited (orange above 1 minute, red above 2; the alert pages after 3). From the receipt cycle\'s end-of-run snapshot or the watcher\'s newer one; No report when neither is at most 2 minutes old.',
    targets: [ops('A', REVIEW_APP, gc([['waiting', 'Not applied'], ['oldest_wait_seconds', 'Oldest wait', true]]))],
    defaults: plain,
    overrides: [byName('Not applied', count('None', COLOR.ok)), byName('Oldest wait', seconds('None', COLOR.ok, [60, COLOR.degraded], [120, COLOR.down]))]});
  const answers = L.stat({id: 39, title: 'Review app · answers 24 h', gridPos: pos(16, y + 1, 8, 7),
    description: 'Review answers of the last 24 hours. Accepted in app and Refused in app: answers from the Review page that the agent applied or refused (a refusal is expected now and then, for example a late tap on an item someone else already answered; no colour), from the receipt cycle\'s run records. On Instagram: replies in the Instagram chat that decided a review or a held slip.',
    targets: [ops('A', REVIEW_APP, gc([['accepted_24h', 'Accepted in app'], ['refused_24h', 'Refused in app'], ['instagram_24h', 'On Instagram']]))],
    defaults: plain,
    overrides: ['Accepted in app', 'Refused in app', 'On Instagram'].map(name => byName(name, count('None · 24 h')))});
  const pickup = L.stat({id: 40, title: 'Review app · pickup time 24 h', gridPos: pos(0, y + 8, 12, 5),
    description: 'How long an app answer waited from the tap to the agent\'s decision, over the answers of the last 24 hours (median and longest); orange above 1 minute, as Oldest wait. None · 24 h: no app answer in 24 hours.',
    targets: [ops('A', REVIEW_APP, gc([['pickup_median_seconds', 'Median', true], ['pickup_max_seconds', 'Longest', true]]))],
    defaults: plain,
    overrides: ['Median', 'Longest'].map(name => byName(name, age(60, 'None · 24 h', COLOR.info)))});
  const watcher = L.stat({id: 41, title: 'Review app · watcher 24 h', gridPos: pos(12, y + 8, 12, 5),
    description: 'The 5-second watcher (mw-review-app-watch) in the last 24 hours: Checks = reads of the waiting answers (only while an answerable item is open), Wakes = times it started the receipt cycle for a waiting answer. None · 24 h: no check, for example when nothing was open or the watcher is off.',
    targets: [ops('A', REVIEW_APP, gc([['watch_checks_24h', 'Checks'], ['watch_wakes_24h', 'Wakes']]))],
    defaults: plain,
    overrides: ['Checks', 'Wakes'].map(name => byName(name, count('None · 24 h')))});
  return [L.row({id: 36, title: 'Review app · answers from the Review page', gridPos: pos(0, y, 24, 1)}), lastPush, waiting, answers, pickup, watcher];
}

/* R242 (owner, 23 December 2026): Muse, the owner's tool that messages borrowers on Instagram, from its counts-only reports to
 * the PROD command service (metric mw_resource_monitoring/muse, a point per run, only while Muse runs). Totals are Muse's running
 * totals of the Bangkok day, so a tile counts today's newest report only; nothing reported reads No report, never zero, never
 * green or red. Tiles read a fixed 24 hours (profile sync 7 days) whatever the picker. */
const MUSE_WORDS = {RATE_LIMITED_429: 'Rate limited', HTTP_400: 'Bad request', HTTP_401: 'Signed out', HTTP_403: 'Not allowed', HTTP_5XX: 'IG error',
  TOKEN_REFRESH_FAILED: 'Token refresh', SEND_UNVERIFIED: 'Not verified', SEND_UNRECORDED: 'Not recorded', MAY_HAVE_BEEN_SENT: 'May be sent',
  THREAD_UNREADABLE: 'Chat unreadable', THREAD_NOT_GROUP: 'Not a group', INVITE_UNRESOLVED: 'Invite unclear', DB_CONNECT: 'DB offline', DB_QUERY: 'DB error',
  FIGURES_INVALID: 'Bad figures', STATE_FATAL: 'State error', LOCK_LOST: 'Lock lost', RUNNER_FAILED: 'Runner failed', OTHER: 'Other error'};
// Lane, job, how long a run's state holds (the alert's limit, or a day for fixed-time jobs) and its lookback.
const MUSE_LANES = [['Acknowledgments', 'payment_ack', 1800, 'lookback_hour'], ['New payment check', 'ack_detector', 900, 'lookback_from'],
  ['Daily amounts', 'daily_amount', 90000, 'lookback_day'], ['Amount check', 'pin_mismatch', 10800, 'lookback_day'], ['Group monitor', 'group_monitor', 1800, 'lookback_hour'],
  ['Unverified list', 'ack_unverified_list', 90000, 'lookback_day'], ['Evening close', 'evening_close', 90000, 'lookback_day'],
  ['Profile sync', 'ig_photo_sync', 90000, 'lookback_day'], ['Window ping', 'ig_window_ping', 90000, 'lookback_day']];
const MUSE_STATES = [[0, 'Failed', COLOR.down], [1, 'OK', COLOR.ok], [2, 'Partly done', COLOR.degraded], [3, 'Skipped', COLOR.paused],
  [4, 'Running', COLOR.unknown], [5, 'No report', COLOR.unknown]];
// A lane without any report in its window reads "No report" (code 5) across the range instead of an unlabelled gap.
function museLane([name, job, hold, lookback]) {
  if (hold > L.LOOKBACKS[lookback]) throw Error('Lookback too short for ' + job);
  return {name, datasource: DS.gcp, url: monitoringUrl(L.museFilter({job, field: 'state'}), {start: '${' + lookback + '}'}),
    selector: '[\n' + L.rowSelector(L.stateSelector(1, hold), hold) + '\n] | if all(.[]; .value == null) then [.[0], .[-1]] | map(.value = 5) else . end | .[]'};
}
function muse() {
  const y = ROW.muse, {museTotalsTarget: totals, museZero: zero} = require('./now.cjs');
  const day = {timeFrom: '24h', hideTimeOverride: true, defaults: {color: L.NEUTRAL, mappings: [L.nullMap('No report')]}};
  const work = (name, idle) => byName(name, {mappings: zero('None', COLOR.info, idle)});
  const problem = (name, idle) => byName(name, {...L.problemColor('orange'), mappings: zero('None', COLOR.ok, idle)});
  const seconds = name => byName(name, {unit: AGE.unit, decimals: AGE.decimals});
  const ack = ['payment_ack'], detector = ['ack_detector', 'payment_ack'], daily = ['daily_amount'];
  const jobs = L.stateTimeline({id: 46, title: 'Muse · jobs', gridPos: pos(0, y + 1, 16, 14), mappings: valueMap(MUSE_STATES),
    description: 'One lane per Muse job, the result of each reported run: OK, Partly done, Failed, Skipped (blue; also a draft or dry run), Running (a start report). A run holds until the next one is due (acknowledgments and group monitor 30 minutes, new payment check 15 minutes, amount check 3 hours, which runs 10:00 to 24:00, the fixed-time jobs 25 hours), then the lane is an empty gap. No report: nothing from the job in that time. The alerts Muse acknowledgments stopped, Muse daily amounts incomplete and Muse job missed page; window ping does not.',
    rows: MUSE_LANES.map(museLane)});
  const time = L.stat({id: 48, title: 'Muse · acknowledgment time', gridPos: pos(16, y + 1, 8, 5), ...day,
    description: 'Today (Bangkok): seconds from the recorded payment to Muse\'s acknowledgment message, median and longest, as Muse reports them (payment_ack). No colour: no owner-set limit. No report: Muse has not reported a time today.',
    targets: [totals('A', [{label: 'Median', jobs: ack, keys: ['ack_median_seconds']}, {label: 'Longest', jobs: ack, keys: ['ack_max_seconds']}])],
    overrides: [seconds('Median'), seconds('Longest')]});
  const connection = L.stat({id: 51, title: 'Muse · Instagram connection', gridPos: pos(16, y + 6, 8, 6), ...day,
    description: 'Connected: the Instagram account is in Muse\'s connector list, from the newest report of any job (No report when over an hour old). Last send error: the newest send error Muse reported in 24 hours, in words, and how long ago; None when it reported none.',
    targets: [target('A', DS.gcp, monitoringUrl(L.museFilter({field: {matching: 'connected|reported_at|last_send_error:.*'}})), jq('muse-connection.jq', {WORDS: MUSE_WORDS}),
      [col('Connected', 'Connected'), col('Last send error', 'Last send error', 'string')])],
    overrides: [byName('Connected', {mappings: valueMap([[0, 'No', COLOR.down], [1, 'Yes', COLOR.ok]], 'No report'), color: {mode: 'fixed', fixedColor: COLOR.unknown}}),
      byName('Last send error', {mappings: [{type: 'value', options: {None: {text: 'None', color: COLOR.ok, index: 0}}}, L.nullMap('No report')]})],
    options: {reduceOptions: {calcs: ['last'], fields: L.namedFields(['Connected', 'Last send error']), values: false}, text: L.TEXT_TILE}});
  const sync = L.stat({id: 52, title: 'Muse · last profile sync', gridPos: pos(16, y + 12, 8, 3), timeFrom: '7d', hideTimeOverride: true,
    description: 'Time since the last successful Instagram profile photo sync, from Muse\'s ig_photo_sync report over 7 days; orange from 26 hours (it runs daily before 07:00).',
    targets: [target('A', DS.gcp, monitoringUrl(L.museFilter({job: 'ig_photo_sync', field: 'last_ok_at'})), jq('muse-last-ok.jq', {LABEL: 'Last sync'}), [col('Last sync', 'Last sync')])],
    defaults: {unit: AGE.unit, decimals: AGE.decimals, ...L.ageColor(93600), mappings: [L.nullMap('No report')]}, options: L.SINGLE_VALUE});
  const acks = L.stat({id: 47, title: 'Muse · acknowledgments today', gridPos: pos(0, y + 15, 8, 8), ...day,
    description: 'Payment acknowledgments today (Bangkok), Muse\'s running totals from its newest payment_ack report: sent, failed and unconfirmed (both orange above 0; the alert pages at once) and waiting for approval. No report: no acknowledgment report yet today.',
    targets: [totals('A', [{label: 'Acknowledged', jobs: ack, keys: ['sent']}, {label: 'Failed', jobs: ack, keys: ['failed']}, {label: 'Unconfirmed', jobs: ack, keys: ['unconfirmed']},
      {label: 'Waiting for approval', jobs: ack, keys: ['awaiting_approval']}])],
    overrides: [work('Acknowledged'), problem('Failed'), problem('Unconfirmed'), work('Waiting for approval')]});
  const fast = L.stat({id: 49, title: 'Muse · quick replies', gridPos: pos(8, y + 15, 8, 8), ...day,
    description: 'The quick route from a recorded payment to its acknowledgment. Payments waiting and the age of the oldest: the newest report, No report when over 30 minutes old. Today (Bangkok): acknowledgments answered at once, and those left to the 5-minute job. No colour: the 5-minute job still sends them; the alert Muse acknowledgments stopped covers both.',
    targets: [totals('A', [{label: 'Payments waiting', jobs: detector, keys: ['triggers_waiting'], newest: true, fresh: 1800},
      {label: 'Oldest waiting', jobs: detector, keys: ['oldest_trigger_seconds'], newest: true, fresh: 1800},
      {label: 'Answered at once', jobs: detector, keys: ['fast_path'], newest: true}, {label: 'Left to 5-min job', jobs: detector, keys: ['fallbacks'], newest: true}])],
    overrides: [work('Payments waiting'), byName('Oldest waiting', {unit: AGE.unit, decimals: AGE.decimals, mappings: zero('None', COLOR.info)}), work('Answered at once'), work('Left to 5-min job')]});
  const amounts = L.stat({id: 50, title: 'Muse · daily amounts today', gridPos: pos(16, y + 15, 8, 8), ...day,
    description: 'The daily amount messages today (Bangkok), Muse\'s running totals from its newest daily_amount report: sent, held (an open slip or a failed check), borrowers not reached and messages failed or unconfirmed (both orange above 0; the alerts page). None today: the day\'s first run (about 12:30) has not reported yet. No report: nothing in 24 hours.',
    targets: [totals('A', [{label: 'Sent', jobs: daily, keys: ['sent'], idle: true}, {label: 'Held', jobs: daily, keys: ['held'], idle: true},
      {label: 'Not reached', jobs: daily, keys: ['unreached'], idle: true}, {label: 'Failed or unconfirmed', jobs: daily, keys: ['failed', 'unconfirmed'], idle: true}])],
    overrides: [work('Sent', true), work('Held', true), problem('Not reached', true), problem('Failed or unconfirmed', true)]});
  // R244: Instagram's own limit, 30 send calls per account in any 24 hours, one bar per sending account. R247: the bar holds
  // only the sends in Muse's job records; messages that match none of them, mostly typed in the app, stand beside the bars.
  const calls = (id, name, x, account) => ({...require('./now.cjs').gauge({id, title: 'Muse · 24 h sends · ' + name, gridPos: pos(x, y + 23, 8, 5),
    description: 'Instagram send calls Muse made from this account in the last 24 hours (rolling, not the calendar day), of the 30 Instagram allows: orange from 24, red from 30, when Instagram refuses further messages. Muse counts the sends in its job records, failed ones too; a text with its picture is one call. Any other message from the account is in Other messages beside the bars. No report: no count from Muse for 30 minutes.',
    targets: [totals('A', [{label: 'Sends', jobs: MUSE_LANES.map(lane => lane[1]), keys: ['send_calls_24h:' + account], newest: true, fresh: 1800}])],
    overrides: [byRef('A', {displayName: 'Last 24 h', noValue: 'No report', unit: 'suffix: of ' + L.LIMITS.museSends, max: L.LIMITS.museSends,
      thresholds: steps([null, COLOR.ok], [L.LIMITS.museSends * 0.8, COLOR.degraded], [L.LIMITS.museSends, COLOR.down])})]}), timeFrom: '24h', hideTimeOverride: true});
  const others = L.stat({id: 55, title: 'Muse · other messages 24 h', gridPos: pos(16, y + 23, 8, 5), ...day,
    description: 'Messages sent from each account in the last 24 hours that are not in Muse\'s job records, mostly typed by hand in the Instagram app. Instagram does not say how a message was sent, so one that Muse sent outside its jobs is here too: if you did not send these by hand, add them to the bar. The slip bot\'s own notices are left out. No report: no count from Muse for 30 minutes.',
    targets: [totals('A', [['Ack account', 'ack'], ['Daily account', 'daily']].map(([label, account]) => ({label, jobs: MUSE_LANES.map(lane => lane[1]), keys: ['other_messages_24h:' + account], newest: true, fresh: 1800})))],
    overrides: [work('Ack account'), work('Daily account')]});
  return [L.row({id: 45, title: 'Muse · Instagram messages to borrowers', gridPos: pos(0, y, 24, 1)}), jobs, time, connection, sync, acks, fast, amounts,
    calls(53, 'ack', 0, 'ack'), calls(54, 'daily', 8, 'daily'), others];
}

function workers() {
  const y = ROW.workers;
  return [L.row({id: 23, title: 'Agent workers and timers · Debian units', gridPos: pos(0, y, 24, 1)}),
    L.stateTimeline({id: 9, title: 'Agent workers and timers', gridPos: pos(0, y + 1, 24, 10),
      description: 'Debian collector state per unit (the Debian alert components keep their labels); a lane is empty after 6 minutes without a report. Daily jobs = cash statement plus email retry. Group chat (R166): Degraded is a backlog over 20 minutes, Down no run for 10 minutes, Paused the switch off; this lane does not page (the backlog alert does). Review watch: Paused unless all three Review switches are on; this lane does not page.',
      rows: [L.healthRow('Receipt cycle', 'receipts'), L.healthRow('IG polling', 'polling'), L.healthRow('Group chat', GROUP_CHAT), L.healthRow('Review watch', 'review_app_watch'),
        L.healthRow('Daily jobs', 'daily_jobs'), L.healthRow('Audit relay', 'audit_relay'), L.workerRow('Audit retention', 'audit_retention', 'result')]})];
}

function connectivity() {
  const y = ROW.connectivity;
  const version = L.stat({id: 13, title: 'Connectivity · code version', gridPos: pos(16, y + 13, 8, 3),
    description: 'Webhook receiver code version. Debian collector worker_timing{webhook_local, code_version_match}: 1 when the receiver\'s /ready code version equals the deployed commit.',
    targets: [target('A', DS.gcp, monitoringUrl(customFilter('worker_timing', {component: 'webhook_local', field: 'code_version_match'})), L.stateSelector(1),
      [col('time', 'Time', 'timestamp'), col('value', 'Code version')], {format: 'timeseries'})],
    defaults: {mappings: valueMap([[0, 'Mismatch', COLOR.down], [1, 'Matches', COLOR.ok], [4, 'No report', COLOR.unknown]], 'No report'), color: {mode: 'fixed', fixedColor: COLOR.unknown}},
    options: {reduceOptions: {calcs: ['last'], fields: '', values: false}, ...L.SINGLE_VALUE}});
  return [L.row({id: 24, title: 'Connectivity and providers', gridPos: pos(0, y, 24, 1)}),
    L.stateTimeline({id: 10, title: 'Connectivity · edge and data', gridPos: pos(0, y + 1, 16, 15),
      description: 'Public webhook check from the Singapore checker (empty after 12 minutes without a report) and the Debian collector\'s tunnel, Tailscale, local ingress and database path (empty after 6 minutes).',
      rows: [L.webhookRow('Webhook · Singapore'), L.healthRow('Cloudflare tunnel', 'tunnel'), L.healthRow('Tailscale', 'tailscale_node'),
        L.healthRow('Local ingress', 'webhook_local'), L.healthRow('Database path', 'database')]}),
    // R143: three grid rows taller for the third (Anthropic) row at the standard 16/32 text; the code version tile and the edge timeline follow.
    L.providerStatus({id: 11, title: 'Providers · status', gridPos: pos(16, y + 1, 8, 12), anthropic: true}), version];
}

function build() {
  return L.dashboard({uid: 'mw-agent', description: 'Debian integration agent: receipt pipeline, receipt recognizer, group chat summary, Review app, Muse, units and connectivity.',
    time: {from: 'now-6h', to: 'now'}, refresh: '1m',
    panels: [...pipeline(), ...recognizer(), ...groupChat(), ...reviewApp(), ...muse(), ...workers(), ...connectivity()]});
}
module.exports = {build};
