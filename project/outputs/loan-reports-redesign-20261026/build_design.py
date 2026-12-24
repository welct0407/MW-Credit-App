"""Loan Reports redesign — single specification for the proposed parallel dashboard.

Run from the repository root with bundled Python:
    python3 -I project/outputs/loan-reports-redesign-20261026/build_design.py
It rewrites layout.json (machine-readable, for the installer) and the generated card tables in DESIGN.md
(between the GENERATED markers). The specification below is the authority; edit it, not the outputs.

Card references: an integer is an existing saved question on dashboard 3 (reused as is, with placement-level
presentation overrides only); a string key is a new question defined in NEW_QUESTIONS; "text:..." and
"heading:..." are virtual cards; "iframe:matrix" is the custom BCG matrix dashcard, copied verbatim from live
dashcard 1501. A list as the reference is a vertical stack of cards in one column (see `stack`).

Placement options (the installer applies them generically):
    title       -> visualization_settings['card.title'] (and inside a visualizer block when present)
    description -> visualization_settings['card.description'] (words moved out of a shortened title)
    vs          -> merged into visualization_settings (and inside visualization.settings for visualizer-format
                   placements copied from dashboard 3, where the inner settings win at render time)
    columns     -> {'order': [...], 'hide': [...]} -> table.columns from the card's result_metadata names: the
                   named columns first in that order, the rest in their saved order, hidden ones disabled
    hide_empty  -> visualization_settings['card.hide_empty'] = True (Metabase hides the card when it has no rows)
    params      -> the dashboard filters mapped on this placement (default: the tab's filter list)
    note        -> documentation only

New-question options for native questions with their own filters (16 December 2026, Compare tab):
    tags          -> {tag: {'parameter': <filter id>, 'kind': 'date'|'text', 'display': ...}}: the installer builds the
                     template tags (date = field filter on field 82, alias d."Date"; text = variable) and maps the filters
    dry_run_cases -> [{'label', 'values': {<filter id>: value}}]: extra filter values `--refine --dry-run` runs and reports
                     (rows, Status text and blank Compare cells; never amounts)
A filter whose `replaces` is empty is new on dashboard 32; `static_values` gives its static value list.

Revision 2 (26 October 2026, after the owner's review of the first build): new questions replace reused ones
wherever a placement setting cannot reach the plan (sorted lanes, top-N + others, strips, statement tables),
and every placement carries the settings Metabase needs to look like the prototype boards.
"""
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
GRID = 24
SITE = 'https://reports.mw-credit.com'

# ---------------------------------------------------------------------------------------------------------
# Dashboard-level definitions
# ---------------------------------------------------------------------------------------------------------
# 9 Nov 2026 decommission (DecommissionLoanReports.mjs): dashboard 32 renamed "Loan Reports" and collection 10
# "Loan Reports · dashboard"; dashboard 3 archived. Names here are used only by --publish, which never replays.
DASHBOARD = {
    'name': 'Loan Reports',
    'collection': {'name': 'Loan Reports · dashboard', 'parent_collection_id': 5,
                   'description': 'Parallel redesign of Loan Reports (dashboard 3) for side-by-side review. '
                                  'Reuses the governed models and saved questions; new questions live here.'},
    'description': 'Parallel redesign of Loan Reports for owner review. Live PROD OLAP · THB · Bangkok dates. '
                   'Same models, snippets and saved questions as dashboard 3; diagnostics on the Data health tab.',
    'auto_apply_filters': True,
    # Full width (30 Oct): the five Collection lanes were cramped in Metabase's fixed-width grid on wide screens.
    'width': 'full',
}

# New parameter id -> definition. `replaces` lists the dashboard-3 parameter ids whose card mappings the
# installer copies (same template tag or model dimension) when it places a reused card.
PARAMETERS = [
    {'id': 'period', 'name': 'Period', 'slug': 'period', 'type': 'date/all-options', 'default': 'past29days~',
     'replaces': ['overview-trend-period', 'review-position-trend', 'review-performance', 'bp-period', 'bd-period']},
    {'id': 'statement-period', 'name': 'Statement period', 'slug': 'statement_period', 'type': 'date/all-options',
     'default': 'thismonth', 'replaces': ['review-income', 'review-flow', 'pt-period']},
    {'id': 'position-date', 'name': 'Date', 'slug': 'position_date', 'type': 'date/all-options', 'default': 'today',
     'replaces': ['review-position']},
    {'id': 'account', 'name': 'Account', 'slug': 'account', 'type': 'string/=', 'default': ['__ALL__'],
     'values_source': {'card_id': 199}, 'replaces': ['review-account']},
    {'id': 'population', 'name': 'Population', 'slug': 'population', 'type': 'string/=',
     'default': ['All with loan history'], 'values_source': 'copy', 'replaces': ['bp-population']},
    {'id': 'borrower', 'name': 'Borrower', 'slug': 'borrower', 'type': 'string/=', 'default': None,
     'values_source': {'card_id': 277}, 'replaces': ['bd-borrower']},
    {'id': 'scenario-amount', 'name': 'Scenario · additional principal', 'slug': 'scenario_amount',
     'type': 'number/=', 'default': [0], 'replaces': ['bd-amount']},
    {'id': 'collection-borrower', 'name': 'Collection · borrower', 'slug': 'collection_borrower', 'type': 'string/=',
     'default': None, 'values_source': {'card_id': 77}, 'replaces': ['collection-detail-borrower']},
    {'id': 'collection-status', 'name': 'Collection · status', 'slug': 'collection_status', 'type': 'string/=',
     'default': None, 'values_source': 'copy', 'replaces': ['collection-detail-status']},
    {'id': 'partner', 'name': 'Partner', 'slug': 'partner', 'type': 'string/=', 'default': None,
     'values_source': {'card_id': 324}, 'multi': True, 'replaces': ['pt-partner']},
    {'id': 'settlement-status', 'name': 'Settlement status', 'slug': 'settlement_status', 'type': 'string/=',
     'default': None, 'values_source': 'copy', 'replaces': ['pt-status']},
    {'id': 'scenario', 'name': 'Scenario', 'slug': 'scenario', 'type': 'string/=', 'default': ['Planning'],
     'values_source': 'copy', 'replaces': ['fp-scenario']},
    {'id': 'interest-collected', 'name': 'Interest collected %', 'slug': 'interest_collected', 'type': 'number/=',
     'default': [100], 'replaces': ['fp-ci']},
    {'id': 'principal-collected', 'name': 'Principal collected %', 'slug': 'principal_collected',
     'type': 'number/=', 'default': [100], 'replaces': ['fp-cp']},
    {'id': 'overdue-recovered', 'name': 'Overdue recovered %', 'slug': 'overdue_recovered', 'type': 'number/=',
     'default': [0], 'replaces': ['fp-rr']},
    {'id': 'loan-kind', 'name': 'Loan type', 'slug': 'loan_kind', 'type': 'string/=', 'default': ['All'],
     'values_source': 'copy', 'replaces': ['fp-kind']},
    {'id': 'target', 'name': 'Interest target ฿', 'slug': 'target', 'type': 'number/=', 'default': None,
     'replaces': ['fp-target']},
    {'id': 'plan-lending', 'name': 'Plan · new lending ฿', 'slug': 'plan_lending', 'type': 'number/=',
     'default': None, 'replaces': ['fp-lending']},
    {'id': 'plan-expenses', 'name': 'Plan · cash expenses ฿', 'slug': 'plan_expenses', 'type': 'number/=',
     'default': None, 'replaces': ['fp-expenses']},
    {'id': 'plan-withdrawals', 'name': 'Plan · payouts & withdrawals ฿', 'slug': 'plan_withdrawals',
     'type': 'number/=', 'default': None, 'replaces': ['fp-withdrawals']},
    {'id': 'plan-inflows', 'name': 'Plan · external inflows ฿', 'slug': 'plan_inflows', 'type': 'number/=',
     'default': None, 'replaces': ['fp-inflows']},
    {'id': 'plan-reserve', 'name': 'Plan · cash reserve ฿', 'slug': 'plan_reserve', 'type': 'number/=',
     'default': None, 'replaces': ['fp-reserve']},
    # 16 Dec 2026 (owner, pending item #3): the Compare tab's own filters. New on dashboard 32 (no dashboard-3 origin), so
    # `replaces` is empty and `--refine` appends them to the live parameters. `compare-range` counts only when Custom is chosen.
    {'id': 'compare-to', 'name': 'Compare to', 'slug': 'compare_to', 'type': 'string/=', 'default': ['Same days last month'],
     'static_values': ['Same days last month', 'Previous period of equal length', 'Custom'], 'replaces': []},
    {'id': 'compare-range', 'name': 'Compare range · Custom only', 'slug': 'compare_range', 'type': 'date/all-options',
     'default': None, 'replaces': []},
]
COMPARE_MODES = PARAMETERS[-2]['static_values']

FORECAST_PARAMS = ['scenario', 'interest-collected', 'principal-collected', 'overdue-recovered', 'loan-kind', 'target']
PLAN_PARAMS = FORECAST_PARAMS + ['plan-lending', 'plan-expenses', 'plan-withdrawals', 'plan-inflows', 'plan-reserve']

# Shared visualization fragments
BAHT = {'number_style': 'decimal', 'decimals': 0, 'number_separators': '.,', 'compact': False}
PCT = {'number_style': 'percent', 'decimals': 1, 'number_separators': '.,'}
STATUS = {'not_paid': '#ED6E6E', 'partial': '#F9A825', 'overdue': '#7172AD', 'long': '#90A4AE', 'paid': '#1E9F5A'}
BLUE, TEAL, ORANGE = '#509EE3', '#178F8A', '#EB6834'
GREEN, RED = '#13855B', '#D1495B'  # money in / money out (Cashflow waterfall, Income charts)
AMOUNT_COLUMNS = ['This period', 'Previous period', 'Change', 'Change %']
# v0.63.18.1 frontend (checked in its bundle, 9 Nov 2026): there is no legend on/off setting (graph.show_legend is ignored; a chart
# with two or more series always shows its legend), axis names toggle with graph.<axis>.labels_enabled, and stacked charts reverse
# their legend unless legend.is_reversed is false.
UNREVERSED = {'legend.is_reversed': False}
# Band cards: costs red like the Cashflow money-out colour, by the same scalar segment rule that makes Income green (UX-IN-03).
COST_RED = {'scalar.segments': [{'min': -1000000000000, 'max': 0, 'color': '#D1495B', 'label': ''}]}


def cols(names, fmt=BAHT):
    return {json.dumps(['name', n]): dict(fmt) for n in names}


def titled(name, title, fmt=BAHT):
    return {json.dumps(['name', name]): {**fmt, 'column_title': title}}


def today_sql(done, total, name, goal):
    """Today progress bar query on model 73: the amount done and its total (the goal), whole baht."""
    return f"SELECT \"{done}\" AS \"{name}\",\"{total}\" AS \"{goal}\" FROM {{{{#73}}}}"


def today_bar(done, goal):
    """Today progress bar (9 Nov 2026, fourth round): Metabase's progress visualization with the goal read from a column
    (v0.63 accepts a column name in progress.goal): the bar spans the whole card, the amount done sits on the bar and
    "Goal <total>" beneath it, so no label column eats into the bar (owner: numbers below the bar so it looks longer)."""
    return {'progress.value': done, 'progress.goal': goal, 'progress.color': '#067647', 'column_settings': cols([done, goal])}


# ---------------------------------------------------------------------------------------------------------
# New questions (saved in the proposed collection). Fields:
#   basis       the governed source (model, snippet or origin question)
#   origin      the dashboard-3 question whose query, template tags and parameter mappings the copy inherits
#               (the installer copies the mapping contract from that origin; `params` names the new filter ids)
#   kind        'native' (sql given, with {{#id}} model tags and the origin's template tags) | 'mbql' (query given)
#   settings    visualization_settings of the saved question
#   reconcile   what Chase checks against the origin with the same filters
# ---------------------------------------------------------------------------------------------------------
LANE_FIELDS = ['Borrower', 'Borrower ID', 'Daily Collection Status']


def lane(status, emoji_name, first, first_title, second, second_title, sort_field, origin, tint, widths):
    """Copy of a Collection Monitor lane (MBQL on model 77 Collection Worklist) with the prototype's columns
    and a sort by amount. Hidden columns keep the origin's click-through to Borrower Detail. Column titles are
    short so headers fit a 6-column card; the row tint is a rule on the hidden status column so every cell of
    the row gets the same colour (a rule on a visible column darkens that cell)."""
    fields = ['Borrower', first, second] + LANE_FIELDS[1:]
    return {
        'name': f'{emoji_name} · lane', 'display': 'table', 'kind': 'mbql',
        'basis': 'model 77 Collection Worklist', 'origin': origin, 'params': [],
        'definition': f'MBQL on model 77 filtered Daily Collection Status = {status!r}; fields {fields}; '
                      f'ORDER BY {sort_field} desc, Borrower asc. Same rows as question {origin}, resorted. Column titles '
                      f'Name / {first_title} / {second_title}; widths {widths} px for the three visible columns.',
        'query': {'source-table': 'card__77', 'filter': ['=', ['field', 'Daily Collection Status', {'base-type': 'type/Text'}], status],
                  'fields': [['field', f, {'base-type': 'type/Text' if f in LANE_FIELDS else 'type/Decimal'}] for f in fields],
                  'order-by': [['desc', ['field', sort_field, {'base-type': 'type/Decimal'}]],
                               ['asc', ['field', 'Borrower', {'base-type': 'type/Text'}]]]},
        'settings': {'table.pivot': False,
                     'table.columns': [{'name': f, 'enabled': f not in ('Borrower ID', 'Daily Collection Status')} for f in fields],
                     'table.column_widths': widths,
                     'column_settings': {**titled('Borrower', 'Name', {}), **titled(first, first_title), **titled(second, second_title)},
                     'table.column_formatting': [{'id': 0, 'columns': ['Daily Collection Status'], 'type': 'single', 'operator': '=',
                                                  'value': status, 'color': tint, 'highlight_row': True}],
                     'copy_from_origin': ['click_behavior']},
        'reconcile': f'Same Borrower set and the same values per borrower as question {origin} (order differs).',
    }


# ---------------------------------------------------------------------------------------------------------
# Compare tab (16 Dec 2026, owner pending item #3; UX PC-01 to PC-08; position sources settled by Archie).
# Every Compare question starts with COMPARE_RANGES, which resolves the two ranges once:
#   This    = the selected Period, its end clamped to today unless it starts in the future (public.olap_reporting_date()); "period still open" when it ends today.
#   Compare = Same days last month: start - 1 month and end - 1 month, each clamped to the month end by Postgres
#             (29-31 Mar -> 28 Feb, or 29 Feb in a leap year); a whole calendar month (start on the 1st, clamped end on a
#             month end) compares with the whole previous month.
#             Previous period of equal length: the clamped This length, ending the day before This starts.
#             Custom: the Compare range filter (counted only in this mode), its end clamped to today.
# A side is blank (NULL, never 0) when its range is not continuous, starts in the future or starts before the reporting
# calendar (public.reporting_statement_calendar, which opens on 2026-08-01); the reason is in the range card's Status.
# Basis: posting dates on models 70 Loan Book, 71 Repayment Ledger and 186 Income Events (as questions 217-219, 384, 387);
# cash in and out from public.reporting_cash_period() (snippet 3) for All accounts, blank before that scope's Available From.
# Field filters use the `[[{{tag}} --]]` pattern of question 387: the set filter replaces the rest of that line.
# 16 Dec 2026 (owner): the vs-previous tables of Performance (387) and Income (384) use the same ranges through ranges_sql()
# with their own period tag and the mode fixed to Same days last month (no Compare to or Compare range tags).
# ---------------------------------------------------------------------------------------------------------
RANGES_TEMPLATE = """WITH clock AS (SELECT public.olap_reporting_date() today),
 available AS (SELECT min("Date") starts FROM public.reporting_statement_calendar),
 picked AS (
 SELECT d."Date" FROM (SELECT generate_series(DATE '1900-01-01',DATE '2199-12-31',INTERVAL '1 day')::date AS "Date") d
 WHERE [[{{period}} --]] d."Date" BETWEEN (SELECT starts FROM available) AND (SELECT today FROM clock)
 ), custom AS (
 SELECT d."Date" FROM (SELECT generate_series(DATE '1900-01-01',DATE '2199-12-31',INTERVAL '1 day')::date AS "Date") d
 WHERE [[{{compare_range}} --]] false
 ), mode AS (SELECT coalesce(NULL [[,{{compare_to}}]],'__DEFAULT__') m),
 sel AS (SELECT min("Date") s,max("Date") e,count(*)::int n FROM picked),
 cus AS (SELECT min("Date") s,max("Date") e,count(*)::int n FROM custom),
 this AS (SELECT s.s,CASE WHEN s.s>k.today THEN s.e ELSE least(s.e,k.today) END e,s.n,coalesce(s.n=s.e-s.s+1,false) continuous,k.today,a.starts avail,m.m
 FROM sel s CROSS JOIN clock k CROSS JOIN available a CROSS JOIN mode m),
 cmp AS (
 SELECT t.*,c.n cn,
 CASE t.m WHEN 'Custom' THEN c.s WHEN 'Previous period of equal length' THEN t.s-(t.e-t.s+1)
 WHEN 'Same days last month' THEN (t.s-INTERVAL '1 month')::date END cs,
 CASE t.m WHEN 'Custom' THEN CASE WHEN c.s>t.today THEN c.e ELSE least(c.e,t.today) END WHEN 'Previous period of equal length' THEN t.s-1
 WHEN 'Same days last month' THEN CASE WHEN t.s=date_trunc('month',t.s)::date AND t.e=(date_trunc('month',t.e)+INTERVAL '1 month -1 day')::date
 THEN date_trunc('month',t.e)::date-1 ELSE (t.e-INTERVAL '1 month')::date END END ce,
 CASE WHEN t.m='Custom' THEN coalesce(c.n=c.e-c.s+1,false) ELSE true END ccontinuous
 FROM this t CROSS JOIN cus c
 ), r AS (
 SELECT c.*,
 c.continuous AND c.s<=c.today AND c.s>=c.avail AS tok,
 c.continuous AND c.s<=c.today AND c.ccontinuous AND coalesce(c.cs<=c.today AND c.cs>=c.avail,false) AS cok,
 concat_ws(' · ',
 CASE WHEN c.n=0 THEN 'No dates selected' WHEN NOT c.continuous THEN 'Choose one continuous Period'
 WHEN c.s>c.today THEN 'Period is in the future: blank'
 WHEN c.s<c.avail THEN 'Period starts before '||to_char(c.avail,'FMDD Mon YYYY')||': blank'
 WHEN c.e=c.today THEN 'Period still open' END,
 CASE WHEN NOT c.continuous OR c.s>c.today THEN NULL
 WHEN c.m NOT IN (__MODES__) THEN 'Unknown Compare to: blank'
 WHEN c.m='Custom' AND c.cn=0 THEN 'Choose a Compare range'
 WHEN NOT c.ccontinuous THEN 'Choose one continuous Compare range'
 WHEN c.cs>c.today THEN 'Compare range is in the future: blank'
 WHEN c.cs<c.avail THEN 'Compare starts before '||to_char(c.avail,'FMDD Mon YYYY')||': blank' END) AS status
 FROM cmp c
 ), periods AS (
 SELECT v.p,v.s,v.e,v.ok FROM r CROSS JOIN LATERAL (VALUES ('this',r.s,r.e,r.tok),('compare',r.cs,r.ce,r.cok)) v(p,s,e,ok)
 )""".replace('__DEFAULT__', COMPARE_MODES[0]).replace('__MODES__', ','.join(f"'{m}'" for m in COMPARE_MODES))
FIXED_CUSTOM = (' custom AS (\n SELECT d."Date" FROM (SELECT generate_series(DATE \'1900-01-01\',DATE \'2199-12-31\',INTERVAL \'1 day\')::date AS "Date") d\n'
                ' WHERE [[{{compare_range}} --]] false\n )')
FIXED_MODE = " mode AS (SELECT coalesce(NULL [[,{{compare_to}}]],'%s') m)" % COMPARE_MODES[0]


def ranges_sql(period_tag='period', modes=True):
    """The one range resolver: This, Compare (as `periods` rows 'this' and 'compare') and their status. With modes=False the
    comparison is always Same days last month and the query names only `period_tag` (for 384 and 387)."""
    sql = RANGES_TEMPLATE.replace('{{period}}', '{{' + period_tag + '}}')
    if not modes:
        for old, new in ((FIXED_CUSTOM, ' custom AS (SELECT NULL::date AS "Date" WHERE false)'),
                         (FIXED_MODE, " mode AS (SELECT '%s'::text m)" % COMPARE_MODES[0])):
            assert sql.count(old) == 1, old
            sql = sql.replace(old, new)
    return sql


COMPARE_RANGES = ranges_sql()


def vs_previous_sql(period_tag, totals, rows):
    """384 and 387 (16 Dec 2026): This and Previous = Same days last month from ranges_sql(); `totals` computes one row per valid
    side (`periods` p with p, s, e); `rows` are (measure, expression over t). Columns and Change % as before (Change ÷ |previous|,
    blank when previous is 0); a side that is not valid (before 2026-08-01, future, non-continuous) is blank, never 0."""
    values = ','.join(f"({i},'{m}',{e})" for i, (m, e) in enumerate(rows, 1))
    return (ranges_sql(period_tag, modes=False) + ',\n totals AS (\n' + totals + '\n FROM periods p WHERE p.ok\n ), m AS (\n'
            " SELECT v.ord,v.metric,max(v.amount) FILTER (WHERE q.p='this') cur,max(v.amount) FILTER (WHERE q.p='compare') prev\n"
            ' FROM periods q LEFT JOIN totals t USING (p) CROSS JOIN LATERAL (VALUES ' + values + ') v(ord,metric,amount)\n'
            ' GROUP BY v.ord,v.metric\n )\n'
            'SELECT metric AS "Measure",cur AS "This period",prev AS "Previous period",cur-prev AS "Change",'
            '(cur-prev)/nullif(abs(prev),0) AS "Change %" FROM m ORDER BY ord')


# Performance (387): the measures of questions 217-219 and 234 on models 71 and 70, as before.
PERF_VS_PREVIOUS_SQL = vs_previous_sql('performance_period', """ SELECT p.p,
 (SELECT coalesce(sum(s."Gross Profit"),0) FROM {{#71}} s WHERE s."Payment Date" BETWEEN p.s AND p.e) interest,
 (SELECT coalesce(sum(s."Principal Amount"),0) FROM {{#70}} s WHERE s."Loan Date" BETWEEN p.s AND p.e) issued,
 (SELECT count(*) FROM {{#70}} s WHERE s."Loan Date" BETWEEN p.s AND p.e) loans,
 (SELECT coalesce(sum(s."Principal Paid"),0) FROM {{#71}} s WHERE s."Payment Date" BETWEEN p.s AND p.e) returned""",
    [('Gross profit', 't.interest'), ('Principal issued', 't.issued'), ('Loans issued', 't.loans::numeric'),
     ('Principal returned', 't.returned'), ('Net principal deployed', 't.issued-t.returned')])
# Income (384): model 186, costs negative (9 Nov 2026), Net profit = Income + Expenses + Write-offs, per day over the side's days.
INCOME_VS_PREVIOUS_SQL = vs_previous_sql('statement_period', """ SELECT p.p,p.e-p.s+1 days,
 coalesce((SELECT sum(e."Income") FROM {{#186}} e WHERE e."Date" BETWEEN p.s AND p.e),0) income,
 -abs(coalesce((SELECT sum(e."Expenses") FROM {{#186}} e WHERE e."Date" BETWEEN p.s AND p.e),0)) expenses,
 -coalesce((SELECT sum(e."Principal Write-offs") FROM {{#186}} e WHERE e."Date" BETWEEN p.s AND p.e),0) writeoffs""",
    [('Income', 't.income'), ('Expenses', 't.expenses'), ('Write-offs less recoveries', 't.writeoffs'),
     ('Net profit', 't.income+t.expenses+t.writeoffs'), ('Net profit per day', '(t.income+t.expenses+t.writeoffs)/nullif(t.days,0)')])
# Same-days-last-month cases (owner, 16 Dec 2026), run by --refine --dry-run.
VS_PREVIOUS_CASES = [
    {'label': 'this month (open)', 'values': {'@': 'thismonth'}},
    {'label': 'whole November', 'values': {'@': 'lastmonth'}},
    {'label': '29-31 Mar 2027 (future, blank)', 'values': {'@': '2027-03-29~2027-03-31'}},
    {'label': '29-31 Oct (vs 29-30 Sep)', 'values': {'@': '2026-10-29~2026-10-31'}},
    {'label': 'August (previous before 2026-08-01)', 'values': {'@': '2026-08-01~2026-08-31'}},
]


def vs_cases(filter_id):
    return [{'label': c['label'], 'values': {filter_id: c['values']['@']}} for c in VS_PREVIOUS_CASES]

# Position at the end D of each side: D = today reads the live models (73 Outstanding Principal and Active Loans; distinct
# Borrower ID of model 70 loans with Loan Status 'Active'), an earlier D the end-of-day row of public.reporting_daily_snapshot
# (complete from 2026-08-01); a missing row is blank. Overdue (as now recorded) has no snapshot column: it is rebuilt with the
# rule of reporting_charge_payment_health_v1 from olap_charges_analytics and olap_repayments_analytics (charges dated before D
# with principal, interest and late charge due >= 0 and above 0 in total, minus repayments dated on or before D, each component
# floored at 0, counting charges left above 0.005). At D = today it equals the view's overdue total (proved 16 Dec 2026: same
# sum, 339 of 339 charges). Later edits to a charge (late charges added after D) show, hence "as now recorded".
SNAPSHOT_AT = ('(SELECT s."{col}"::numeric FROM public.reporting_daily_snapshot s WHERE s."Snapshot Date"=p.e '
               'ORDER BY s."Generated At" DESC NULLS LAST LIMIT 1)')
OVERDUE_AT = """(SELECT sum(x.left_due) FROM (
 SELECT greatest(c."Principal Due"::numeric-coalesce(sum(y."Principal Paid"::numeric),0),0)
 +greatest(c."Interest Due"::numeric-coalesce(sum(y."Interest Paid"::numeric),0),0)
 +greatest(c."Late Charge Due"::numeric-coalesce(sum(y."Late Charge Paid"::numeric),0),0) left_due
 FROM public.olap_charges_analytics c LEFT JOIN public.olap_repayments_analytics y ON y."Ref Charges"=c."Row ID" AND y."Payment Date"<=p.e
 WHERE c."Charge Date"<p.e AND c."Principal Due"::numeric>=0 AND c."Interest Due"::numeric>=0
 AND c."Principal Due"::numeric+c."Interest Due"::numeric+c."Late Charge Due"::numeric>0
 GROUP BY c."Row ID",c."Principal Due",c."Interest Due",c."Late Charge Due") x WHERE x.left_due>0.005)"""


def position_at(live, column):
    return f"CASE WHEN p.e=(SELECT today FROM clock) THEN {live} ELSE {SNAPSHOT_AT.format(col=column)} END"


POSITION_PRINCIPAL = position_at('(SELECT o."Outstanding Principal" FROM {{#73}} o LIMIT 1)', 'Outstanding Principal EOD')
POSITION_LOANS = position_at('(SELECT o."Active Loans"::numeric FROM {{#73}} o LIMIT 1)', 'Active Loans EOD')
POSITION_BORROWERS = position_at('(SELECT count(DISTINCT b."Borrower ID")::numeric FROM {{#70}} b WHERE b."Loan Status"=\'Active\')', 'Active Borrowers EOD')

# Rows in the owner's order (Archie, 16 Dec 2026): group, short name, good direction (1 up, -1 down, 0 none: Effect blank
# unless the two sides are equal in whole baht), the expression over the per-side sources below. Costs are positive amounts.
COMPARE_ROWS = [
    ('Flows', 'Gross profit', 1, 'r71.interest'),
    ('Flows', '· of which late charges', 1, 'e186.late'),
    ('Flows', 'Principal issued', 1, 'l70.issued'),
    ('Flows', 'Loans issued', 1, 'l70.loans'),
    ('Flows', 'Principal returned', 1, 'r71.returned'),
    ('Flows', 'Net principal deployed', 0, 'l70.issued-r71.returned'),
    ('Flows', 'Loans closed', 0, 'l70.closed'),
    ('Flows', 'Expenses', -1, 'e186.expenses'),
    ('Flows', 'Write-offs less recoveries', -1, 'e186.writeoffs'),
    ('Flows', 'Net profit', 1, 'e186.income-e186.expenses-e186.writeoffs'),
    ('Cash', 'Cash in', 0, 'cash.cash_in'),
    ('Cash', 'Cash out', 0, 'cash.cash_out'),
    ('Cash', 'Net cash movement', 0, 'cash.cash_in-cash.cash_out'),
    ('End of period', 'Outstanding principal', 1, 'pos.principal'),
    ('End of period', 'Active loans', 1, 'pos.loans'),
    ('End of period', 'Active borrowers', 1, 'pos.borrowers'),
    ('End of period', 'Overdue (as now recorded)', -1, 'pos.overdue'),
]

# Per-side sources: one pass over each model per side (only sides whose range is valid).
COMPARE_SOURCES = """ sides AS (SELECT p.* FROM periods p WHERE p.ok),
 r71 AS (SELECT p.p,coalesce(sum(x."Gross Profit"),0) interest,coalesce(sum(x."Principal Paid"),0) returned
 FROM sides p LEFT JOIN {{#71}} x ON x."Payment Date" BETWEEN p.s AND p.e GROUP BY p.p),
 l70 AS (SELECT p.p,(SELECT coalesce(sum(x."Principal Amount"),0) FROM {{#70}} x WHERE x."Loan Date" BETWEEN p.s AND p.e) issued,
 (SELECT count(*) FROM {{#70}} x WHERE x."Loan Date" BETWEEN p.s AND p.e)::numeric loans,
 (SELECT count(*) FROM {{#70}} x WHERE x."Close Date" BETWEEN p.s AND p.e)::numeric closed FROM sides p),
 e186 AS (SELECT p.p,coalesce(sum(x."Income"),0) income,abs(coalesce(sum(x."Expenses"),0)) expenses,
 coalesce(sum(x."Principal Write-offs"),0) writeoffs,coalesce(sum(x."Late Charges Received"),0) late
 FROM sides p LEFT JOIN {{#186}} x ON x."Date" BETWEEN p.s AND p.e GROUP BY p.p),
 cash AS (SELECT p.p,CASE WHEN p.s>=c."Available From" THEN c."Money In" END cash_in,CASE WHEN p.s>=c."Available From" THEN c."Money Out" END cash_out
 FROM sides p LEFT JOIN LATERAL public.reporting_cash_period(p.s,p.e,'__ALL__') c ON true),
 pos AS (SELECT p.p,__PRINCIPAL__ principal,__LOANS__ loans,__BORROWERS__ borrowers,__OVERDUE__ overdue FROM sides p)""" \
    .replace('__PRINCIPAL__', POSITION_PRINCIPAL).replace('__LOANS__', POSITION_LOANS) \
    .replace('__BORROWERS__', POSITION_BORROWERS).replace('__OVERDUE__', OVERDUE_AT)

EFFECT = ("CASE WHEN cur IS NULL OR cmp IS NULL THEN NULL WHEN round(cur)=round(cmp) THEN '⚪ Same' WHEN dir=0 THEN NULL "
          "WHEN sign(cur-cmp)=dir THEN '🟢 Better' ELSE '🔴 Worse' END")


def compare_table_sql():
    values = ',\n '.join(f"({i},'{g}','{m}',{d},{e})" for i, (g, m, d, e) in enumerate(COMPARE_ROWS, 1))
    return (COMPARE_RANGES + ',\n' + COMPARE_SOURCES + """,
 m AS (
 SELECT v.ord,v.grp,v.measure,v.dir,max(v.amount) FILTER (WHERE t.p='this') cur,max(v.amount) FILTER (WHERE t.p='compare') cmp
 FROM periods t LEFT JOIN r71 USING (p) LEFT JOIN l70 USING (p) LEFT JOIN e186 USING (p) LEFT JOIN cash USING (p) LEFT JOIN pos USING (p)
 CROSS JOIN LATERAL (VALUES
 """ + values + """) v(ord,grp,measure,dir,amount)
 GROUP BY v.ord,v.grp,v.measure,v.dir
 )
SELECT measure AS "Measure",CASE WHEN cmp<>0 THEN (cur-cmp)/abs(cmp) END AS "Change %",cur AS "This",cmp AS "Compare",
 cur-cmp AS "Change",""" + EFFECT + """ AS "Effect",grp AS "Group" FROM m ORDER BY ord""")


def compare_card_sql(expr):
    """Number card with trend: one row (Date = This end, This, Compare); the smart scalar compares This with the Compare column."""
    return (COMPARE_RANGES + ',\n sides AS (SELECT p.* FROM periods p WHERE p.ok),\n v AS (SELECT p.p,' + expr + ' amount FROM sides p)\n'
            "SELECT r.e AS \"Date\",(SELECT amount FROM v WHERE p='this') AS \"This\",(SELECT amount FROM v WHERE p='compare') AS \"Compare\" FROM r")


COLLECTED = ('(SELECT coalesce(sum(coalesce(x."Gross Profit",0)+coalesce(x."Principal Paid",0)),0) FROM {{#71}} x '
             'WHERE x."Payment Date" BETWEEN p.s AND p.e)')
COMPARE_RANGE_SQL = COMPARE_RANGES + """,
 snap AS (SELECT DISTINCT s."Snapshot Date" d FROM public.reporting_daily_snapshot s)
SELECT CASE WHEN r.continuous THEN to_char(r.s,'FMDD Mon YYYY')||' – '||to_char(r.e,'FMDD Mon YYYY') END AS "This",
 CASE WHEN r.continuous AND r.ccontinuous AND r.cs IS NOT NULL THEN to_char(r.cs,'FMDD Mon YYYY')||' – '||to_char(r.ce,'FMDD Mon YYYY') END AS "Compare",
 CASE WHEN r.continuous AND r.ccontinuous AND r.cs IS NOT NULL THEN (r.e-r.s+1)||' vs '||(r.ce-r.cs+1)||' days' WHEN r.continuous THEN (r.e-r.s+1)||' days' END AS "Days",
 r.m AS "Compare to",
 nullif(concat_ws(' · ',nullif(r.status,''),
 CASE WHEN r.tok AND r.e<r.today AND NOT EXISTS (SELECT 1 FROM snap WHERE d=r.e) THEN 'No end-of-day snapshot for '||to_char(r.e,'FMDD Mon')||': position blank' END,
 CASE WHEN r.cok AND r.ce<r.today AND NOT EXISTS (SELECT 1 FROM snap WHERE d=r.ce) THEN 'No end-of-day snapshot for '||to_char(r.ce,'FMDD Mon')||': position blank' END),'') AS "Status"
FROM r"""
COMPARE_PACE_SQL = COMPARE_RANGES + """,
 days AS (SELECT p.p,g.d::date d,(g.d::date-p.s+1) day_no FROM periods p CROSS JOIN LATERAL generate_series(p.s,p.e,INTERVAL '1 day') g(d) WHERE p.ok),
 paid AS (SELECT x."Payment Date" d,sum(coalesce(x."Gross Profit",0)+coalesce(x."Principal Paid",0)) amount FROM {{#71}} x
 WHERE x."Payment Date" BETWEEN (SELECT min(d) FROM days) AND (SELECT max(d) FROM days) GROUP BY 1),
 cum AS (SELECT y.p,y.day_no,sum(coalesce(z.amount,0)) OVER (PARTITION BY y.p ORDER BY y.day_no) amount FROM days y LEFT JOIN paid z ON z.d=y.d)
SELECT day_no AS "Day",max(amount) FILTER (WHERE p='this') AS "This",max(amount) FILTER (WHERE p='compare') AS "Compare"
FROM cum GROUP BY day_no ORDER BY day_no"""

# Template tags declared per question (the installer builds them and maps the dashboard filters onto them).
COMPARE_TAGS = {'period': {'parameter': 'period', 'kind': 'date', 'display': 'Period'},
                'compare_range': {'parameter': 'compare-range', 'kind': 'date', 'display': 'Compare range'},
                'compare_to': {'parameter': 'compare-to', 'kind': 'text', 'display': 'Compare to'}}
COMPARE_PARAMS = ['period', 'compare-to', 'compare-range']
# Dry-run cases (ProposedLoanReports.mjs --refine --dry-run): the defaults run first, then each case; the report lists
# rows, the Status text and which Compare cells are blank (no amounts).
COMPARE_CASES = [
    {'label': 'this month, same days last month', 'values': {'period': 'thismonth'}},
    {'label': 'previous period of equal length', 'values': {'period': 'thismonth', 'compare-to': ['Previous period of equal length']}},
    {'label': 'whole previous calendar month', 'values': {'period': 'lastmonth'}},
    {'label': 'month-end clamp (29-31 Oct vs 29-30 Sep)', 'values': {'period': '2026-10-29~2026-10-31'}},
    {'label': 'custom range', 'values': {'period': 'thismonth', 'compare-to': ['Custom'], 'compare-range': '2026-11-01~2026-11-16'}},
    {'label': 'custom without a range', 'values': {'period': 'thismonth', 'compare-to': ['Custom']}},
    {'label': 'compare before 2026-08-01', 'values': {'period': '2026-08-01~2026-08-31'}},
    {'label': 'future period', 'values': {'period': 'next30days'}},
    {'label': 'non-continuous period', 'values': {'period': 'exclude-days-Sat-Sun'}},
    {'label': 'custom range in the future', 'values': {'period': 'thismonth', 'compare-to': ['Custom'], 'compare-range': 'next30days'}},
]


def compare_question(name, display, sql, definition, settings, reconcile, basis):
    return {'name': name, 'display': display, 'kind': 'native', 'basis': basis, 'origin': 217, 'params': COMPARE_PARAMS,
            'tags': COMPARE_TAGS, 'dry_run_cases': COMPARE_CASES, 'definition': definition, 'sql': sql,
            'settings': settings, 'reconcile': reconcile}


def trend_card(value_name, expr, basis, definition, reconcile, swap=False):
    settings = {'scalar.field': 'This', 'scalar.compact_primary_number': False,
                'scalar.comparisons': [{'id': 'compare', 'type': 'anotherColumn', 'column': 'Compare', 'label': 'Compare'}],
                'column_settings': cols(['This', 'Compare'])}
    if swap:
        settings['scalar.switch_positive_negative'] = True
    return compare_question(f'{value_name} · this and compare', 'smartscalar', compare_card_sql(expr), definition, settings, reconcile, basis)


COMPARE_QUESTIONS = {
    'compare.range': compare_question(
        'Compare · ranges', 'table', COMPARE_RANGE_SQL,
        'One row: the This and Compare ranges actually used (always printed), the day count of each, the Compare to mode and a '
        'Status: "Period still open" when This ends today, and why a side is blank (non-continuous, future, before the reporting '
        'calendar, missing Custom range, missing end-of-day snapshot).',
        {'table.pivot': False, 'table.column_widths': [190, 190, 110, 170]},
        'Ranges follow COMPARE_RANGES; checked by the dry-run cases.', 'public.reporting_statement_calendar; public.reporting_daily_snapshot'),
    'compare.collections': trend_card(
        'Collections', COLLECTED, 'model 71 Repayment Ledger (posting basis)',
        'Gross Profit (interest + late charges) + Principal Paid on model 71 by Payment Date for This and Compare; includes rebate offsets and net-offs.',
        'This equals the Gross profit + Principal returned rows of compare.table.'),
    'compare.interest': trend_card(
        'Gross interest', '(SELECT coalesce(sum(x."Gross Profit"),0) FROM {{#71}} x WHERE x."Payment Date" BETWEEN p.s AND p.e)',
        'model 71 Repayment Ledger (as question 217)', 'Gross Profit (interest + late charges) on model 71 by Payment Date for This and Compare.',
        'Equals the Gross profit row of compare.table; This equals question 217 for the same Period.'),
    'compare.disbursed': trend_card(
        'Principal issued', '(SELECT coalesce(sum(x."Principal Amount"),0) FROM {{#70}} x WHERE x."Loan Date" BETWEEN p.s AND p.e)',
        'model 70 Loan Book (as question 218)', 'Principal Amount on model 70 by Loan Date for This and Compare.',
        'Equals the Principal issued row of compare.table; This equals question 218 for the same Period.'),
    'compare.overdue': trend_card(
        'Overdue (as now recorded)', OVERDUE_AT, 'olap_charges_analytics and olap_repayments_analytics (rule of reporting_charge_payment_health_v1)',
        'Overdue at the end of This and of Compare, rebuilt with the charge-health rule; colours switched (a rise is red).',
        'Equals the Overdue row of compare.table; at today equals the overdue total of reporting_charge_payment_health_v1.', swap=True),
    'compare.table': compare_question(
        'Compare · this period and the comparison', 'table', compare_table_sql(),
        'One row per measure in three groups (hidden Group column): Flows (Gross profit, of which late charges, Principal issued, Loans issued, '
        'Principal returned, Net principal deployed, Loans closed, Expenses, Write-offs, Net profit), Cash (Cash in, Cash out, Net cash '
        'movement; gross, All accounts) and End of period (Outstanding principal, Active loans, Active borrowers, Overdue (as now recorded)). '
        'Columns Measure, Change % (Change ÷ |Compare|, blank when Compare is 0 or blank), This, Compare, Change, Effect (🟢 Better / '
        '🔴 Worse / ⚪ Same by the measure\'s good direction; blank for measures without one unless equal). Costs are positive amounts.',
        {'table.pivot': False, 'table.columns': [{'name': n, 'enabled': n != 'Group'} for n in ['Measure', 'Change %', 'This', 'Compare', 'Change', 'Effect', 'Group']],
         'table.column_widths': [190], 'column_settings': {**cols(['This', 'Compare', 'Change']), **cols(['Change %'], PCT)}},
        'This: Gross profit, Principal issued and Loans issued equal questions 217-219 for the same Period; Income, Expenses and '
        'Write-offs reconcile to question 384 rows on the same range; Cash in/out equal reporting_cash_period(__ALL__); positions at '
        'a past end equal reporting_daily_snapshot, at today models 73 and 70; Overdue at today equals the charge-health view.',
        'models 70 Loan Book, 71 Repayment Ledger, 186 Income Events; reporting_cash_period (snippet 3); reporting_daily_snapshot; '
        'charge-health rule'),
    'compare.pace': compare_question(
        'Compare · cumulative collections pace', 'line', COMPARE_PACE_SQL,
        'Cumulative Gross Profit + Principal Paid (model 71) by day number of each range: This (to today) and Compare as two lines.',
        {'graph.dimensions': ['Day'], 'graph.metrics': ['This', 'Compare'], 'graph.show_values': False, 'graph.x_axis.title_text': 'Day of period',
         'graph.y_axis.title_enabled': False, 'graph.colors': [BLUE, '#949AAB'],
         'series_settings': {'This': {'color': BLUE}, 'Compare': {'color': '#949AAB', 'line.style': 'dashed'}},
         'column_settings': cols(['This', 'Compare'])},
        'Last This point equals compare.collections This; last Compare point equals its Compare.', 'model 71 Repayment Ledger'),
}

NEW_QUESTIONS = {
    # ---- Today -------------------------------------------------------------------------------------------
    'today.principal-smart': {
        'name': 'Principal at work · change over the period', 'display': 'smartscalar', 'kind': 'mbql',
        'basis': 'model 74 Daily Performance', 'origin': 62, 'params': ['period'],
        'definition': 'MBQL on model 74: Outstanding Principal (max) by Date, filtered by Period on Date. '
                      'Smart scalar shows the latest completed-day value and the change against the first '
                      'date in the period (29 periods ago on the default 30-day Period). Whole baht.',
        'settings': {'scalar.compact_primary_number': False, 'scalar.comparisons': [{'id': 'first', 'type': 'periodsAgo', 'value': 29}]},
        'reconcile': 'Latest value equals question 62\'s last completed day; first value equals its first day (built, verified).',
    },
    # 9 Nov 2026 (owner, rounds two to four): the two Today cards are a progress bar with numbers. Round four: Metabase's own
    # progress bar with its goal read from a column, so the amounts sit on and below a full-width bar (see today_bar).
    'today.realization': {
        'name': 'Interest this month · received of projection', 'display': 'progress', 'kind': 'native',
        'basis': 'model 73 Portfolio Overview', 'origin': 52, 'params': [],
        'definition': 'Progress bar from model 73: Received = Realized Profit MTD against the goal Projection = Projected Monthly '
                      'Profit (goal read from the column); the amount sits on the bar and "Goal <projection>" beneath it. Whole baht.',
        'sql': today_sql('Realized Profit MTD', 'Projected Monthly Profit', 'Received', 'Projection'),
        'settings': today_bar('Received', 'Projection'),
        'reconcile': 'Received equals question 51; Projection equals question 52; Received ÷ Projection equals model 73 Forecast Realization.',
    },
    'today.collection-rate': {
        'name': "Today's dues · paid of due", 'display': 'progress', 'kind': 'native',
        'basis': 'model 73 Portfolio Overview', 'origin': 252, 'params': [],
        'definition': 'Progress bar from model 77, the app\'s Today\'s dues rule (R227 B1): borrowers Not Paid, Partially Paid or Fully Paid; '
                      'Paid = received today, Due = received today + left; the amount sits on the bar and "Goal <due>" beneath it. Placed on Today only; '
                      'Collection shows the same share as question 252.',
        'sql': 'SELECT coalesce(sum("Receipts Today"),0) AS "Paid",coalesce(sum("Receipts Today"+"Amount Remaining"),0) AS "Due" FROM {{#77}} '
               'WHERE "Daily Collection Status" IN (\'Not Paid\',\'Partially Paid\',\'Fully Paid\')',
        'settings': today_bar('Paid', 'Due'),
        'reconcile': 'Paid ÷ Due equals question 252 and the app\'s Today\'s dues.',
    },
    'today.attention': {
        'name': 'Needs attention · strip', 'display': 'table', 'kind': 'native',
        'basis': 'models 162 Collection Status Summary and 77 Collection Worklist; views of questions 254 and 270',
        'origin': 240, 'params': [],
        'definition': 'One row per attention item with people and baht: 🟣 Overdue (count from model 162 as question 240, '
                      'amount as question 254), 🔴 Not paid (model 162 count as 242, amount left), 🟠 Partially paid '
                      '(model 162 as 244, amount left), Modified plans (question 270). Columns Item, People, Amount ฿, '
                      'Opens (kept in the SQL, hidden: the Item link and the title already say rows open pages), Tab and Tint (hidden; Tint drives an even row tint). The installer substitutes __TAB_COLLECTION__ and __TAB_HEALTH__ with the '
                      'proposed tab ids and sets the Item column click behaviour to the link template '
                      f'{SITE}/dashboard/<dashboard>?tab={{{{Tab}}}}. Replaces six chips with one card.',
        'sql': "WITH s AS (SELECT \"Collection Status\" status,\"Borrower Count\" people,\"Amount Remaining\" remaining FROM {{#162}})\n"
               "SELECT v.\"Item\",v.\"People\",v.\"Amount ฿\",v.\"Opens\",v.\"Tab\",v.\"Tint\" FROM (VALUES\n"
               " (1,'🟣 Overdue',coalesce((SELECT sum(people) FROM s WHERE status IN ('Overdue','Long Overdue')),0)::bigint,(SELECT coalesce(sum(\"Overdue Amount\"::numeric),0) FROM public.olap_borrowers_analytics)::numeric,'Collection','__TAB_COLLECTION__','overdue'),\n"
               " (2,'🔴 Not paid',coalesce((SELECT people FROM s WHERE status='Not Paid'),0)::bigint,(SELECT remaining FROM s WHERE status='Not Paid')::numeric,'Collection','__TAB_COLLECTION__','not_paid'),\n"
               " (3,'🟠 Partially paid',coalesce((SELECT people FROM s WHERE status='Partially Paid'),0)::bigint,(SELECT remaining FROM s WHERE status='Partially Paid')::numeric,'Collection','__TAB_COLLECTION__','partial'),\n"
               " (4,'Modified plans',(SELECT count(*) FROM public.reporting_borrower_matrix_v3 WHERE arrangement_gate)::bigint,NULL::numeric,'Health','__TAB_HEALTH__','')\n"
               ") v(ord,\"Item\",\"People\",\"Amount ฿\",\"Opens\",\"Tab\",\"Tint\") ORDER BY v.ord",
        'settings': {'table.pivot': False, 'column_settings': titled('Amount ฿', 'Amount'), 'table.column_widths': [150, 90, 110],
                     'table.columns': [{'name': n, 'enabled': n not in ('Opens', 'Tab', 'Tint')} for n in ['Item', 'People', 'Amount ฿', 'Opens', 'Tab', 'Tint']],
                     'table.column_formatting': [
                         {'id': 0, 'columns': ['Tint'], 'type': 'single', 'operator': '=', 'value': 'overdue', 'color': STATUS['overdue'], 'highlight_row': True},
                         {'id': 1, 'columns': ['Tint'], 'type': 'single', 'operator': '=', 'value': 'not_paid', 'color': STATUS['not_paid'], 'highlight_row': True},
                         {'id': 2, 'columns': ['Tint'], 'type': 'single', 'operator': '=', 'value': 'partial', 'color': STATUS['partial'], 'highlight_row': True}]},
        'reconcile': 'People: rows 1–3 equal questions 240, 242, 244; row 4 equals 270. Amount: row 1 equals 254; rows 2–3 equal '
                     'model 162 Amount Remaining for the status (also the sum of the lane\'s Left column).',
    },
    'today.principal-top4': {
        'name': 'Principal by borrower · top four + others', 'display': 'row', 'kind': 'native',
        'basis': 'model 72 Borrower Performance', 'origin': 60, 'params': [],
        'definition': 'Native on model 72: borrowers with Principal Rank ≤ 4 named, the rest summed as "Others (n)" '
                      '(n counts borrowers with principal above zero). Same total as question 60, four bars instead of ten.',
        'sql': "WITH r AS (SELECT \"Borrower\",\"Outstanding Principal\" amount,\"Principal Rank\" rank FROM {{#72}})\n"
               "SELECT CASE WHEN rank<=4 THEN \"Borrower\" ELSE 'Others ('||(SELECT count(*) FROM r WHERE rank>4 AND amount>0)||')' END AS \"Borrower\","
               "sum(amount) AS \"Amount ฿\",min(rank) AS \"Order\" FROM r GROUP BY 1 ORDER BY 3",
        'settings': {'graph.dimensions': ['Borrower'], 'graph.metrics': ['Amount ฿'], 'graph.show_values': True, 'graph.show_legend': False,
                     'graph.label_value_formatting': 'full', 'graph.x_axis.title_enabled': False, 'graph.y_axis.title_enabled': False,
                     'graph.max_categories_enabled': False, 'graph.colors': [TEAL], 'column_settings': cols(['Amount ฿'])},
        'reconcile': 'Sum of the five bars equals the sum of question 60\'s bars; the four named bars equal question 60\'s first four.',
    },
    'today.interest-top4': {
        'name': 'Interest · past 30 days by borrower · top four + others', 'display': 'row', 'kind': 'native',
        'basis': 'model 72 Borrower Performance', 'origin': 61, 'params': [],
        'definition': 'Native on model 72 with question 61\'s filter (Payments 30D > 0): Profit Rank ≤ 4 named, the rest '
                      'summed as "Others (n)". Same total as question 61.',
        'sql': "WITH r AS (SELECT \"Borrower\",\"Profit 30D\" amount,\"Profit Rank\" rank FROM {{#72}} WHERE \"Payments 30D\">0)\n"
               "SELECT CASE WHEN rank<=4 THEN \"Borrower\" ELSE 'Others ('||(SELECT count(*) FROM r WHERE rank>4)||')' END AS \"Borrower\","
               "sum(amount) AS \"Amount ฿\",min(rank) AS \"Order\" FROM r GROUP BY 1 ORDER BY 3",
        'settings': {'graph.dimensions': ['Borrower'], 'graph.metrics': ['Amount ฿'], 'graph.show_values': True, 'graph.show_legend': False,
                     'graph.label_value_formatting': 'full', 'graph.x_axis.title_enabled': False, 'graph.y_axis.title_enabled': False,
                     'graph.max_categories_enabled': False, 'graph.colors': ['#7472BE'], 'column_settings': cols(['Amount ฿'])},
        'reconcile': 'Sum of the five bars equals the sum of question 61\'s bars; the four named bars equal question 61\'s first four.',
    },
    'today.principal-vs-pool': {
        'name': 'Principal at work and total cash pool · daily close', 'display': 'combo', 'kind': 'native',
        'basis': 'models 74 Daily Performance and 205 Daily Cash Snapshots', 'origin': 62, 'params': ['period'],
        'definition': 'Native per completed day: Outstanding Principal summed by Date from model 74 (as question 62) joined to '
                      'model 205 Total Cash Pool for the same Date (latest Generated At per date; NULL where no snapshot). The '
                      'Period template tag is the dimension tag on field 82 (alias d."Date") used by the other native copies, '
                      'applied through the reporting statement calendar; maps `period` as question 62 maps overview-trend-period. '
                      'Principal is the blue area (same look as the question 62 placement), Total cash pool a dashed grey line; '
                      'no static goal, so the reference follows the pool. Fallback only if combo area+line does not render on '
                      'v0.63: keep question 62 with goal 130,000 "Total cash pool reference".',
        'sql': "WITH selected AS (SELECT d.\"Date\" FROM public.reporting_statement_calendar d WHERE true [[AND {{period}}]]),\n"
               " principal AS (SELECT p.\"Date\",sum(p.\"Outstanding Principal\") amount FROM {{#74}} p JOIN selected s ON s.\"Date\"=p.\"Date\" GROUP BY p.\"Date\"),\n"
               " pool AS (SELECT DISTINCT ON (c.\"Date\") c.\"Date\",c.\"Total Cash Pool\" pool FROM {{#205}} c JOIN selected s ON s.\"Date\"=c.\"Date\" ORDER BY c.\"Date\",c.\"Generated At\" DESC NULLS LAST)\n"
               "SELECT p.\"Date\",p.amount AS \"Principal at work\",l.pool AS \"Total cash pool\" FROM principal p LEFT JOIN pool l USING (\"Date\") ORDER BY p.\"Date\"",
        'settings': {'graph.dimensions': ['Date'], 'graph.metrics': ['Principal at work', 'Total cash pool'], 'graph.show_values': False,
                     'graph.show_legend': True, 'graph.y_axis.auto_split': False, 'graph.y_axis.title_text': 'THB', 'graph.x_axis.title_enabled': False,
                     'graph.missing': 'none',
                     'series_settings': {'Principal at work': {'display': 'area', 'color': BLUE, 'line.marker_enabled': False},
                                         'Total cash pool': {'display': 'line', 'color': '#949AAB', 'line.style': 'dashed', 'line.marker_enabled': False, 'title': 'Total cash pool'}},
                     'column_settings': cols(['Principal at work', 'Total cash pool'])},
        'reconcile': 'Principal series equals question 62 (same dates, same values) for the same Period; pool series equals model 205 '
                     'Total Cash Pool (latest Generated At) for those dates, NULL only where model 205 has no row.',
    },
    # ---- Cash Position -----------------------------------------------------------------------------------
    'cash.pool-selected': {
        'name': 'Total cash pool · selected date', 'display': 'scalar', 'kind': 'native',
        'basis': 'snippet 4 Cash position source routing (models 205, 73)', 'origin': 207, 'params': ['position-date'],
        'definition': 'Native, same routing as question 207: today reads model 73 Total Cash Pool, a past date reads '
                      'model 205 Total Cash Pool for that date; blank when no snapshot exists.',
        'settings': {'scalar.field': 'Total Cash Pool'},
        'reconcile': 'Today equals question 47; a past date equals model 205 (built, verified).',
    },
    'cash.principal-selected': {
        'name': 'Principal outstanding · selected date', 'display': 'scalar', 'kind': 'native',
        'basis': 'snippet 4 Cash position source routing (models 205, 73)', 'origin': 207, 'params': ['position-date'],
        'definition': 'Native, same routing as question 207, selecting Outstanding Principal.',
        'settings': {'scalar.field': 'Outstanding Principal'},
        'reconcile': 'Today equals question 48; a past date equals model 205 (built, verified).',
    },
    # 9 Nov 2026 (owner): question 210 is reused on dashboard 3, so the signed colours live in a copy.
    'cash.holders-signed': {
        'name': 'Net cash by holder · positive and negative', 'display': 'bar', 'kind': 'native',
        'basis': 'snippet 4 Cash position source routing (same query as question 210)', 'origin': 210, 'params': ['position-date'],
        'definition': 'Question 210\'s query wrapped: Net Cash Balance split into Positive (zero or more) and Negative (below zero) '
                      'columns, stacked so each holder shows one bar, blue above zero and red below; no legend, values shown. '
                      'Template tags copied; maps `position-date` as 210 maps review-position.',
        'sql_wrap': 'SELECT t."Cash Holder",CASE WHEN t."Net Cash Balance">=0 THEN t."Net Cash Balance" END AS "Positive",'
                    'CASE WHEN t."Net Cash Balance"<0 THEN t."Net Cash Balance" END AS "Negative" FROM (<210>) t ORDER BY t."Cash Holder"',
        'settings': {'graph.dimensions': ['Cash Holder'], 'graph.metrics': ['Positive', 'Negative'], 'stackable.stack_type': 'stacked',
                     'graph.show_values': True, 'graph.show_legend': False, 'graph.label_value_formatting': 'full',
                     'graph.x_axis.title_enabled': False, 'graph.y_axis.title_enabled': False, 'graph.colors': ['#267DCC', '#D1495B'],
                     'series_settings': {'Positive': {'color': '#267DCC'}, 'Negative': {'color': '#D1495B'}},
                     'column_settings': cols(['Positive', 'Negative'])},
        'reconcile': 'Per holder, Positive or Negative equals question 210\'s Net Cash Balance for the same Date (the other blank).',
    },
    # ---- Income ------------------------------------------------------------------------------------------
    # 9 Nov 2026 (owner, second round): one sign convention on the Income tab: costs are negative, so the band reads
    # "Income + Expenses + Write-offs = Net profit" and adds up as shown.
    'income.expenses': {
        'name': 'Expenses · statement period (negative)', 'display': 'scalar', 'kind': 'native',
        'basis': 'snippet 2 Income statement period', 'origin': 169, 'params': ['statement-period'],
        'definition': 'Question 169\'s query as a negative amount (-abs("Operating Expenses")), so the band reads '
                      '"Income + Expenses + Write-offs = Net profit" with costs negative. Copies 169\'s template tags '
                      '(statement_period, #186, snippet 2) and mapping.',
        'sql': 'WITH statement AS ({{snippet: Income statement period}}) SELECT -abs("Operating Expenses") AS "Expenses" FROM statement',
        'settings': {'scalar.field': 'Expenses', 'column_settings': cols(['Expenses'])},
        'reconcile': 'Equals −|question 169| for the same Statement period; 168 + this + income.writeoffs equals 170.',
    },
    # R116 (V128): snippet 2 carries "Principal Write-offs"; shown negative like Expenses (9 Nov 2026).
    'income.writeoffs': {
        'name': 'Principal write-offs · statement period (negative)', 'display': 'scalar', 'kind': 'native',
        'basis': 'snippet 2 Income statement period', 'origin': 169, 'params': ['statement-period'],
        'definition': 'Question 169\'s template tags (statement_period, #186, snippet 2) and mapping, selecting the snippet\'s '
                      '"Principal Write-offs" (the df10: principal write-offs of the period, R116 V128) as a negative amount '
                      '(less recoveries), so the band reads "Income + Expenses + Write-offs = Net profit".',
        'sql': 'WITH statement AS ({{snippet: Income statement period}}) SELECT "Principal Write-offs" AS "Write-offs" FROM statement',
        'settings': {'scalar.field': 'Write-offs', 'column_settings': cols(['Write-offs'])},
        'reconcile': 'Equals −|the dashboard 3 write-off question of Refine-WriteOffSegregation.mjs| for the same Statement period.',
    },
    # R118 (V132): late charges are income (inside 168's Income and 170's Net profit); this memo card gives their part.
    'income.latecharges': {
        'name': 'Late charges received · statement period', 'display': 'scalar', 'kind': 'native',
        'basis': 'snippet 2 Income statement period', 'origin': 168, 'params': ['statement-period'],
        'definition': 'Question 168\'s template tags (statement_period, #186, snippet 2) and mapping, selecting the snippet\'s '
                      '"Late Charges Received" (R118 V132): the late part of the period\'s income, a memo that is not added again.',
        'sql': 'WITH statement AS ({{snippet: Income statement period}}) SELECT "Late Charges Received" AS "Late charges" FROM statement',
        'settings': {'scalar.field': 'Late charges', 'column_settings': cols(['Late charges'])},
        'reconcile': 'Equals the dashboard 3 late-charge question of Refine-LateCharges.mjs for the same Statement period.',
    },
    # 9 Nov 2026 (owner): question 212 is reused on dashboard 3, so newest-first lives in a copy.
    'income.expense-detail-desc': {
        'name': 'Expense detail · newest first', 'display': 'table', 'kind': 'native',
        'basis': 'snippet 2 Income statement period (same query as question 212)', 'origin': 212, 'params': ['statement-period'],
        'definition': 'Question 212\'s query wrapped: Expenses as −|amount| (costs negative on the Income tab, 9 Nov 2026), ordered by '
                      'Expense Date DESC, Expense ID DESC. Template tags, column formats and the column set (Expense ID hidden) copied; '
                      'maps `statement-period` as 212 maps review-income.',
        'sql_wrap': 'SELECT t."Expense Date",t."Expense Category",t."Payee",t."Paid By",-abs(t."Expenses") AS "Expenses",t."Notes",t."Expense ID" '
                    'FROM (<212>) t ORDER BY t."Expense Date" DESC,t."Expense ID" DESC',
        'settings': {'table.pivot': False, 'copy_from_origin': ['table.columns']},
        'reconcile': 'Same rows as question 212 for the same Statement period (Expenses negated), in exactly the reverse order.',
    },
    # 9 Nov 2026 (owner): costs negative on the Income tab; question 178 was a dashboard 3 question, so the signed chart is a copy.
    'income.expense-categories-signed': {
        'name': 'Expenses by category · statement period (negative)', 'display': 'row', 'kind': 'native',
        'basis': 'snippet 2 Income statement period (same query as question 178)', 'origin': 178, 'params': ['statement-period'],
        'definition': 'Question 178\'s query wrapped: Expense Category and −|Expenses|, largest cost first; red bars to the left of zero. '
                      'Template tags copied; maps `statement-period` as 178 maps review-income.',
        'sql_wrap': 'SELECT t."Expense Category",-abs(t."Expenses") AS "Expenses" FROM (<178>) t ORDER BY 2,1',
        'settings': {'graph.dimensions': ['Expense Category'], 'graph.metrics': ['Expenses'], 'graph.show_values': True,
                     'graph.label_value_formatting': 'full', 'graph.show_legend': False, 'graph.colors': [RED],
                     'series_settings': {'Expenses': {'color': RED}}, 'column_settings': cols(['Expenses'])},
        'reconcile': 'Same categories as question 178 for the same Statement period, each amount −|178\'s|.',
    },
    'income.vs-previous': {
        'name': 'This period and the previous period', 'display': 'table', 'kind': 'native',
        'basis': 'snippet 2 Income statement period (model 186 Income Events)', 'origin': 168, 'params': ['statement-period'],
        'sql': INCOME_VS_PREVIOUS_SQL,
        'tags': {'statement_period': {'parameter': 'statement-period', 'kind': 'date', 'display': 'Statement period'}},
        'dry_run_cases': vs_cases('statement-period'),
        'definition': 'Native: for the selected statement period (end clamped to today) and the same days last month (each end '
                      '− 1 month, clamped to the month end; a whole calendar month against the whole previous month; 16 Dec 2026, '
                      'the rule of the Compare tab), one row per measure (Income, Expenses, Write-offs, Net profit, Net profit per day; R116) with This period, Previous period, Change '
                      'and Change %. Costs are negative (9 Nov 2026): Expenses is −|sum|, Write-offs is −(losses less recoveries), Net profit = Income + Expenses + '
                      'Write-offs; Change = this − previous, Change % = Change ÷ |previous| (blank when previous is 0). A side that starts '
                      'before the reporting calendar (2026-08-01) or in the future is blank. Whole baht, one-decimal percent. Cells of the four amount columns: negative red, positive green.',
        'settings': {'table.column_formatting': [
                         {'id': 0, 'columns': AMOUNT_COLUMNS, 'type': 'single', 'operator': '<', 'value': 0, 'color': '#F6CDD4', 'highlight_row': False},
                         {'id': 1, 'columns': AMOUNT_COLUMNS, 'type': 'single', 'operator': '>', 'value': 0, 'color': '#BFE8D2', 'highlight_row': False}]},
        'reconcile': 'This period equals 168, −|169|, −|write-offs|, 170, 171; Income + Expenses + Write-offs = Net profit in both periods; '
                     'previous equals them for the same days last month; Expenses, Write-offs and Net profit equal compare.table (signed) for the same range.',
    },
    'income.monthly': {
        'name': 'Monthly income, expenses, write-offs and net profit', 'display': 'combo', 'kind': 'mbql',
        'basis': 'model 186 Income Events', 'origin': 213, 'params': [],
        'definition': 'MBQL on model 186 by Date month (R116), the previous five complete months plus the current month (partial): '
                      'sum Income, −sum Expenses, −sum Principal Write-offs (costs negative, 9 Nov 2026) as side-by-side bars, each '
                      'labelled (costs below zero), and Net profit = sum (Income − Expenses − Principal Write-offs) as an unlabelled line '
                      'with markers (UX-IN-04: stacked cost segments were too thin to label and reversed the legend). One shared y-axis.',
        'settings': {'graph.dimensions': ['Date'], 'graph.metrics': ['Income', 'Expenses', 'Write-offs', 'Net profit'], 'graph.show_values': True,
                     'graph.y_axis.auto_split': False, 'stackable.stack_type': None, 'graph.label_value_formatting': 'compact',
                     'graph.colors': [GREEN, RED, '#9B2C2C', '#84BB4C'],
                     'series_settings': {'Income': {'display': 'bar', 'color': GREEN}, 'Expenses': {'display': 'bar', 'color': RED},
                                         'Write-offs': {'display': 'bar', 'color': '#9B2C2C'},
                                         'Net profit': {'display': 'line', 'color': '#84BB4C', 'line.marker_enabled': True, 'show_series_values': False}}},
        'reconcile': 'Each month equals the model 186 month sums with Expenses and Write-offs negated (built, verified).',
    },
    # 9 Nov 2026 (owner): question 213 is a dashboard 3 question shown in the visualizer format; the signed daily chart is a copy.
    'income.daily-signed': {
        'name': 'Daily income and expenses · snapshots (costs negative)', 'display': 'bar', 'kind': 'native',
        'basis': 'model 205 Daily Cash Snapshots (same query as question 213)', 'origin': 213, 'params': ['statement-period'],
        'definition': 'Question 213\'s query wrapped: Date, Income and −|Expenses| per completed day, stacked so income rises in green '
                      'and expenses fall in red. Template tags copied; maps `statement-period` as 213 maps review-income.',
        'sql_wrap': 'SELECT t."Date",t."Income",-abs(t."Expenses") AS "Expenses" FROM (<213>) t ORDER BY t."Date"',
        'settings': {'graph.dimensions': ['Date'], 'graph.metrics': ['Income', 'Expenses'], 'stackable.stack_type': 'stacked',
                     'graph.show_values': True, 'graph.label_value_frequency': 'fit', 'graph.show_legend': True, 'graph.missing': 'none',
                     'graph.y_axis.auto_split': False, 'graph.x_axis.title_enabled': False, 'graph.y_axis.title_enabled': False,
                     'graph.colors': [GREEN, RED], 'series_settings': {'Income': {'color': GREEN}, 'Expenses': {'color': RED}}, **UNREVERSED,
                     'column_settings': cols(['Income', 'Expenses'])},
        'reconcile': 'Same dates as question 213 for the same Statement period; Income equal, Expenses equal to −|213 Expenses|.',
    },
    # ---- Cashflow ----------------------------------------------------------------------------------------
    # 9 Nov 2026 (owner): a waterfall of Net Movement replaces the two-colour row chart (key kept: question 386 updated in place).
    'cashflow.by-type-row': {
        'name': 'Cash movement by transaction type · waterfall', 'display': 'waterfall', 'kind': 'native',
        'basis': 'snippet 3 Cashflow statement period (same query as question 203)', 'origin': 203, 'params': ['statement-period', 'account'],
        'definition': 'Question 203\'s query wrapped: Transaction Type and Net Movement, TOTAL row and zero-net rows removed, increases '
                      'first then decreases, each by size (ORDER BY Net Movement < 0, abs(Net Movement) DESC). Waterfall: increases green, '
                      'decreases red, the total bar (the period\'s net movement) blue.',
        'sql_wrap': 'SELECT t."Transaction Type",t."Net Movement" FROM (<203>) t WHERE t."Transaction Type"<>\'TOTAL\' AND coalesce(t."Net Movement",0)<>0 '
                    'ORDER BY (t."Net Movement"<0),abs(t."Net Movement") DESC,t."Transaction Type"',
        'settings': {'graph.dimensions': ['Transaction Type'], 'graph.metrics': ['Net Movement'], 'graph.show_values': True,
                     'graph.label_value_formatting': 'compact', 'graph.x_axis.title_enabled': False, 'graph.y_axis.title_enabled': False,
                     'waterfall.increase_color': '#13855B', 'waterfall.decrease_color': '#D1495B', 'waterfall.total_color': '#267DCC',
                     'waterfall.show_total': True, 'column_settings': cols(['Net Movement'])},
        'reconcile': 'Rows equal question 203\'s Net Movement without TOTAL and zero rows, for three period/account cases; the sum equals 203\'s TOTAL.',
    },
    # 9 Nov 2026 (owner): question 196 is reused on dashboard 3, so newest-first lives in a copy.
    'cashflow.transactions-desc': {
        'name': 'Transactions · newest first', 'display': 'table', 'kind': 'native',
        'basis': 'snippet 3 Cashflow statement period (same query as question 196)', 'origin': 196, 'params': ['statement-period', 'account'],
        'definition': 'Question 196\'s query with every ORDER BY key descending (Date, Posted At, Ledger ID, Entry ID), so the newest '
                      'transaction is first; Balance After is unchanged per row. Template tags, column formats and Money In / Money Out '
                      'tints copied; maps `statement-period` and `account` as 196 maps review-flow and review-account.',
        'order_desc': True,
        'settings': {'table.pivot': False, 'copy_from_origin': ['table.column_formatting']},
        'reconcile': 'Same rows as question 196 for the same filters, in exactly the reverse order.',
    },
    # ---- Performance -------------------------------------------------------------------------------------
    'perf.vs-previous': {
        'name': 'This period and the previous period', 'display': 'table', 'kind': 'native',
        'basis': 'models 71 Repayment Ledger and 70 Loan Book (pattern of questions 217–219)', 'origin': 217, 'params': ['period'],
        'sql': PERF_VS_PREVIOUS_SQL,
        'tags': {'performance_period': {'parameter': 'period', 'kind': 'date', 'display': 'Performance period'}},
        'dry_run_cases': vs_cases('period'),
        'definition': 'Native: for the selected Period (end clamped to today) and the same days last month (each end − 1 month, '
                      'clamped to the month end; a whole calendar month against the whole previous month; 16 Dec 2026, the rule of the '
                      'Compare tab), one row per measure: Gross profit, Principal issued, Loans issued, Principal returned and Net '
                      'principal deployed (issued − returned), with This period, Previous period, Change and Change % (Change ÷ |previous|, '
                      'blank when previous is 0). A side before 2026-08-01 or in the future is blank.',
        'settings': {'table.column_formatting': 'Change and Change % columns: positive green, negative red'},
        'reconcile': 'Rows 1–3 equal 217–219 (built, verified); row 5 equals question 234 for the same Period; both columns equal compare.table This and Compare for the same Period.',
    },
    # ---- Borrowers ---------------------------------------------------------------------------------------
    'borrowers.principal-top5': {
        'name': 'Principal outstanding by borrower · top five + others', 'display': 'row', 'kind': 'native',
        'basis': 'view reporting_borrower_directory_v1 (same query as question 285)', 'origin': 285, 'params': ['population'],
        'definition': 'Question 285\'s query with rank<=10 changed to rank<=5 (both occurrences) and the label '
                      '\'Others\' replaced by \'Others (\'||(SELECT count(*) FROM ranked WHERE rank>5 AND coalesce(outstanding_principal,0)<>0)||\')\' '
                      '(n counts only borrowers with a non-zero amount). Template tag '
                      'population copied verbatim; maps `population` as 285 maps bp-population.',
        'settings': {'graph.dimensions': ['Borrower'], 'graph.metrics': ['Amount ฿'], 'graph.show_values': True, 'graph.show_legend': False,
                     'graph.label_value_formatting': 'full', 'graph.max_categories_enabled': False, 'graph.colors': [TEAL],
                     'graph.x_axis.title_enabled': False, 'graph.y_axis.title_enabled': False, 'copy_from_origin': ['click_behavior']},
        'reconcile': 'Sum of bars equals the sum of question 285\'s bars; the five named bars equal 285\'s first five, for two Population values.',
    },
    'borrowers.interest-top5': {
        'name': 'Interest received · period by borrower · top five + others', 'display': 'row', 'kind': 'native',
        'basis': 'function reporting_borrower_period_v1 (same query as question 286)', 'origin': 286, 'params': ['period', 'population'],
        'definition': 'Question 286\'s query with the same two edits as borrowers.principal-top5, the count being '
                      '(SELECT count(*) FROM ranked WHERE rank>5 AND coalesce(interest_received,0)<>0). Template tags period and '
                      'population copied verbatim; maps `period` and `population` as 286 maps bp-period and bp-population.',
        'settings': {'graph.dimensions': ['Borrower'], 'graph.metrics': ['Amount ฿'], 'graph.show_values': True, 'graph.show_legend': False,
                     'graph.label_value_formatting': 'full', 'graph.max_categories_enabled': False, 'graph.colors': ['#7472BE'],
                     'graph.x_axis.title_enabled': False, 'graph.y_axis.title_enabled': False, 'copy_from_origin': ['click_behavior']},
        'reconcile': 'Sum of bars equals the sum of question 286\'s bars; named bars equal 286\'s first five, for two Periods.',
    },
    # ---- Collection --------------------------------------------------------------------------------------
    'collection.people': {
        'name': 'People paid today · x of n', 'display': 'scalar', 'kind': 'native',
        'basis': 'model 162 Collection Status Summary', 'origin': 239, 'params': [],
        'definition': 'Text scalar "<fully paid> of <people with a status today> paid" from model 162 Borrower Count. '
                      'Replaces the percent card 239 with the prototype\'s wording.',
        'sql': "SELECT coalesce(sum(\"Borrower Count\") FILTER (WHERE \"Collection Status\"='Fully Paid'),0)||' of '||coalesce(sum(\"Borrower Count\"),0)||' paid' AS \"People paid\" FROM {{#162}}",
        'settings': {'scalar.field': 'People paid'},
        'reconcile': 'First number equals question 246; first ÷ second equals question 239.',
    },
    'collection.board': {
        'name': 'Collection board · lanes summary', 'display': 'table', 'kind': 'native',
        'basis': 'model 162 Collection Status Summary', 'origin': 242, 'params': [],
        'definition': 'One row per lane in board order (🔴 Not paid, 🟠 Partially paid, 🟣 Overdue, ⚫ Long overdue (R102 V114; since R137 V140: '
                      'an unpaid past-due charge and 8 or more days since the borrower\'s last cash payment, never paid counting from the first '
                      'charge), 🟢 Fully paid; all five always present, zero when empty) plus one row per unexpected status (⚪), with People, Left ฿ and '
                      'Received ฿ from model 162, plus a hidden Tint column that drives an even row tint. Replaces the four count chips and the Unclassified card.',
        'sql': "WITH lanes(ord,status,label,tint) AS (VALUES (1,'Not Paid','🔴 Not paid','not_paid'),(2,'Partially Paid','🟠 Partially paid','partial'),(3,'Overdue','🟣 Overdue','overdue'),(4,'Long Overdue','⚫ Long overdue','long'),(5,'Fully Paid','🟢 Fully paid','paid')),\n"
               " rows AS (SELECT l.ord,l.label,l.tint,coalesce(s.\"Borrower Count\",0) people,coalesce(s.\"Amount Remaining\",0) remaining,coalesce(s.\"Receipts Today\",0) received FROM lanes l LEFT JOIN {{#162}} s ON s.\"Collection Status\"=l.status\n"
               " UNION ALL SELECT 9,'⚪ '||coalesce(s.\"Collection Status\",'Unclassified'),'',s.\"Borrower Count\",s.\"Amount Remaining\",s.\"Receipts Today\" FROM {{#162}} s WHERE s.\"Collection Status\" IS NULL OR s.\"Collection Status\" NOT IN ('Not Paid','Partially Paid','Overdue','Long Overdue','Fully Paid'))\n"
               "SELECT label AS \"Lane\",people AS \"People\",remaining AS \"Left ฿\",received AS \"Received ฿\",tint AS \"Tint\" FROM rows ORDER BY ord,label",
        'settings': {'table.pivot': False, 'column_settings': {**titled('Left ฿', 'Left'), **titled('Received ฿', 'Received')}, 'table.column_widths': [110, 75, 69, 86],
                     'table.columns': [{'name': n, 'enabled': n != 'Tint'} for n in ['Lane', 'People', 'Left ฿', 'Received ฿', 'Tint']],
                     'table.column_formatting': [
                         {'id': 0, 'columns': ['Tint'], 'type': 'single', 'operator': '=', 'value': 'not_paid', 'color': STATUS['not_paid'], 'highlight_row': True},
                         {'id': 1, 'columns': ['Tint'], 'type': 'single', 'operator': '=', 'value': 'partial', 'color': STATUS['partial'], 'highlight_row': True},
                         {'id': 2, 'columns': ['Tint'], 'type': 'single', 'operator': '=', 'value': 'overdue', 'color': STATUS['overdue'], 'highlight_row': True},
                         {'id': 4, 'columns': ['Tint'], 'type': 'single', 'operator': '=', 'value': 'long', 'color': STATUS['long'], 'highlight_row': True},
                         {'id': 3, 'columns': ['Tint'], 'type': 'single', 'operator': '=', 'value': 'paid', 'color': STATUS['paid'], 'highlight_row': True}]},
        'reconcile': 'People per lane equal questions 242, 244, 240, 246; the ⚪ rows\' People sum equals question 251; Left ฿ per lane equals the sum of that lane table\'s Left column.',
    },
    'collection.lane-not-paid': lane('Not Paid', '🔴 Not paid', 'Amount Due', 'Due', 'Amount Remaining', 'Left', 'Amount Remaining', 243, STATUS['not_paid'], [80, 76, 76]),
    'collection.lane-partial': lane('Partially Paid', '🟠 Partially paid', 'Receipts Today', 'Paid', 'Amount Remaining', 'Left', 'Amount Remaining', 245, STATUS['partial'], [80, 76, 76]),
    'collection.lane-overdue': lane('Overdue', '🟣 Overdue', 'Overdue Amount', 'Overdue', 'Amount Remaining', 'Left', 'Overdue Amount', 241, STATUS['overdue'], [72, 90, 70]),
    # R102 (V114) long-overdue lane, ported from the hand-edited layout.json; its tint rule (copied from question 241 as
    # status = 'Overdue', which never matched) is the board's grey on status = 'Long Overdue' since 30 Oct.
    'collection.lane-long-overdue': {**lane('Long Overdue', '⚫ Long overdue', 'Overdue Amount', 'Overdue', 'Amount Remaining', 'Left', 'Overdue Amount', 241, STATUS['long'], [72, 90, 70]),
        'definition': "MBQL on model 77 filtered Daily Collection Status = 'Long Overdue' (R137 V140: an unpaid past-due charge and 8 or more "
                      "days since the borrower's last cash payment; a borrower who never paid counts from the first charge); fields ['Borrower', "
                      "'Overdue Amount', 'Amount Remaining', 'Borrower ID', 'Daily Collection Status']; ORDER BY Overdue Amount desc, Borrower asc "
                      "(by amount overdue, not by days since the last payment as the PWA board orders it). Same rows as the R102 long-overdue "
                      "list question (AddLongOverdueLane.mjs), resorted; settings copied from question 241. Column titles Name / Overdue / Left; "
                      "widths [72, 90, 70] px for the three visible columns.",
        'reconcile': 'Same Borrower set and the same values per borrower as the R102 long-overdue list question (order differs).'},
    'collection.lane-paid': lane('Fully Paid', '🟢 Fully paid', 'Receipts Today', 'Paid', 'Amount Due', 'Due', 'Receipts Today', 247, STATUS['paid'], [80, 76, 76]),
    # ---- Partners ----------------------------------------------------------------------------------------
    'partners.statement': {
        'name': 'Partner positions · statement', 'display': 'table', 'kind': 'native',
        'basis': 'model 318 Partners · position source (same query as question 330)', 'origin': 330, 'params': ['partner'],
        'definition': 'Question 330\'s query as a CTE, unpivoted to (Measure, Partner, Amount ฿) for the five statement measures '
                      'Net capital, Net earned to date, Completed payouts, Pending settlements, Net available; shown pivoted '
                      '(measures as rows, partners as columns) with table.pivot. Template tags partner and #318 copied; maps '
                      '`partner` as 330 maps pt-partner. If table.pivot does not render for a native result on this version, '
                      'the fallback is question 330 reused with columns limited to Partner and the five measures.',
        'sql_wrap': 'WITH p AS (<330>) SELECT m."Measure",p."Partner",m.amount AS "Amount ฿" FROM p CROSS JOIN LATERAL (VALUES '
                    '(1,\'Net capital ฿\',p."Net capital ฿"),(2,\'Net earned to date ฿\',p."Net earned ฿"),(3,\'Completed payouts ฿\',p."Paid ฿"),'
                    '(4,\'Pending settlements ฿\',p."Pending ฿"),(5,\'Net available ฿\',p."Net available ฿")) m(ord,"Measure",amount) ORDER BY m.ord,p."Partner"',
        'settings': {'table.pivot': True, 'table.pivot_column': 'Partner', 'table.cell_column': 'Amount ฿', 'column_settings': cols(['Amount ฿'])},
        'reconcile': 'Every (Measure, Partner) cell equals the matching column of question 330 for the same Partner filter.',
    },
    'partners.capital-share-row': {
        'name': 'Capital share · full pool', 'display': 'row', 'kind': 'native',
        'basis': 'model 318 Partners · position source (same query as question 331)', 'origin': 331, 'params': ['partner'],
        'definition': 'Question 331\'s query with Capital share % (each row\'s share of the rows) as the plotted value.',
        'settings': {'graph.show_values': True, 'graph.max_categories_enabled': False},
        'reconcile': 'Rows equal question 331 (built, verified).',
    },
    # ---- Compare (16 Dec 2026) ---------------------------------------------------------------------------
    **COMPARE_QUESTIONS,
}


# Placement-level column sets for wide reused tables (names are the saved question's result_metadata names).
COLUMNS_289 = {'order': ['Borrower', 'BCG Matrix category', 'Current health', 'Active loans', 'Principal ฿',
                         'Interest ฿', 'Lifetime interest return', 'Last payment'],
               'hide': ['Borrower ID', 'Period start', 'Period end', 'Principal share']}
COLUMNS_275 = {'order': ['Category', 'Borrower', 'Payment score /100', 'Contribution ×', 'Schedule'], 'hide': ['Borrower ID']}
COLUMNS_248 = {'order': ['Borrower', 'Daily Collection Status', 'Amount Remaining', 'Amount Due', 'Amount Collected', 'Receipts Today', 'Overdue Amount'],
               'hide': ['Borrower ID']}


# ---------------------------------------------------------------------------------------------------------
# Tabs. Each entry: key, name, purpose, filters, rows. A row is a list of cards placed left to right;
# a card is (ref, width, height[, options]); ref may be a list of (ref, height[, options]) stacked in one column.
# ---------------------------------------------------------------------------------------------------------
TEXT_LIMIT = 75  # characters: Metabase shows about two lines of a text card at 390 px whatever its height


def T(text, w=GRID, h=2):
    """Text card, two units high and top-aligned so it renders fully at 390 px (Metabase gives phone text cards a
    fixed height and clips middle-aligned overflow); every text stays under TEXT_LIMIT characters."""
    assert len(text) <= TEXT_LIMIT, (len(text), text)
    return ('text:' + text, w, h, {'vs': {'text.align_vertical': 'top'}})


def H(text, w=GRID, h=1):
    return ('heading:' + text, w, h)


def stack(w, *cards):
    return (list(cards), w, sum(c[1] for c in cards))


TABS = [
    {
        'key': 'today', 'name': 'Today', 'filters': ['period'],
        'purpose': 'The first page every day: cash available, principal at work, interest this month against the '
                   'projection, collection progress, what needs attention, and the two trends that explain the month.',
        'replaces': '1 · Overview (tab 4)',
        'rows': [
            [T('**Today** · live on refresh · trends from completed-day snapshots.', 18),
             (257, 6, 2, {'title': 'As of · Bangkok'})],
            [(49, 6, 3, {'title': 'Available cash pool'}),
             ('today.principal-smart', 6, 3, {'title': 'Principal at work'}),
             (51, 6, 3, {'title': 'Interest this month'}),
             (237, 6, 3, {'title': 'Collected today'})],
            [(50, 6, 3, {'title': 'Expected interest · per day'}), (56, 6, 3, {'title': 'Profit growth · 7 days'}),
             ('today.realization', 6, 3, {'title': 'Gross profit · of projection ฿', 'description': 'Gross profit this month (green) and the rest of the projected month (grey), whole baht.'}),
             ('today.collection-rate', 6, 3, {'title': "Today's dues · paid ฿", 'description': 'Borrowers not overdue: received today (green) and still due (grey), whole baht.'})],
            [('today.attention', 24, 6, {'title': 'Needs attention · rows open pages', 'description': 'Click a row to open Collection or Borrower Health.'})],
            [('today.principal-vs-pool', 12, 7, {'title': 'Principal at work · daily close',
                                                 'note': 'dynamic reference: total cash pool as a dashed line instead of the static 120,000 goal; value labels off'}),
             (222, 12, 7, {'title': 'Daily gross interest · 7-day average', 'vs': {'graph.show_goal': True, 'graph.goal_value': 10000, 'graph.goal_label': 'Daily interest goal 10,000', 'graph.show_values': False},
                           'note': 'goal line = daily interest goal 10,000; value labels off so they do not collide with the goal label'})],
            [('today.principal-top4', 12, 7, {'title': 'Principal by borrower · top 4 + others'}),
             ('today.interest-top4', 12, 7, {'title': 'Gross profit 30d by borrower · top 4 + rest'})],
            [T('Gross profit = interest + late charges, before expenses and write-offs.', 24)],
        ],
        'dropped': [47, 52, 54, 55, 57, 58, 59, 62, 63, 64, 68, 60, 61, 240, 254, 242, 244, 270, 251],
        'phone': 'Thirteen cards instead of eighteen: header, As of, four numbers, expected interest and 7-day growth, two progress bars, the attention strip (one card), '
                 'then the four charts, in this order. Metabase stacks one card per row below about 760 px, in grid order, '
                 'with fixed heights by display type; the prototype\'s phone order (Collected today first) and its '
                 'side-by-side pairs cannot be expressed, so the desktop order is the phone order.',
    },
    {
        'key': 'cash-position', 'name': 'Cash Position', 'filters': ['position-date', 'period'],
        'purpose': 'Where the money is on a chosen date: pool, principal, lending capital and net cash, by holder and '
                   'account, with the completed-day trend.',
        'replaces': '2 · Cash Position (tab 14)',
        'rows': [
            [T('**Cash position** · Date = today is live, a past date is the snapshot.', 24)],
            [('cash.pool-selected', 6, 3, {'title': 'Total cash pool'}),
             ('cash.principal-selected', 6, 3, {'title': 'Principal outstanding'}),
             (207, 6, 3, {'title': 'Available cash pool'}),
             (208, 6, 3, {'title': 'Net cash balance'})],
            [(68, 8, 6, {'title': 'Capital deployed · live'}),
             ('cash.holders-signed', 16, 6, {'title': 'Net cash by holder · selected date', 'vs': UNREVERSED,
                                             'note': 'UX-CP-01: v0.63 has no legend toggle, so the legend stays; it reads Positive, Negative'})],
            [(211, 24, 6, {'title': 'Account balances · selected date', 'description': 'Signed balances; negative balances count.'})],
            [(202, 24, 7, {'title': 'Daily closing positions · completed days', 'params': ['period']})],
            [T('Unknown openings stay blank · source and freshness: Data health tab.', 24)],
        ],
        'dropped': [47, 48, 209, 210],
        'phone': 'Four numbers, gauge, holder chart, account table, trend, in that order; nothing to merge.',
    },
    {
        'key': 'income', 'name': 'Income', 'filters': ['statement-period'],
        'purpose': 'Income − expenses = net profit for the statement period, compared with the previous period and '
                   'the previous months, with expense categories and detail.',
        'replaces': '3 · Income Statement (tab 16)',
        'rows': [
            [T('Net profit = Income + Expenses + Write-offs less recoveries.', 24)],
            [(168, 6, 3, {'title': 'Income'}), ('income.expenses', 6, 3, {'title': '+ Expenses', 'vs': COST_RED}),
             ('income.writeoffs', 6, 3, {'title': '+ Write-offs less recoveries', 'vs': COST_RED}), (170, 6, 3, {'title': '= Net profit'})],
            [('income.vs-previous', 16, 6, {'title': 'This period and the previous period', 'note': 'height fits the five measure rows'}),
             stack(8, (171, 3, {'title': 'Net profit per day · calendar days'}),
                   ('income.latecharges', 3, {'title': 'Late charges · inside income'}))],
            [('income.monthly', 16, 8, {'title': 'Monthly income, expenses, write-offs and net profit'}),
             ('income.expense-categories-signed', 8, 8, {'title': 'Expenses by category · this period'})],
            [('income.daily-signed', 24, 7, {'title': 'Daily income and expenses · snapshots'})],
            [('income.expense-detail-desc', 24, 7, {'title': 'Expense detail · this period', 'description': 'Newest first.'})],
            [T('Per-day average uses calendar days · freshness: Data health tab.', 24)],
        ],
        'dropped': [184, 204, 214, 169, 212, 213, 178],
        'phone': 'Equation band stacks vertically with the − and = in the titles; comparison table, per-day number, charts, tables.',
    },
    {
        'key': 'cashflow', 'name': 'Cashflow', 'filters': ['statement-period', 'account'],
        'purpose': 'Opening + money in − money out = closing for the period and account, movement by type, the '
                   'daily movement and the transaction list.',
        'replaces': '4 · Cashflow Statement (tab 15)',
        'rows': [
            [T('**Cashflow statement** · live · All accounts nets transfers to zero.', 24)],
            [(195, 6, 3, {'title': 'Opening cash'}), (192, 6, 3, {'title': '+ Money in'}),
             (193, 6, 3, {'title': '− Money out'}), (197, 6, 3, {'title': '= Closing cash'})],
            [(194, 6, 3, {'title': 'Net cash movement'}),
             ('cashflow.by-type-row', 18, 7, {'title': 'Cash movement by transaction type'})],
            [(203, 24, 10, {'title': 'Movement by transaction type · table', 'note': 'height fits all nine type rows'})],
            [(215, 24, 7, {'title': 'Daily cash movement · completed days', 'vs': {'graph.show_values': False}, 'note': 'value labels off: they overlapped'})],
            [('cashflow.transactions-desc', 24, 10, {'title': 'Transactions · newest first'})],
            [T('Repayments keep their recorded type · freshness: Data health tab.', 24)],
        ],
        'dropped': [198, 216, 196],
        'phone': 'Equation band stacks; chart, type table, daily chart, transactions; tables scroll sideways (no phone column set exists in Metabase).',
    },
    {
        'key': 'performance', 'name': 'Performance', 'filters': ['period'],
        'purpose': 'Lending results for the period: interest, principal issued and returned, loans issued, cohort '
                   'return, with the daily and weekly trends.',
        'replaces': '5 · Performance (tab 18)',
        'rows': [
            [T('**Performance** · totals live · trends from snapshots · Period sets dates.', 24)],
            [(217, 6, 3, {'title': 'Gross profit'}), (218, 6, 3, {'title': 'Principal issued'}),
             (219, 6, 3, {'title': 'Loans issued'}), (235, 6, 3, {'title': 'Loan-cohort return'})],
            [('perf.vs-previous', 24, 7, {'title': 'This period and the previous period', 'note': 'five measure rows incl. Net principal deployed (formerly card 234)'})],
            [(223, 12, 7, {'title': 'Principal issued and returned · daily'}),
             (222, 12, 7, {'title': 'Daily gross interest · 7-day average', 'vs': {'graph.show_goal': True, 'graph.goal_value': 10000, 'graph.goal_label': 'Daily interest goal 10,000', 'graph.show_values': False}})],
            [H('Lending volume')],
            [(220, 8, 6, {'title': 'Gross profit by loan type'}), (224, 8, 6, {'title': 'Loans issued per day'}),
             (225, 8, 6, {'title': 'Average loan size · per week'})],
            [H('Returns')],
            [(232, 12, 6, {'title': 'Daily capital yield'}), (233, 12, 6, {'title': 'Weekly loan-cohort return'})],
            [(230, 12, 6, {'title': 'Cumulative gross interest · 7-day avg'}),
             (226, 12, 6, {'title': 'Active loans and borrowers · end of day'})],
            [(227, 24, 8, {'title': 'Daily performance · snapshots'})],
            [T('Principal counts once per loan · coverage rules: Data health tab.', 24)],
        ],
        'dropped': [221, 228, 231, 234],
        'phone': 'Four numbers (six columns each, so they stay uncompacted), the comparison table, then the charts in pairs order.',
    },
    {
        # 16 Dec 2026 (owner pending item #3, Echo PC-01 to PC-08): right after Performance; questions 384 and 387 untouched.
        'key': 'compare', 'name': 'Compare', 'filters': COMPARE_PARAMS,
        'purpose': 'The selected Period against the same days last month (or the previous period of equal length, or a custom '
                   'range): flows, cash and end-of-period positions side by side, with the change and whether it is better or worse.',
        'replaces': 'new tab (pending item #3)',
        'rows': [
            [('compare.range', 24, 3, {'title': 'Ranges compared', 'description': 'Both ranges actually used, their days and why a side is blank.'})],
            [('compare.collections', 6, 3, {'title': 'Collections'}), ('compare.interest', 6, 3, {'title': 'Gross profit'}),
             ('compare.disbursed', 6, 3, {'title': 'Disbursed'}),
             ('compare.overdue', 6, 3, {'title': 'Overdue · period end', 'description': 'Overdue as now recorded at each end date; a rise shows red.'})],
            [('compare.table', 24, 11, {'title': 'This period and the comparison',
                                        'description': 'Flows, then cash, then end of period. Costs are positive; Effect reads the good direction.',
                                        'note': 'seventeen rows in three groups; height fits them without scrolling at 1440 px'})],
            [('compare.pace', 24, 7, {'title': 'Collections pace · cumulative by day'})],
            [T('Repayments include rebate offsets and net-offs; they cannot be split.', 24)],
            [T('Cash in and out are gross: offsets and net-offs book both ways.', 24)],
            [T('Blank = no data (before 1 Aug 2026) · Overdue uses charges as now recorded.', 24)],
        ],
        'dropped': [],
        'phone': 'Range card, the four number cards, the table, the pace line, then the footnotes (PC-08).',
    },
    {
        'key': 'borrowers', 'name': 'Borrowers', 'filters': ['period', 'population'],
        'purpose': 'Who holds the principal and who pays the interest, lifetime returns, concentration and ageing '
                   '(from the former Risks tab), and the comparison table that opens Borrower Detail.',
        'replaces': '6 · Borrowers (tab 104) and 9 · Risks (tab 8)',
        'rows': [
            [T('**Borrowers** · live · positions ignore Period, activity uses it.', 24)],
            [(278, 6, 3, {'title': 'Active borrowers'}), (279, 6, 3, {'title': 'Active loans'}),
             (280, 6, 3, {'title': 'Principal outstanding'}), (281, 6, 3, {'title': 'Gross profit · period'})],
            [('borrowers.principal-top5', 8, 8, {'title': 'Principal outstanding · top 5 + others', 'params': ['population']}),
             ('borrowers.interest-top5', 8, 8, {'title': 'Gross profit · period · top 5 + others'}),
             (314, 8, 8, {'title': 'Lifetime return · top 8'})],
            [H('Concentration & ageing')],
            [stack(6, (110, 3, {'title': 'Top three concentration'}), (111, 3, {'title': 'Past-due amount'})),
             (115, 9, 6, {'title': 'Active principal by age'}), (117, 9, 6, {'title': 'Default loss over time'})],
            [(114, 12, 6, {'title': 'Active loan count by age'}), (116, 12, 6, {'title': 'Borrower risk · excl. largest exposure'})],
            [(289, 24, 11, {'title': 'Borrower comparison · names open Detail', 'columns': COLUMNS_289, 'vs': {'table.column_widths': [104, 150], 'column_settings': {json.dumps(['name', 'BCG Matrix category']): {'column_title': 'Category'}}},
                            'note': 'category and health columns first; Principal share hidden so the eight leading columns fit at 1440 px; sorted by principal (saved order)'})],
            [H('Activity over time')],
            [(287, 12, 7, {'title': 'Gross profit over time · top 5 + others'}),
             (288, 12, 7, {'title': 'First and repeat loans · weekly', 'vs': {'series_settings': {'First loans': {'title': 'First'}, 'Repeat loans': {'title': 'Repeat'}, 'Unavailable classification': {'title': 'Unclassified'}}}, 'note': 'short legend labels so the phone legend is not clipped; keys are the series names (COLUMN_n if the placement is visualizer-format)'})],
            [T('Gross profit = interest + late charges, before expenses and write-offs.', 24)],
        ],
        'dropped': [282, 283, 284, 311, 312, 313, 315, 48, 81, 112, 113, 118, 285, 286],
        'phone': 'Four numbers, three ranked bars, concentration numbers and charts, comparison table (scrolls), activity charts.',
    },
    {
        'key': 'health', 'name': 'Borrower Health', 'filters': [],
        'purpose': 'The payment-behaviour × contribution matrix and the category lists, with the rating detail below.',
        'replaces': '7 · Borrower Health Review (tab 31)',
        'rows': [
            [T('**Borrower Health** · current portfolio · names open Borrower Detail.', 12),
             (270, 6, 2, {'title': 'Modified plans'}), (257, 6, 2, {'title': 'As of · Bangkok'})],
            [(253, 6, 3, {'title': 'Active borrowers'}), (254, 6, 3, {'title': 'Overdue ฿ · all borrowers'}),
             (255, 6, 3, {'title': 'Provisional · active'}), (256, 6, 3, {'title': 'Unclassified · active'})],
            [('iframe:matrix', 24, 20)],
            [(260, 6, 2, {'title': 'Star'}), (258, 6, 2, {'title': 'Cash Cow'}),
             (264, 6, 2, {'title': 'Question Mark'}), (262, 6, 2, {'title': 'Dog'})],
            [(275, 24, 9, {'title': 'Borrowers by category · scores', 'description': 'Payment score, contribution and schedule per borrower, sorted by category.', 'columns': COLUMNS_275, 'vs': {'table.column_widths': [168]},
                           'note': 'column order: Category, Borrower, Score, Contribution, Schedule, then detail; sorted by category'})],
            [H('Rating detail')],
            [(267, 24, 10, {'title': 'Payment health · all borrowers', 'vs': {'table.column_widths': [0, 0, 0, 0, 0, 0, 0, 0, 0, 148]}, 'note': 'Category column (10th) wide enough for "Outside active cohort"; 0 = auto'})],
            [(269, 24, 6, {'title': 'Unavailable ratings and default context', 'hide_empty': True})],
            [(268, 24, 10, {'title': 'Reliability components and weights', 'description': 'Active borrowers: score components and the effective weights.'})],
            [(271, 24, 8, {'title': 'Schedule assessment · active borrowers'})],
            [(272, 24, 8, {'title': 'Modified schedules · loan and next plan', 'hide_empty': True})],
            [T('Rating weights 45 / 15 / 15 / 25 · threshold 80 · boundary 1× · dictionary.', 24)],
        ],
        'dropped': [259, 261, 263, 265],
        'phone': 'Header, numbers, matrix, category counts, tables. Metabase gives the matrix iframe a fixed 6-unit height on a phone, '
                 'so it is small there; the chart service page it embeds stays the full-size view (impossible to change from the dashboard).',
    },
    {
        'key': 'borrower-detail', 'name': 'Borrower Detail', 'filters': ['borrower', 'period', 'scenario-amount'],
        'purpose': 'One borrower: profile, current and lifetime position, charge lights, activity in the period, '
                   'the three working tables, the evidence tables and the lending scenario.',
        'replaces': '8 · Borrower Detail (tab 105)',
        'rows': [
            [T('**Borrower Detail** · select one borrower · Period applies to activity.', 24)],
            [(290, 24, 4, {'title': 'Profile · current position'})],
            [(378, 6, 3, {'title': 'Category · BCG matrix'}), (293, 6, 3, {'title': 'Overdue ฿'}),
             (294, 6, 3, {'title': 'Portfolio share'}), (292, 6, 3, {'title': 'Active loans'})],
            [H('Active loans · lifetime receipts / current principal')],
            [(291, 8, 3, {'title': 'Current principal ฿'}), (370, 8, 3, {'title': 'Outstanding ฿'}),
             (371, 8, 3, {'title': 'Interest earned ฿'})],
            [(372, 8, 3, {'title': 'After coverage ฿'}), (373, 8, 3, {'title': 'Return %'}), (374, 8, 3, {'title': 'Coverage date'})],
            [H('Closed loans · lifetime')],
            [(375, 8, 3, {'title': 'Original principal ฿'}), (376, 8, 3, {'title': 'Interest earned ฿'}),
             (377, 8, 3, {'title': 'Return on closed loans'})],
            [(369, 24, 5, {'title': 'Last seven charge dates', 'description': 'Red = overdue, orange = paid late, green = on time.'})],
            [H('Activity · selected period')],
            [(296, 6, 3, {'title': 'Gross profit ฿'}), (297, 6, 3, {'title': 'Principal issued ฿'}),
             (298, 6, 3, {'title': 'Principal returned ฿'}), (299, 6, 3, {'title': 'Loans issued'})],
            [(301, 12, 7, {'title': 'Principal issued and returned'}), (302, 12, 7, {'title': 'Gross profit over time'})],
            [(303, 24, 8, {'title': 'Active loans and recorded next plan'})],
            [(308, 24, 7, {'title': 'All current overdue obligations'})],
            [(305, 24, 8, {'title': 'Loan history · lifetime'})],
            [(316, 24, 4, {'title': 'Payment punctuality · selected due dates'})],
            [(304, 24, 7, {'title': 'Punctuality over time · due month'})],
            [H('Records · selected period')],
            [(307, 24, 8, {'title': 'Obligation evidence · selected due dates'})],
            [(317, 24, 8, {'title': 'Payments · selected payment dates'})],
            [(306, 24, 8, {'title': 'Repayment allocations · payment dates'})],
            [H('Additional lending scenario · hypothetical only')],
            [(309, 24, 5, {'title': 'Additional lending · hypothetical only'})],
            [T('Allocations are not unique receipts · corrections stay signed.', 24)],
        ],
        'dropped': [300],
        'phone': 'Profile first, then every number card one per row (30 visuals; Metabase cannot pair them), charge lights, tables that scroll. Select a borrower first; all cards are empty until then.',
    },
    {
        'key': 'collection', 'name': 'Collection', 'filters': ['collection-borrower', 'collection-status'],
        'purpose': 'Today\'s collection board: progress, the four status lanes, the detail table and today\'s charges.',
        'replaces': '10 · Collection Monitor (tab 19)',
        'rows': [
            [T('**Collection · today** · live · filters apply to the detail table only.', 18),
             (257, 6, 2, {'title': 'As of · Bangkok'})],
            [(237, 6, 3, {'title': 'Collected today'}), (238, 6, 3, {'title': 'Left to collect'}),
             ('collection.people', 6, 3, {'title': 'People paid today'}), (252, 6, 3, {'title': "Today's dues · paid %"})],
            [('collection.board', 24, 6, {'title': 'Board · people and baht per lane'})],
            [('collection.lane-not-paid', 5, 9, {'title': '🔴 Not paid', 'note': 'Due ฿ · Left ฿, sorted by amount left'}),
             ('collection.lane-partial', 5, 9, {'title': '🟠 Partially paid', 'note': 'Received ฿ · Left ฿, sorted by amount left'}),
             ('collection.lane-overdue', 5, 9, {'title': '🟣 Overdue', 'note': 'Overdue ฿ · Left ฿, sorted by overdue amount'}),
             ('collection.lane-long-overdue', 5, 9, {'title': '⚫ Long overdue', 'note': 'Overdue ฿ · Left ฿; 8+ days since the last cash payment (R137); sorted by overdue amount, largest first'}),
             ('collection.lane-paid', 4, 9, {'title': '🟢 Fully paid', 'note': 'Received ฿ · Due ฿, sorted by received'})],
            [(248, 24, 10, {'title': 'Collection detail · filters apply here', 'columns': COLUMNS_248})],
            [(249, 24, 3, {'title': 'Charges dated today · not board balances', 'description': 'Charges dated today are a separate drill-down, not board balances.'})],
            [(64, 24, 6, {'title': 'Due to date · end of day', 'params': []})],
            [T('Received = receipts today · Left includes older dues · refresh moves lanes.', 24)],
        ],
        'dropped': [250, 239, 242, 244, 240, 246, 251, 243, 245, 241, 247],
        'phone': 'Fourteen cards instead of eighteen: As of, four numbers, the board strip, the five lanes in the order '
                 'Not paid, Partially paid, Overdue, Long overdue, Fully paid, the detail table, charges today, the overdue trend. The lane '
                 'tables carry three visible columns so they fit a phone without a phone-specific column set.',
    },
    {
        'key': 'partners', 'name': 'Partners', 'filters': ['partner', 'statement-period', 'settlement-status'],
        'purpose': 'Each partner\'s capital, earnings, payouts, pending settlements and net available, the activity '
                   'in the period and the ledgers.',
        'replaces': '11 · Partners (tab 249)',
        'rows': [
            [T('**Partners** · balances stay current · net available is not cash on hand.', 24)],
            [(325, 6, 3, {'title': 'Net capital ฿'}), (326, 6, 3, {'title': 'Net earned to date ฿ · after write-offs'}),
             (327, 6, 3, {'title': 'Completed payouts ฿'}), (329, 6, 3, {'title': 'Net available ฿'})],
            [('partners.statement', 16, 7, {'title': 'Partner positions · after write-offs', 'note': 'pending settlements per partner sit here and in the table below'}),
             ('partners.capital-share-row', 8, 7, {'title': 'Capital share · full pool'})],
            [(340, 24, 6, {'title': 'Pending settlements · all dates', 'hide_empty': True})],
            [H('Activity · statement period')],
            [(333, 6, 3, {'title': 'Allocated interest ฿ · after write-offs'}), (334, 6, 3, {'title': 'Allocated expenses ฿'}),
             (335, 6, 3, {'title': 'Net earned ฿ · after write-offs'}), (336, 6, 3, {'title': 'Payouts in period ฿'})],
            [(337, 12, 8, {'title': 'Monthly net earned versus paid'}), (338, 12, 8, {'title': 'Capital contributions and withdrawals'})],
            [(339, 24, 8, {'title': 'Net contributed capital over time'})],
            [H('Ledgers · statement period')],
            [(341, 24, 8, {'title': 'Capital transaction ledger', 'hide_empty': True})],
            [(342, 24, 8, {'title': 'Settlement transaction ledger', 'hide_empty': True})],
            [T('Withdrawals and payouts are separate · checks: Data health tab.', 24)],
        ],
        'dropped': [331, 332, 343, 328, 330],
        'phone': 'Four numbers (six columns each so 7-digit baht stay uncompacted), the statement table, share chart, then activity; empty ledgers are hidden.',
    },
    {
        'key': 'forecast', 'name': 'Forecast & Plan', 'filters': PLAN_PARAMS,
        'purpose': 'Interest outlook for the current month under one scenario, the drivers and the watchlist, then the '
                   'cash plan with its inputs checklist and month-end bridge.',
        'replaces': '12 · Forecast & Planning (tab 262)',
        'rows': [
            [T('**Forecast & Plan · this month** · scenarios are assumptions, not promises.', 24)],
            [(353, 24, 3, {'title': 'Scenario and assumptions in force', 'columns': {'order': [], 'hide': ['Calculated at']}})],
            [H('Interest outlook')],
            [(348, 6, 3, {'title': 'Gross profit · month to date'}), (349, 6, 3, {'title': 'Remaining · scenario'}),
             (350, 6, 3, {'title': 'Month-end outlook'}), (351, 6, 3, {'title': 'Target gap'})],
            [(356, 16, 9, {'title': 'Cumulative gross profit · actual + projected'}),
             (355, 8, 9, {'title': 'Month-end by scenario'})],
            [(360, 24, 8, {'title': 'Watchlist · dues at risk'})],
            [(357, 12, 8, {'title': 'Upcoming dues · remaining weeks'}), (354, 12, 8, {'title': 'Gross profit outlook bridge'})],
            [(358, 12, 7, {'title': 'Borrower forecast contribution'}), (359, 12, 7, {'title': 'Gross profit by loan type'})],
            [H('Cash plan · whole portfolio')],
            [(365, 6, 3, {'title': 'Business cash held ฿'}), (352, 6, 3, {'title': 'Principal receipts', 'description': 'Principal receipts remaining this month under the selected scenario.'}),
             (366, 6, 3, {'title': 'Month-end cash ฿ · from free cash'}), (367, 6, 3, {'title': 'Reserve shortfall ฿'})],
            [(364, 24, 4, {'title': 'Plan inputs and status', 'note': 'Plan not ready until all five inputs are set; blank results until then'})],
            [(368, 24, 8, {'title': 'Month-end cash bridge · from free cash'})],
            [T('Recorded before simulated · planned lending adds no income · not a minimum.', 24)],
        ],
        'dropped': [361, 362, 363],
        'phone': 'Assumptions, four numbers, cumulative chart first among charts, watchlist, plan numbers, inputs above the bridge; one card per row.',
    },
    {
        'key': 'data-health', 'name': 'Data health',
        'filters': ['statement-period', 'account', 'period', 'position-date', 'population', 'borrower', 'partner'] + FORECAST_PARAMS,
        'purpose': 'Freshness, coverage, source and calculation checks for every page, in page order, so the business '
                   'pages stay clean and the checks stay one click away.',
        'replaces': 'new tab; cards moved from tabs 14, 16, 15, 18, 104, 105, 249 and 262',
        'rows': [
            [T('**Data health** · freshness, coverage and source checks per page.', 24)],
            [(257, 24, 3, {'title': 'Queried at · Bangkok'})],
            [H('Cash Position')], [(209, 24, 6, {'title': 'Cash position · source and freshness'})],
            [H('Income')], [(184, 12, 6, {'title': 'Income period and freshness'}), (214, 12, 6, {'title': 'Profit trend snapshot freshness'})],
            [H('Cashflow')], [(198, 12, 8, {'title': 'Cashflow period and freshness'}), (216, 12, 8, {'title': 'Cash trend snapshot freshness'})],
            [H('Performance')], [(221, 8, 7, {'title': 'Live period and source'}), (228, 16, 7, {'title': 'Snapshot coverage and generation times'})],
            [(231, 24, 4, {'title': 'Rolling-average coverage'})],
            [H('Borrowers and Borrower Detail')], [(284, 12, 4, {'title': 'Period, population and source'}), (315, 12, 4, {'title': 'Overall charts · dates and availability'})],
            [(300, 24, 5, {'title': 'Activity dates and lifetime context'})],
            [H('Partners')], [(332, 12, 7, {'title': 'How net available is calculated'}), (343, 12, 7, {'title': 'Source and balance checks'})],
            [H('Forecast')], [(363, 24, 7, {'title': 'Forecast coverage and exceptions'})],
            [(361, 24, 10, {'title': 'Loan forecast detail'})], [(362, 24, 10, {'title': 'Recorded and simulated obligations'})],
        ],
        'dropped': [250, 276],
        'phone': 'Reference only; tables scroll.',
    },
]

# Cards whose dashboard-3 parameter mappings must be copied; everything else maps by the tab's filter list.
# Special cases: question 64 on Collection is placed without a period mapping (fixed past-30-day window per the
# card's default); questions 202 and 222 keep their own mappings where they have any; the Collection lanes and
# board map nothing. A new question copied from an origin maps the origin's template tags under the new filter ids.

PHONE_MODEL = ('Metabase renders one column below about 760 px: every card full width, in grid order (row, then column), '
               'with a fixed height per display type (numbers and text about 4 units, tables, charts and iframes 6). '
               'There is no per-device layout, no side-by-side pair and no phone column set; the design therefore reduces '
               'card counts on the daily pages (Today, Collection) and keeps the desktop order as the phone order.')


def place(ref, w, h, opt, row, col, p_list, all_refs, tab):
    p = {'row': row, 'col': col, 'size_x': w, 'size_y': h}
    if isinstance(ref, str) and ref.startswith('text:'):
        p['virtual'] = 'text'
        p['text'] = ref[5:]
    elif isinstance(ref, str) and ref.startswith('heading:'):
        p['virtual'] = 'heading'
        p['text'] = ref[8:]
    elif ref == 'iframe:matrix':
        p['copy_dashcard'] = 1501
    elif isinstance(ref, int):
        p['reuse_card_id'] = ref
    else:
        assert ref in NEW_QUESTIONS, ref
        p['new_question'] = ref
    for key in ('title', 'description', 'note', 'vs', 'columns'):
        if key in opt:
            p[key] = opt[key]
    if opt.get('hide_empty'):
        p['hide_empty'] = True
    p['params'] = opt.get('params', [f for f in tab['filters']] if not p.get('virtual') else [])
    p_list.append(p)
    all_refs.append(ref)


def validate(placements, tab_key):
    cells = {}
    for p in placements:
        assert 0 < p['size_x'] <= GRID and p['col'] + p['size_x'] <= GRID, (tab_key, p)
        for r in range(p['row'], p['row'] + p['size_y']):
            for c in range(p['col'], p['col'] + p['size_x']):
                assert (r, c) not in cells, f"overlap on {tab_key} at row {r} col {c}: {cells[(r, c)]} vs {p}"
                cells[(r, c)] = p.get('reuse_card_id') or p.get('new_question') or p.get('virtual') or 'iframe'


def md_cell(s):
    return str(s).replace('|', '\\|').replace('\n', ' ')


def build():
    layout = {'dashboard': DASHBOARD, 'parameters': PARAMETERS, 'new_questions': NEW_QUESTIONS, 'phone_model': PHONE_MODEL, 'tabs': []}
    md = ['\n' + PHONE_MODEL + '\n', '\n### Filters\n', '| Id | Name | Type | Default | Replaces on dashboard 3 | Values |', '| --- | --- | --- | --- | --- | --- |']
    for p in PARAMETERS:
        vs = p.get('values_source')
        vs = ('card ' + str(vs['card_id'])) if isinstance(vs, dict) else ('copy static list' if vs == 'copy' else '')
        if p.get('static_values'):
            vs = 'static list: ' + ', '.join(p['static_values'])
        md.append(f"| `{p['id']}` | {p['name']} | {p['type']} | {p.get('default')} | {', '.join(p['replaces']) or 'new on dashboard 32'} | {vs} |")
    md += ['\n### New questions\n', '| Key | Name | Display | Origin | Basis | Filters | Definition | Reconciliation |', '| --- | --- | --- | --- | --- | --- | --- | --- |']
    for k, q in NEW_QUESTIONS.items():
        md.append(f"| `{k}` | {q['name']} | {q['display']} | q{q['origin']} | {md_cell(q['basis'])} | {', '.join(q['params']) or 'none'} | {md_cell(q['definition'])} | {md_cell(q.get('reconcile', ''))} |")
    all_refs = []
    for ti, tab in enumerate(TABS):
        placements = []
        row = 0
        for cards in tab['rows']:
            col = 0
            height = 0
            for card in cards:
                ref, w, h = card[0], card[1], card[2]
                opt = card[3] if len(card) > 3 else {}
                if col + w > GRID:
                    row += height
                    col = 0
                    height = 0
                if isinstance(ref, list):  # vertical stack in one column
                    r = row
                    for sub in ref:
                        sopt = sub[2] if len(sub) > 2 else {}
                        place(sub[0], w, sub[1], sopt, r, col, placements, all_refs, tab)
                        r += sub[1]
                else:
                    place(ref, w, h, opt, row, col, placements, all_refs, tab)
                col += w
                height = max(height, h)
            row += height
        validate(placements, tab['key'])
        layout['tabs'].append({'key': tab['key'], 'name': tab['name'], 'position': ti, 'filters': tab['filters'],
                               'placements': placements, 'height_rows': row,
                               'dropped_from_dashboard_3': tab['dropped']})
        # Markdown
        md.append(f"\n### {ti + 1} · {tab['name']} (`{tab['key']}`)\n")
        md.append(f"Replaces: {tab['replaces']}. Filters: {', '.join('`' + f + '`' for f in tab['filters']) or 'none'}. "
                  f"Height {row} grid rows, {len(placements)} placements "
                  f"({sum(1 for p in placements if not p.get('virtual'))} visuals).\n")
        md.append(tab['purpose'] + '\n')
        md.append('| Row/col | Size | Source | Title on the page | Placement settings | Notes |\n| --- | --- | --- | --- | --- | --- |')
        for p in placements:
            if p.get('virtual'):
                src = f"{p['virtual']} card"
                title = p['text'][:110] + ('…' if len(p['text']) > 110 else '')
            elif 'copy_dashcard' in p:
                src = 'live dashcard 1501 (iframe, copied verbatim)'
                title = 'Custom BCG matrix'
            elif 'reuse_card_id' in p:
                src = f"reuse q{p['reuse_card_id']}"
                title = p.get('title', '')
            else:
                src = f"new `{p['new_question']}`"
                title = p.get('title', '')
            settings = []
            if 'vs' in p:
                settings.append('vs ' + ', '.join(f"{k}={v}" for k, v in p['vs'].items() if k != 'series_settings'))
            if 'columns' in p:
                settings.append('columns ' + ' › '.join(p['columns']['order']) + ('; hide ' + ', '.join(p['columns']['hide']) if p['columns'].get('hide') else ''))
            if p.get('hide_empty'):
                settings.append('hide when empty')
            if 'params' in p and not p.get('virtual') and p['params'] != tab['filters']:
                settings.append('filters ' + (', '.join(p['params']) or 'none'))
            md.append(f"| {p['row']}/{p['col']} | {p['size_x']}×{p['size_y']} | {src} | {md_cell(title)} | {md_cell('; '.join(settings))} | {md_cell(p.get('note', ''))} |")
        md.append(f"\nDropped from dashboard 3 (or replaced by a new question): {', '.join('q' + str(d) for d in tab['dropped']) or 'none'} "
                  f"(the saved questions are kept; nothing is deleted).\n\nPhone: {tab['phone']}\n")
    reused = sorted({r for r in all_refs if isinstance(r, int)})
    new = sorted({r for r in all_refs if isinstance(r, str) and not r.startswith(('text:', 'heading:', 'iframe:'))})
    unused = sorted(set(NEW_QUESTIONS) - set(new))
    assert not unused, f'new questions defined but never placed: {unused}'
    layout['summary'] = {'tabs': len(TABS), 'placements': sum(len(t['placements']) for t in layout['tabs']),
                         'reused_questions': reused, 'new_questions': new, 'parameters': len(PARAMETERS)}
    with open(os.path.join(HERE, 'layout.json'), 'w', encoding='utf-8') as f:
        json.dump(layout, f, ensure_ascii=False, indent=1)
        f.write('\n')
    design = os.path.join(HERE, 'DESIGN.md')
    text = open(design, encoding='utf-8').read()
    start, end = '<!-- GENERATED:START -->', '<!-- GENERATED:END -->'
    generated = '\n'.join(md)
    summary = (f"\n{len(TABS)} tabs, {layout['summary']['placements']} placements, {len(PARAMETERS)} filters, "
               f"{len(reused)} reused saved questions, {len(new)} new questions.\n")
    text = re.sub(re.escape(start) + '.*?' + re.escape(end), lambda m: start + summary + generated + '\n' + end, text, flags=re.S)
    open(design, 'w', encoding='utf-8').write(text)
    print(json.dumps(layout['summary']))


if __name__ == '__main__':
    build()
