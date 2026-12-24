"""R243 one-time correction: post the default loss recoveries of payments made before V174.

V174 posts a recovery with every new payment on a written-off principal, but changes no existing row: the payments that
default_recovery_drift_v1() lists stay as they were until this script posts them. It posts exactly the recoveries named on
the command line, nothing else, through default_recovery_sync, in one transaction.

  (default)  Dry run, a READ ONLY transaction: checks the target, the schema head and that the drift is exactly the
             expected set, and prints the figures before and the changes an --execute would make.
  --execute  The same checks, then the posting; needs --private-dir and --approval-reference, and --backup-reference in
             PROD (a verified restorable backup). Rolls everything back unless the changes are exactly: write-offs net
             down, recoveries and net profit up, outstanding principal up and cash pool remaining down by the total; cash
             held, gross write-offs, payments, cash ledger and every other loan, charge and repayment unchanged; each loan's
             loss down and outstanding up by its own amount. Daily Analytics is checked from the first recovery date and
             refreshed in the same transaction only where it differs from its sources.

  python3 scripts/database/Post-DefaultRecoveries.py --env dev|prod --actor WHO --expect LOAN AMOUNT YYYY-MM-DD
          [--expect LOAN AMOUNT YYYY-MM-DD ...] [--execute --private-dir DIR --approval-reference TEXT --backup-reference TEXT]

A drift that is not the expected set stops the run with nothing written. A run after a successful one reports
"already_posted" and writes nothing, so an unknown outcome is settled by the dry run, never by a blind repeat.

Identity: postgres, over the migration route of Invoke-CloudFlyway.py (as Backfill-PayerNames.py --execute), for the dry run
too: the functions are not executable by the read identity. Expected loans, amounts and dates are run-time arguments and are
never committed; the private receipt (outside Git) holds them, stdout carries figures only.
"""
import argparse
import importlib.util
import json
import re
from datetime import date, datetime, timezone
from pathlib import Path

HEAD = 176
NOTE = 'R243 correction'
PREFIX = 'default recovery: '
DATABASES = {'dev': 'loan_manager_dev', 'prod': 'loan_manager_prod'}


def literal(text):
    if '\x00' in text:
        raise ValueError('Invalid text')
    return "'" + text.replace("'", "''") + "'"


def expected_rows(values):
    """[[loan, amount, date], ...] as sorted canonical rows; refuses anything unclear."""
    rows = []
    for loan, amount, day in values or []:
        if not loan.strip() or loan != loan.strip() or not re.fullmatch(r'[1-9][0-9]{0,8}', amount) or date.fromisoformat(day).isoformat() != day:
            raise ValueError('--expect takes a loan id, a whole positive amount and a date YYYY-MM-DD')
        rows.append({'loan': loan, 'amount': int(amount), 'date': day})
    if not rows:
        raise ValueError('At least one --expect is required')
    return sorted(rows, key=lambda row: (row['loan'], row['date'], row['amount']))


FIGURES = '''SELECT to_jsonb(f) INTO figures FROM (SELECT p."Principal Write-offs"::numeric AS "writeOffsNet",p."Principal Write-offs Gross"::numeric AS "writeOffsGross",
   p."Principal Recoveries"::numeric AS "recovered",p."Net Profit"::numeric AS "netProfit",p."Total Outstanding Principal"::numeric AS "outstanding",
   c."Cash Pool Remaining"::numeric AS "cashPoolRemaining",c."Business Cash Held"::numeric AS "cashHeld",c."Free Cash"::numeric AS "freeCash",c."Cash Reconciliation Difference"::numeric AS "difference"
  FROM (SELECT * FROM public.olap_portfolio_summary LIMIT 1) p CROSS JOIN (SELECT * FROM public.reporting_cash_daily ORDER BY "Date" DESC LIMIT 1) c) f;'''
LOANS = '''SELECT jsonb_object_agg(l."Row ID",jsonb_build_object('outstanding',l."Principal Amount"::numeric-coalesce((SELECT sum(r."Principal Paid"::numeric) FROM public."Repayments" r WHERE r."Ref Loans"=l."Row ID"),0),
    'loss',coalesce(l."Default Loss Amount"::numeric,0),'status',l."Loan Status",'closed',l."Close Date")) INTO loans
   FROM public."Loans" l WHERE l."Row ID" IN (SELECT x.loan FROM jsonb_to_recordset(want) x(loan text));'''
OTHERS = '''SELECT md5(concat_ws('|',
   (SELECT string_agg(md5(t::text),'' ORDER BY t."Row ID" COLLATE "C") FROM public."Payments" t),
   (SELECT string_agg(md5(t::text),'' ORDER BY md5(t::text)) FROM public."Cash Ledger" t),
   (SELECT string_agg(md5(t::text),'' ORDER BY t."Row ID" COLLATE "C") FROM public."Business Expenses" t),
   (SELECT string_agg(md5(t::text),'' ORDER BY t."Row ID" COLLATE "C") FROM public."Charges" t WHERE NOT starts_with(t."Row ID",'df10:r:')),
   (SELECT string_agg(md5(t::text),'' ORDER BY t."Row ID" COLLATE "C") FROM public."Repayments" t WHERE NOT starts_with(t."Row ID",'df10:r:')),
   (SELECT string_agg(md5(t::text),'' ORDER BY t."Row ID" COLLATE "C") FROM public."Loans" t WHERE NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(want) x(loan text) WHERE x.loan=t."Row ID")))) INTO others;'''


def transaction_sql(database, rows, actor, execute):
    """The guarded transaction body (pure): one notice with the outcome as JSON, or an exception and nothing written.
    The caller owns BEGIN and COMMIT."""
    want, total = json.dumps(rows, ensure_ascii=False), sum(row['amount'] for row in rows)
    head = ("SET LOCAL lock_timeout='5s';\nLOCK TABLE public.\"Loans\",public.\"Charges\",public.\"Payments\",public.\"Repayments\",public.\"Business Expenses\" IN SHARE ROW EXCLUSIVE MODE;\n"
            if execute else 'SET TRANSACTION READ ONLY;\n')
    before = f' {FIGURES}\n before:=figures;\n {LOANS}\n loans_before:=loans;\n'
    apply = f'''
 {OTHERS}
 others_before:=others;
 -- No held payment: every listed difference of these loans is posted, on the payment's own date.
 FOR loan IN SELECT DISTINCT x.loan COLLATE "C" AS l FROM jsonb_to_recordset(want) x(loan text) ORDER BY 1 LOOP
  posted:=posted+public.default_recovery_sync(loan,NULL,{literal(actor)},{literal(NOTE)});
 END LOOP;
 SET CONSTRAINTS ALL IMMEDIATE;
 IF posted<>jsonb_array_length(want) THEN RAISE EXCEPTION 'Posted % recoveries, % expected',posted,jsonb_array_length(want); END IF;
 IF EXISTS(SELECT 1 FROM public.default_recovery_drift_v1()) THEN RAISE EXCEPTION 'A recovery still differs after the posting'; END IF;
 -- Daily Analytics: the triggers above refreshed it. A second refresh that changes a stored day means it was stale, and stays.
 first_day:=(SELECT min(x.date) FROM jsonb_to_recordset(want) x(date date));
 last_day:=(SELECT least(max("Snapshot Date"),(statement_timestamp() AT TIME ZONE 'Asia/Bangkok')::date) FROM public."Daily Analytics");
 IF last_day>=first_day THEN
  BEGIN
   SELECT jsonb_agg(to_jsonb(d)-'Generated At' ORDER BY d."Snapshot Date") INTO days FROM public."Daily Analytics" d WHERE d."Snapshot Date" BETWEEN first_day AND last_day;
   PERFORM public.refresh_daily_analytics(first_day,last_day);
   IF days IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(d)-'Generated At' ORDER BY d."Snapshot Date") FROM public."Daily Analytics" d WHERE d."Snapshot Date" BETWEEN first_day AND last_day) THEN
    RAISE EXCEPTION USING ERRCODE='P2430',MESSAGE='Daily Analytics is current'; END IF;
   analytics:='refreshed';
  EXCEPTION WHEN SQLSTATE 'P2430' THEN analytics:='current';
  END;
 END IF;
 {FIGURES}
 {LOANS}
 {OTHERS}
 FOR k IN SELECT jsonb_object_keys(before) LOOP
  IF (figures->>k)::numeric-(before->>k)::numeric IS DISTINCT FROM coalesce((changes->>k)::numeric,0) THEN
   RAISE EXCEPTION 'The change of % is %, % expected',k,(figures->>k)::numeric-(before->>k)::numeric,coalesce((changes->>k)::numeric,0); END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(want) x(loan text,amount numeric) GROUP BY x.loan
   HAVING (loans->x.loan->>'outstanding')::numeric-(loans_before->x.loan->>'outstanding')::numeric IS DISTINCT FROM sum(x.amount)
    OR (loans->x.loan->>'loss')::numeric-(loans_before->x.loan->>'loss')::numeric IS DISTINCT FROM -sum(x.amount)
    OR loans->x.loan->'status' IS DISTINCT FROM loans_before->x.loan->'status' OR loans->x.loan->'closed' IS DISTINCT FROM loans_before->x.loan->'closed') THEN
  RAISE EXCEPTION 'A loan did not change by its own recovery'; END IF;
 IF others IS DISTINCT FROM others_before THEN RAISE EXCEPTION 'A row outside the recoveries changed'; END IF;
 RAISE NOTICE '%',{literal(PREFIX)}||jsonb_build_object('status','posted','posted',posted,'before',before,'after',figures,'dailyAnalytics',analytics)::text;''' if execute else f'''
 RAISE NOTICE '%',{literal(PREFIX)}||jsonb_build_object('status','ready','toPost',jsonb_array_length(want),'before',before,'changes',changes)::text;'''
    return head + f'''SET LOCAL statement_timeout='180s';
SET LOCAL jit=off;
DO $correction$
DECLARE want jsonb:={literal(want)}::jsonb; changes jsonb:=jsonb_build_object('writeOffsNet',-{total},'recovered',{total},'netProfit',{total},'outstanding',{total},'cashPoolRemaining',-{total});
 drift_rows integer; matching integer; missing integer; figures jsonb; before jsonb; loans jsonb; loans_before jsonb; others text; others_before text; days jsonb;
 posted integer:=0; loan text; k text; first_day date; last_day date; analytics text:='no stored day';
BEGIN
 IF current_database() IS DISTINCT FROM {literal(database)} THEN RAISE EXCEPTION 'Wrong database'; END IF;
 IF (SELECT max(version::integer) FROM public.flyway_schema_history WHERE success AND version ~ '^[0-9]+$') IS DISTINCT FROM {HEAD} THEN RAISE EXCEPTION 'Schema head is not V{HEAD}'; END IF;
 -- The drift must be the expected set: same loans, amounts and dates, nothing posted yet, each with its payment.
 SELECT count(*) INTO drift_rows FROM public.default_recovery_drift_v1();
 IF drift_rows=0 THEN
  SELECT count(*) INTO missing FROM (
   SELECT x.loan,x.amount,x.date FROM jsonb_to_recordset(want) x(loan text,amount numeric,date date)
   EXCEPT ALL SELECT c."Ref Loans",-c."Principal Due"::numeric,c."Charge Date" FROM public."Charges" c WHERE starts_with(c."Row ID",'df10:r:')) m;
  IF missing>0 THEN RAISE EXCEPTION 'Nothing differs, but % expected recoveries are not posted',missing; END IF;
  RAISE NOTICE '%',{literal(PREFIX)}||jsonb_build_object('status','already_posted','posted',0)::text; RETURN;
 END IF;
 SELECT count(*) INTO matching FROM (
  SELECT x.loan,x.amount,x.date FROM jsonb_to_recordset(want) x(loan text,amount numeric,date date)
  INTERSECT ALL SELECT d.loan_id,d.expected,d.recovery_date FROM public.default_recovery_drift_v1() d WHERE d.posted=0 AND d.payment_id IS NOT NULL) m;
 IF drift_rows<>jsonb_array_length(want) OR matching<>drift_rows THEN
  RAISE EXCEPTION 'The drift is not the expected set: % listed, % expected, % equal',drift_rows,jsonb_array_length(want),matching; END IF;
{before}{apply}
END $correction$;'''


def run(connection, database, rows, actor, execute):
    """Run it on an admin connection (autocommit off); commits only an --execute that passed every check."""
    notices = []
    connection.add_notice_handler(lambda diag: notices.append(diag.message_primary or ''))
    try:
        connection.execute(transaction_sql(database, rows, actor, execute))
        outcome = [json.loads(n[len(PREFIX):]) for n in notices if n.startswith(PREFIX)]
        if len(outcome) != 1:
            raise RuntimeError('No single outcome')
    except Exception:
        connection.rollback()
        raise
    connection.commit() if execute else connection.rollback()
    return outcome[0]


def payer_backfill():
    """The private-file helpers and the guarded admin route (target tuple, system identifier, identity) live there."""
    spec = importlib.util.spec_from_file_location('payer_backfill', Path(__file__).with_name('Backfill-PayerNames.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main(argv=None, admin=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--env', choices=sorted(DATABASES), required=True)
    parser.add_argument('--expect', nargs=3, action='append', metavar=('LOAN', 'AMOUNT', 'DATE'), required=True)
    parser.add_argument('--actor', required=True, help='Created By of the posted rows')
    parser.add_argument('--execute', action='store_true')
    parser.add_argument('--private-dir', help='absolute directory outside the repository for the receipt (with --execute)')
    parser.add_argument('--approval-reference', help='the owner approval (with --execute)')
    parser.add_argument('--backup-reference', help='the verified restorable backup (with --execute in prod)')
    args = parser.parse_args(argv)
    rows, actor, database = expected_rows(args.expect), args.actor.strip(), DATABASES[args.env]
    if not actor:
        parser.error('--actor is empty')
    helpers = payer_backfill()
    admin = admin or (lambda: helpers.admin_connection(args.env))
    summary = {'environment': args.env, 'database': database, 'execute': args.execute, 'expected': len(rows), 'total': sum(r['amount'] for r in rows)}
    if not args.execute:
        with admin() as connection:
            print(json.dumps({**summary, **run(connection, database, rows, actor, False)}))
        return
    approval, backup = (args.approval_reference or '').strip(), (args.backup_reference or '').strip()
    if not args.private_dir or not approval or (args.env == 'prod' and not backup):
        parser.error('--execute needs --private-dir and --approval-reference, and --backup-reference in prod')
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    receipt = helpers.private_dir(args.private_dir, create=True) / f'default-recovery-{args.env}-{stamp}-receipt.json'
    base = {'schemaVersion': 1, 'kind': 'default-recovery-correction-receipt', **summary, 'rows': rows, 'actor': actor, 'note': NOTE, 'identity': helpers.ADMIN_USER,
            'approvalReference': approval, 'backupReference': backup or None, 'startedAt': stamp}
    # Written before the run: an interrupted run leaves a receipt that says to reconcile with the dry run.
    helpers.write_private(receipt, json.dumps({**base, 'status': 'pending-reconciliation', 'instruction': 'Do not repeat. Run the dry run: already_posted means it was committed.'}, indent=1, ensure_ascii=False))
    outcome = None
    try:
        with admin() as connection:
            outcome = run(connection, database, rows, actor, True)
            readback = run(connection, database, rows, actor, False)
    except Exception as error:  # noqa: BLE001  (reported by class and first line; never blindly repeated)
        # A refusal by the database rolled everything back; a lost connection or a server shutdown may have hit the commit.
        state = getattr(error, 'sqlstate', None)
        refused = outcome is None and state is not None and state[:2] not in ('08', '57')
        failure = {'status': 'committed-readback-failed' if outcome else 'rolled-back' if refused else 'unknown', 'error': type(error).__name__, 'detail': str(error).split('\n')[0][:200]}
        if outcome or refused:
            receipt.write_text(json.dumps({**base, **failure, 'outcome': outcome}, indent=1, ensure_ascii=False), encoding='utf-8')
        raise SystemExit(json.dumps({**summary, **failure})) from None
    receipt.write_text(json.dumps({**base, 'status': outcome['status'], 'outcome': outcome, 'readback': readback}, indent=1, ensure_ascii=False), encoding='utf-8')
    print(json.dumps({**summary, **outcome, 'readback': readback['status']}))


if __name__ == '__main__':
    main()
