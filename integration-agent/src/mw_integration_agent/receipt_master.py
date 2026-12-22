"""Fixed SELECT-only receipt masters. Row contents stay in private memory/state.

R095: "Communication Name" is the borrower's payer name (the sender name printed on their slips).
R146: "Ref Referrer" (the referring borrower's Row ID) excludes a group's referrer from that group's chat summary.
R175: "Partner Name" names the Reviewer on a rejected result, as its own map (partner_names); the partners rows are compared
by equality (review notices, reply authorization), so they keep their fields. cash_statement already reads the column.
R234: with receipt_people_rules_enabled every borrower also carries `linked`, the usernames of the borrower's linked
Instagram accounts (public.borrower_ig_accounts; V173 grants the four columns read). Without the switch the table is not read.
"""
from .audit import reference
from .cash_statement import read_query

MASTERS_SQL = '''SELECT json_build_object(
      'borrowers',(SELECT coalesce(json_agg(t),'[]'::json) FROM (
        SELECT "Row ID" id,"Instagram Username" username,"AI Collection Enabled" enabled,
        coalesce("Description","Borrower Name",'') name_en,
        coalesce("Borrower Name","Description",'') name_th,
        "Communication Name" payer,"Ref Referrer" referrer FROM public."Borrowers") t),
      'accounts',(SELECT coalesce(json_agg(t),'[]'::json) FROM (
        SELECT "Row ID" id,"Account Label" label,"Active" active,
        "Account Number" number,"Alternative Account Number" alternative FROM public."Cash Accounts") t),
      'reviewer_ids',(SELECT coalesce(json_agg("Row ID"),'[]'::json)
        FROM public."Partners" WHERE "AI Reviewer" IS TRUE),
      'partners',(SELECT coalesce(json_agg(t),'[]'::json) FROM (
        SELECT "Row ID" id,"Email" email,"Language Preference" language,
        "Instagram Username" username,"IG Integration Enabled" enabled FROM public."Partners") t),
      'partner_names',(SELECT coalesce(json_object_agg("Row ID",coalesce("Partner Name",'')),'{}'::json) FROM public."Partners"));'''

LINKED_SQL = MASTERS_SQL.replace('''"Ref Referrer" referrer FROM public."Borrowers") t),''', '''"Ref Referrer" referrer,
        (SELECT coalesce(json_agg(a.username ORDER BY a.position),'[]'::json) FROM public.borrower_ig_accounts a
          WHERE a.borrower_id="Borrowers"."Row ID" AND a.state='linked') linked FROM public."Borrowers") t),''')


def masters(config):
    # Inside a job this routine reference read is summarised on the cycle's JOB record (digest and
    # row counts) instead of writing its own READ operation tree; elsewhere it stays an audited READ.
    linked = config.get('receipt_people_rules_enabled') is True
    return reference('receipt_masters', read_query, config, LINKED_SQL if linked else MASTERS_SQL)
