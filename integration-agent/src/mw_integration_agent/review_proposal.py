"""Build a fixed payment proposal from current balances, never an AI command.

R112 (Pay Forward Release 3): with `pay_forward_options_enabled` (default off, fail closed) a slip dated today above
what is due, or with nothing due, that is not a loan payoff becomes 'Pay forward options': the numbers come from the
server's own plan function (pwa_pay_forward_plan_v1, read only) and the proposal keeps planSha256, the hash of the plans
it shows, so a changed plan is detected before anything posts. With the switch off the proposal is today's
'Overpayment review' hold.

R128 (owner, 5 November 2026: close the loan through IG): with `loan_close_execution_enabled` (default off, fail closed) a
slip that is a loan payoff asks the Reviewer to approve the Loan Close. The proposal keeps the server's quote
(proposal['close']: planHash, sourceVersion, amount, parts, rebate path) and only when the quote equals the slip amount and
is for the slip's date (today); otherwise, or with the switch off, it is today's manual Loan Close proposal.

R181 (owner, 21 November 2026: "loan closure option should be given"): with `loan_settle_options_enabled` (default off;
needs the pay-forward switch) the options request also offers numbered close choices (code 4): one or several of the
borrower's loans closed by the slip, from the server plan's settle entries (one payment, agent command schemaVersion 11),
each confirmed by its own plan read and the loan's Loan Close quote; never automatic. plan() is unchanged.
R238 (owner, 23 December 2026: "Build the tie fix"): a slip that equals the payoff of several loans asks which one to close
through the same choices, instead of the LOAN_CLOSE_AMBIGUOUS hold; the hold stays when a tied loan cannot be offered.

R177 (owner, 20 November 2026: auto-post arrears, exact total and partial): with `receipt_arrears_auto_enabled` (default
off, fail closed) a slip above the latest charge day's total but not above every unpaid charge dated on or before the slip
date is 'Lump Sum' (the database allocates newest charge first) instead of 'Overpayment review', unless it is an exact loan
payoff (Loan Close, a tie of payoffs and MULTIPLE_TODAY_CHARGES unchanged). Every plan() caller that may post passes
`arrears=arrears_enabled(config)`; the proposal shape is unchanged."""
import hashlib
import json
from datetime import date,datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from .cash_statement import read_query
from .receipt_rules import BANGKOK,ReceiptInvalid


def loan_display_key(name, description, principal, loan_date, rate):
    """Native receiving label: payment-command/draft.mjs paymentLoanDisplayKey."""
    borrower = (name if isinstance(name, str) else '') + ' - ' + (description if isinstance(description, str) else '')
    try:
        if principal is None:
            amount = ''
        else:
            number = Decimal(str(principal))
            if not number.is_finite() or abs(number) > 9007199254740991:
                raise ValueError()
            rounded = abs(number).quantize(Decimal('1'), rounding=ROUND_HALF_UP)
            amount = ('-' if number.is_signed() else '') + '฿' + format(rounded, ',.0f')
        day = '' if loan_date is None else date.fromisoformat(loan_date).strftime('%d/%m')
        if loan_date is not None and date.fromisoformat(loan_date).isoformat() != loan_date:
            raise ValueError()
    except (ValueError, TypeError, InvalidOperation):
        raise ReceiptInvalid('LOAN_KEY_UNAVAILABLE') from None
    return borrower + '-' + amount + '-' + day + '-' + ('Unavailable' if rate is None else str(rate) + '%')


def facts(config,borrower_id):
    key="'"+str(borrower_id).replace("'","''")+"'"
    result=read_query(config,'''SELECT json_build_object(
      'loans',(SELECT coalesce(json_agg(t),'[]'::json) FROM (
       SELECT l."Row ID" id,l."Loan Status" status,l."Loan Type" type,l."Auto Charge Enabled" auto,
        l."Outstanding Principal"::text principal,l."Current Daily Interest"::numeric::text daily,
        l."Loan Date"::text date,b."Row ID" label_borrower_id,b."Borrower Name" label_name,b."Description" label_description,
        l."Principal Amount"::numeric::text label_principal,l."Original Daily Interest Rate"::text label_rate
       FROM public."Loans" l LEFT JOIN public."Borrowers" b ON b."Row ID"=l."Ref Borrowers"
       WHERE l."Ref Borrowers"='''+key+''' ORDER BY l."Row ID") t),
      'charges',(SELECT coalesce(json_agg(t),'[]'::json) FROM (
       SELECT c."Row ID" id,c."Ref Loans" loan,c."Charge Date"::text date,
        c."Principal Remaining"::text principal,c."Interest Remaining"::text interest,c."Late Charge Remaining"::text late
       FROM public."Charges" c JOIN public."Loans" l ON l."Row ID"=c."Ref Loans"
       WHERE l."Ref Borrowers"='''+key+''' ORDER BY c."Row ID") t));''')
    for loan in result['loans']:
        if loan.pop('label_borrower_id') != str(borrower_id):raise ReceiptInvalid('LOAN_KEY_UNAVAILABLE')
        loan['loan_key']=loan_display_key(loan.pop('label_name'),loan.pop('label_description'),
                                         loan.pop('label_principal'),loan['date'],loan.pop('label_rate'))
    return result


def owed(c):
    """R118: what a charge still asks for: principal, interest and late charge (late 0 in facts before V132)."""
    return Decimal(c['principal'])+Decimal(c['interest'])+Decimal(c.get('late') or 0)


def due_charges(current,day):
    """Charges owed on `day`: charge date not after it and something left to pay."""
    return [c for c in current['charges'] if c['date']<=day and owed(c)>0]


def fits(receipt,borrower,current):
    """The receipt amount exactly equals one due charge's total or interest, all due charges, or this borrower's
    Loan Close payoff (R095 weak-context narrowing)."""
    amount=Decimal(receipt['amount']);due=due_charges(current,receipt['date'])
    if any(owed(c)==amount or Decimal(c['interest'])==amount for c in due):return True
    if due and sum((owed(c) for c in due),Decimal(0))==amount:return True
    try:return plan(receipt,borrower,current)['action']=='Loan Close'
    except (ReceiptInvalid,KeyError,InvalidOperation,ValueError):return False


def unlabelled(current):
    """Balance facts without display labels; a label-only change is not a facts change."""
    try:return {**current,'loans':[{k:v for k,v in loan.items() if k!='loan_key'} for loan in current['loans']]}
    except (KeyError,TypeError,AttributeError):return current


def same_posting_outcome(saved, fresh, automatic):
    """Owner rule (20 Oct 2026): an approval survives a charge/loan edit while the receipt,
    borrower and consequence (post the full amount as Lump Sum) are unchanged. Never raises."""
    def full(proposal):
        return proposal.get('action')=='Lump Sum' or (not automatic and review_posts_overpayment(proposal))
    try:
        if review_posts_close(saved) or review_posts_close(fresh):
            # R128: an approved close keeps its approval only for the same slip, borrower and loan and the same server plan.
            return (not automatic and review_posts_close(saved) and review_posts_close(fresh) and saved['receipt']==fresh['receipt']
                    and saved['borrower']['id']==fresh['borrower']['id'] and saved.get('loan_id')==fresh.get('loan_id')
                    and saved['close']['planHash']==fresh['close']['planHash'])
        if saved.get('action')==OPTIONS or fresh.get('action')==OPTIONS:
            # R112: the options keep their approval only while the server's plans are unchanged.
            return (not automatic and saved['receipt']==fresh['receipt'] and saved['borrower']['id']==fresh['borrower']['id']
                    and saved.get('action')==fresh.get('action')==OPTIONS
                    and saved['options']['planSha256']==fresh['options']['planSha256'])
        return (saved['receipt']==fresh['receipt'] and saved['borrower']['id']==fresh['borrower']['id']
                and full(saved) and full(fresh))
    except (KeyError, TypeError, AttributeError):
        return False


OPTIONS='Pay forward options'
LOAN_CLOSE_CHANGED='LOAN_CLOSE_QUOTE_CHANGED'
# R128 (Chase): no quote at execution (404: the loan is not found or the agent route is off) is not a change of the close.
LOAN_CLOSE_UNAVAILABLE='LOAN_CLOSE_QUOTE_UNAVAILABLE'
# One read-only call of the server's plan; every value goes in as a psql variable.
PLAN_SQL="SELECT public.pwa_pay_forward_plan_v1(:'borrower',:'amount'::numeric,:'day'::date,:'purpose'::jsonb);"
MAX_PRINCIPAL_OPTIONS=5


def arrears_enabled(config):
    """R177: the arrears tier of plan() (receipt_arrears_auto_enabled, default off)."""
    return isinstance(config,dict) and config.get('receipt_arrears_auto_enabled') is True


def arrears_left(proposal):
    """R177 (Echo UX-R177-07): what stays unpaid of the charges dated on or before the slip date after a Lump Sum of the
    slip amount, allocated newest charge day first as the database does: {'amount', 'first', 'last'} (the oldest and newest
    day left with something owed), or None when nothing is left or the facts cannot be read. Never raises."""
    try:
        if proposal.get('action')!='Lump Sum':return None
        receipt=proposal['receipt'];rest=Decimal(receipt['amount'])
        days={}
        for c in proposal['facts']['charges']:
            if c['date']<=receipt['date'] and owed(c)>0:days[c['date']]=days.get(c['date'],Decimal(0))+owed(c)
        left={}
        for day in sorted(days,reverse=True):
            paid=min(rest,days[day]);rest-=paid
            if days[day]-paid>0:left[day]=days[day]-paid
        if not left:return None
        return {'amount':str(sum(left.values(),Decimal(0))),'first':min(left),'last':max(left)}
    except (KeyError,TypeError,AttributeError,InvalidOperation,ValueError):
        return None


def options_enabled(config):
    return isinstance(config,dict) and config.get('pay_forward_options_enabled') is True


def settle_enabled(config):
    """R181: close choices in the options request (loan_settle_options_enabled; it needs the pay-forward switch)."""
    return options_enabled(config) and config.get('loan_settle_options_enabled') is True


# R227 B2 (owner, 20 December 2026): up to five single loans and the choice that closes every loan (codes 4 1 to 4 6).
MAX_CLOSE_CHOICES=6
# R227 B2: the exact-set search covers every settle-able loan up to this many (2^8 sets); the close-all check has no limit.
MAX_EXACT_SEARCH=8
# R227 B2: the command service takes at most 12 codes per Review item (contract.mjs canonicalReviewItems, review_app.check);
# the close choices get what 1, the 2 options, 3 and reject leave.
REVIEW_CODE_LIMIT=12
OPEN_LOAN='ยังไม่ปิดยอด'


def close_choices(config,borrower_id,amount,today,forward,remainder,keys,plans,open_ids=None,cap=MAX_CLOSE_CHOICES):
    """R181: the close choices a slip above what is due offers, at most MAX_CLOSE_CHOICES: every set of settle-able loans
    whose payoff remainders add up to the remainder exactly (nothing left), and each single loan below it with the rest paid
    forward. A loan is settle-able when the plan quotes it (payoffRemainder and settlesWith; a defaulted loan, one with
    several charges today or not daily-interest has none). Each choice is offered only when its own plan read covers
    everything and settles exactly its loans with the quoted plan hashes, and every loan's Loan Close quote is readable
    (its rebate is shown). The reads join `plans`, so planSha256 covers them. Never raises for one choice: it is left out.
    R227 B2 (owner, 20 December 2026; Archie; Bell2's six loans, the slip equal to Closing amount today): the loans are
    no longer cut to the first MAX_PRINCIPAL_OPTIONS. Close all: when every loan option of the plan is quoted, every open
    loan (open_ids, from the facts) is among them, and their payoff remainders add up to the remainder exactly, one choice
    closes them all; it takes a reserved place the cap never trims (and, closing the most loans, is the last line). The
    exact-set search covers every settle-able loan when there are at most MAX_EXACT_SEARCH; the singles are trimmed from
    the end to fit the cap. `cap` (at most MAX_CLOSE_CHOICES) is what the Review item's 12 codes leave: the singles go first;
    with no place at all, close all is left out rather than going over."""
    from itertools import combinations
    from . import receipt_api
    options=sorted((o for o in forward.get('options') or [] if isinstance(o,dict)),key=lambda o:str(o.get('loanId')).encode())
    quoted=[]
    for option in options:
        settles=option.get('settlesWith')
        if option.get('payoffRemainder') in (None,'') or not isinstance(settles,dict) or not settles.get('planHash'):continue
        try:payoff=Decimal(str(option['payoffRemainder']))
        except (InvalidOperation,ValueError):continue
        if payoff>0:quoted.append((str(option['loanId']),payoff,settles))
    loans=[loan for loan in quoted if loan[1]<=remainder]
    ids={loan[0] for loan in quoted}
    close_all=(tuple(quoted) if len(quoted)>=2 and len(quoted)==len(options) and set(open_ids or ())<=ids
               and sum((l[1] for l in quoted),Decimal(0))==remainder else None)
    exact=[group for size in range(len(loans),0,-1) for group in combinations(loans,size)
           if sum((l[1] for l in group),Decimal(0))==remainder and group!=close_all] if len(loans)<=MAX_EXACT_SEARCH else []
    rest=[(loan,) for loan in loans if loan[1]<remainder]
    cap=max(0,min(cap,MAX_CLOSE_CHOICES))
    reserved=[close_all] if close_all and cap>=1 else []
    candidates=(exact+rest)[:cap-len(reserved)]+reserved
    quotes={};choices=[]
    for group in candidates:
        ids=[l[0] for l in group];left=remainder-sum((l[1] for l in group),Decimal(0))
        purpose={'forward':left>0,'principal':[{'loanId':l[0],'amount':str(int(l[1]))} for l in group],'loans':None}
        try:
            read=pay_forward_plan(config,borrower_id,amount,today,purpose)
            entries={str(e.get('loanId')):e for e in read.get('principal') or [] if isinstance(e,dict) and e.get('kind')=='settle'}
            if (read.get('uncovered')!='0' or sorted(str(i) for i in read.get('settles') or [])!=sorted(ids) or set(entries)!=set(ids)
                    or any(b.get('loanId') in ids for b in read.get('blocked') or [])
                    or any(entries[l[0]].get('planHash')!=l[2]['planHash'] for l in group)):continue
            rebates=[]
            for loan_id in ids:
                if loan_id not in quotes:quotes[loan_id]=receipt_api.close_quote(config,loan_id)
                quote=quotes[loan_id]
                if quote.get('planHash')!=entries[loan_id].get('planHash'):raise ValueError('quote changed')
                rebate=quote.get('rebate') if isinstance(quote.get('rebate'),dict) else None
                path=close_rebate_path(rebate)
                if path:
                    offset=rebate.get('offset') if isinstance(rebate.get('offset'),dict) else {}
                    referrer=rebate.get('referrer')
                    rebates.append({'loanId':loan_id,'path':path,'amount':str(rebate['amount']),
                                    'covered':str(offset.get('covered')) if path=='offset' and offset.get('covered') is not None else None,
                                    'referrer':referrer.get('displayName') if isinstance(referrer,dict) else None})
        except Exception:
            continue
        plans['close:'+','.join(ids)]=read
        rows=[r for r in read.get('forward') or [] if isinstance(r,dict)]
        choices.append({'loans':[{'loanId':l[0],'loanKey':keys.get(l[0]),'payoffRemainder':str(int(l[1])),'payoff':str(l[2].get('payoff')),
                                  'planHash':l[2]['planHash']} for l in group],
                        'forward':left>0,'rest':str(int(left)),
                        'restSpan':{'first':rows[0].get('chargeDate'),'last':rows[-1].get('chargeDate')} if left>0 and rows else None,
                        'rebates':rebates})
    # UX-R181-03: one line per single loan first, the line that closes several loans last.
    return sorted(choices,key=lambda c:(len(c['loans']),[str(l['loanId']).encode() for l in c['loans']]))


def pay_forward_plan(config,borrower_id,amount,day,purpose):
    """The server's plan for one purpose {forward, principal:[{loanId, amount}], loans: None}."""
    value=read_query(config,PLAN_SQL,{'borrower':str(borrower_id),'amount':str(amount),'day':day,
                                      'purpose':json.dumps(purpose,separators=(',',':'),sort_keys=True)})
    if not isinstance(value,dict):raise ReceiptInvalid('PAY_FORWARD_PLAN_UNAVAILABLE')
    return value


def plan_digest(plans):
    return hashlib.sha256(json.dumps(plans,sort_keys=True,separators=(',',':'),ensure_ascii=False,default=str).encode()).hexdigest()


def pay_forward_options(config,receipt,borrower_id,current,today):
    """The choices a slip above what is due offers, from the server's plans, or None when none can be offered.
    1 pay forward: the forward plan covers the whole remainder; 2 repay principal: per eligible daily-interest loan,
    the remainder after its accrued interest, unless that settles the loan (then Loan Close). The request shows that
    accrued interest as the remainder less the principal amount (R127); 3 is the recheck, which needs no plan. The R112
    split ("3 <amount>") is withdrawn (R127)."""
    amount=str(int(Decimal(receipt['amount'])))
    forward=pay_forward_plan(config,borrower_id,amount,today,{'forward':True,'principal':[],'loans':None})
    plans={'forward':forward}
    keys={l['id']:l.get('loan_key') for l in current.get('loans',[])}
    open_ids={str(l['id']) for l in current.get('loans',[]) if l.get('status')==OPEN_LOAN}
    remainder=Decimal(str(forward.get('remainder','0')))
    if remainder<=0:return None
    principal,blocked=[],[]
    for option in sorted(forward.get('options') or [],key=lambda o:str(o.get('loanId')).encode())[:MAX_PRINCIPAL_OPTIONS]:
        loan=str(option.get('loanId'))
        # R113: a loan only a settle can take, or whose payoff the remainder reaches, settles in the app only (the agent
        # receipt command keeps refusing a settle): the request says "record in the app".
        payoff=option.get('payoffRemainder')
        if option.get('kind') is None:
            if payoff is not None and Decimal(str(payoff))<=remainder:blocked.append({'loanId':loan,'reason':'settles','loanKey':keys.get(loan)})
            continue
        part=remainder-Decimal(str(option.get('accruedInterest','0')))
        if part<=0:blocked.append({'loanId':loan,'reason':'interest'});continue
        purpose={'forward':False,'principal':[{'loanId':loan,'amount':str(int(part))}],'loans':None}
        read=pay_forward_plan(config,borrower_id,amount,today,purpose);plans['principal:'+loan]=read
        entry=(read.get('principal') or [None])[0]
        if loan in (read.get('settles') or []) or any(b.get('loanId')==loan and b.get('reason') in ('needs_gap_interest','exceeds') for b in read.get('blocked') or []):
            blocked.append({'loanId':loan,'reason':'settles','loanKey':keys.get(loan)})
        elif not entry or read.get('uncovered')!='0':
            reasons=[b.get('reason') for b in read.get('blocked') or [] if b.get('loanId')==loan]
            blocked.append({'loanId':loan,'reason':str(reasons[0] if reasons else 'unavailable')})
        else:principal.append({'loanId':loan,'loanKey':keys.get(loan),'amount':str(int(part)),'dailyAfter':str(entry.get('dailyAfter')),
                               'outstandingAfter':str(entry.get('outstandingAfter'))})
    rows=[r for r in forward.get('forward') or [] if isinstance(r,dict)]
    through=max((d for d in (forward.get('paidThrough') or {}).values() if isinstance(d,str)),default=None)
    uncovered=str(forward.get('uncovered','0'))
    offered=uncovered=='0' and bool(rows) and not forward.get('settles')
    forward_line={'first':rows[0].get('chargeDate') if rows else None,'last':rows[-1].get('chargeDate') if rows else None,
                  'through':through,'uncovered':uncovered} if rows or uncovered!='0' else None
    # R181: close choices only with the switch on (the key is absent otherwise, so today's proposals stay byte for byte).
    # R227 B2: within the item's codes: 1 when offered, one per 2 option, 3 and reject.
    others=(1 if forward_offered({'forward':forward_line}) else 0)+len(principal)+2
    close=close_choices(config,borrower_id,amount,today,forward,remainder,keys,plans,open_ids,REVIEW_CODE_LIMIT-others) if settle_enabled(config) else []
    if not offered and not principal and not close:return None
    # R118: the due part's late charge (step 1 pays every due charge in full when there is a remainder), named in the
    # request as "Interest X + Late charge Y"; the key is present only when a late charge is due.
    due_ids=set(forward.get('due') or []);due_lines=[l for l in forward.get('allocations') or [] if isinstance(l,dict) and l.get('chargeId') in due_ids]
    due_late=sum((Decimal(str(l.get('lateCharge') or 0)) for l in due_lines),Decimal(0))
    late_parts={'duePrincipal':str(int(sum((Decimal(str(l.get('principal') or 0)) for l in due_lines),Decimal(0)))),
                'dueInterest':str(int(sum((Decimal(str(l.get('interest') or 0)) for l in due_lines),Decimal(0)))),'dueLate':str(int(due_late))} if due_late>0 else {}
    return {'planSha256':plan_digest(plans),'dueTotal':str(forward.get('dueTotal')),**late_parts,'remainder':str(int(remainder)),
            'forward':forward_line,
            'principal':principal,'blocked':blocked,**({'close':close} if close else {})}


def forward_offered(options):
    forward=options.get('forward')
    return bool(forward) and forward.get('uncovered')=='0' and bool(forward.get('first'))


def close_purpose(choice):
    """R181: the plan purpose of one close choice."""
    return {'forward':bool(choice.get('forward')),'principal':[{'loanId':l['loanId'],'amount':l['payoffRemainder']} for l in choice['loans']],'loans':None}


def closes_each(options,loan_ids):
    """R238: every one of these loans has a choice that closes it alone with the whole remainder (nothing paid forward)."""
    alone={str(c['loans'][0]['loanId']) for c in (options or {}).get('close') or [] if len(c['loans'])==1 and not c.get('forward')}
    return {str(i) for i in loan_ids}<=alone


def chosen_close(options,purpose):
    """R181: the offered close choice whose purpose this is, or None (any other purpose)."""
    if not isinstance(purpose,dict):return None
    return next((c for c in (options or {}).get('close') or [] if close_purpose(c)==purpose),None)


def chosen_purpose(options,choice):
    """{'kind':'forward'|'principal'|'close','loan':n} -> the plan purpose, or None when not offered. R127: no split choice.
    R181: 'close' is code 4 ('4' with one close choice, '4 n' with several)."""
    if choice['kind']=='close':
        close=options.get('close') or []
        index=choice.get('loan')
        if index is None:
            if len(close)!=1:return None
            index=1
        if not 1<=index<=len(close):return None
        return close_purpose(close[index-1])
    principal=options.get('principal') or []
    if choice['kind']=='forward':
        return {'forward':True,'principal':[],'loans':None} if forward_offered(options) else None
    if choice['kind']!='principal':return None
    index=choice.get('loan')
    if index is None:
        if len(principal)!=1:return None
        index=1
    if not 1<=index<=len(principal):return None
    option=principal[index-1]
    return {'forward':False,'principal':[{'loanId':option['loanId'],'amount':option['amount']}],'loans':None}


def chosen_plan(config,proposal,purpose):
    """The server's plan for the chosen purpose now (the command must equal it); refuses a plan that leaves money
    uncovered, settles a loan or drops a requested principal."""
    receipt=proposal['receipt']
    read=pay_forward_plan(config,proposal['borrower']['id'],str(int(Decimal(receipt['amount']))),receipt['date'],purpose)
    close=chosen_close(proposal.get('options'),purpose)
    if close is not None:
        # R181: a close choice: the plan settles exactly the approved loans with the approved quote hashes (every loan's
        # quote is checked again now), covers everything, else the review is stale (recheck with 3).
        entries={str(e.get('loanId')):e for e in read.get('principal') or [] if isinstance(e,dict) and e.get('kind')=='settle'}
        hashes={str(l['loanId']):l['planHash'] for l in close['loans']}
        if (read.get('uncovered')!='0' or sorted(str(i) for i in read.get('settles') or [])!=sorted(hashes) or set(entries)!=set(hashes)
                or any(entries[i].get('planHash')!=h for i,h in hashes.items()) or len(read.get('principal') or [])!=len(purpose['principal'])
                or not read.get('allocations')):raise ReceiptInvalid('PAY_FORWARD_PLAN_CHANGED')
        return read
    if read.get('uncovered')!='0' or read.get('settles') or len(read.get('principal') or [])!=len(purpose['principal']) \
            or not read.get('allocations'):raise ReceiptInvalid('PAY_FORWARD_PLAN_CHANGED')
    return read


def close_enabled(config):
    return isinstance(config,dict) and config.get('loan_close_execution_enabled') is True


def close_rebate_path(rebate):
    """The PWA's default rebate path (LoanClose.tsx): R218 (owner, 15 Dec 2026) every close books the rebate as pending
    to the referrer (expense); an offset is an explicit owner choice made later in the app (Referrers, Pay rebates).
    None when the close creates no rebate."""
    if not isinstance(rebate,dict) or not rebate.get('amount'):return None
    return 'expense'


def close_terms(config,receipt,loan_id):
    """R128: (proposal['close'], quote) from the server's quote of today; the first is None when the quote is not the slip's
    amount on the slip's date. Raises what the quote raises (receipt_api.QuoteRefused when the server refuses one)."""
    from . import receipt_api
    quote=receipt_api.close_quote(config,loan_id)
    if Decimal(quote['amount'])!=Decimal(receipt['amount']) or quote['businessDate']!=receipt['date']:return None,quote
    rebate=quote.get('rebate') if isinstance(quote.get('rebate'),dict) else None
    path=close_rebate_path(rebate)
    offset=rebate.get('offset') if rebate and isinstance(rebate.get('offset'),dict) else {}
    referrer=(rebate or {}).get('referrer')
    return {'planHash':quote['planHash'],'sourceVersion':quote['sourceVersion'],'amount':quote['amount'],'businessDate':quote['businessDate'],
            'principal':quote.get('principalAmount'),'interest':quote.get('interestAmount'),'late':quote.get('lateChargeAmount'),
            'rebatePath':path,'rebateAmount':str(rebate['amount']) if path else None,
            'rebateCovered':str(offset.get('covered')) if path=='offset' and offset.get('covered') is not None else None,
            'referrer':referrer.get('displayName') if isinstance(referrer,dict) else None},quote


def plan(receipt,borrower,current,today=None,config=None,strict=False,arrears=False):
    """strict (R128, execution and the pending-request check of a close): the quote's faults propagate and a quote that no
    longer equals the slip is ReceiptInvalid('LOAN_CLOSE_QUOTE_CHANGED[:<quote amount>]'); otherwise a close without a
    usable quote stays the manual Loan Close proposal. arrears (R177, arrears_enabled): an amount above the latest charge
    day's total but not above every unpaid charge dated on or before the slip date is Lump Sum when it is no payoff.
    R238: a slip equal to the payoff of several loans becomes the options request when it offers to close each of them alone;
    otherwise (switch off, no config, or a tied loan not offered) it is ReceiptInvalid('LOAN_CLOSE_AMBIGUOUS')."""
    today=today or datetime.now(BANGKOK).date().isoformat()
    amount=Decimal(receipt['amount'])
    if amount!=amount.to_integral_value():raise ReceiptInvalid('WHOLE_BAHT_REQUIRED')
    if any(Decimal(c['principal'])<0 or Decimal(c['interest'])<0 or Decimal(c.get('late') or 0)<0 for c in current['charges']):
        raise ReceiptInvalid('BALANCES_REQUIRE_RECONCILIATION')
    tied=[]
    due=sum((owed(c) for c in current['charges'] if c['date']<=receipt['date']),Decimal(0))
    dated=[c for c in current['charges'] if c['date']<=receipt['date'] and owed(c)>0]
    latest_day=max((c['date'] for c in dated),default=None)
    current_amount=sum((owed(c) for c in dated if c['date']==latest_day),Decimal(0))
    # A payment covered by current charges is ordinary, even if it happens to
    # equal a smaller loan's payoff. Principal alone is not a closure signal.
    if amount<=current_amount and amount<=due:action='Lump Sum';loan_id=None
    else:
        closures=[]
        for loan in current['loans']:
            if loan['status']!='ยังไม่ปิดยอด' or loan['type']!='ดอกเบี้ยรายวัน' or loan['auto'] is not True:continue
            charges=[c for c in current['charges'] if c['loan']==loan['id']]
            if not charges or any(c['date']>today for c in charges):continue
            existing_today=[c for c in charges if c['date']==today]
            if len(existing_today)>1:raise ReceiptInvalid('MULTIPLE_TODAY_CHARGES')
            missing_interest=Decimal(0)
            if not existing_today:
                last=max([c['date'] for c in charges]+[loan['date']])
                missing_interest=Decimal(loan['daily'])*max(0,(date.fromisoformat(today)-date.fromisoformat(last)).days)
            # R118: the Loan Close payoff includes every unpaid late charge of the loan.
            total=Decimal(loan['principal'])+sum((Decimal(c['interest'])+Decimal(c.get('late') or 0) for c in charges),Decimal(0))+missing_interest
            if total==amount and receipt['date']==today and Decimal(loan['principal'])>0:closures.append(loan['id'])
        if len(closures)>1:
            if not settle_enabled(config):raise ReceiptInvalid('LOAN_CLOSE_AMBIGUOUS')
            tied=closures;action='Overpayment review';loan_id=None
        elif closures:action='Loan Close';loan_id=closures[0]
        # R177: an exact payoff (above) wins; otherwise arrears up to the total due post as Lump Sum, newest charge first.
        elif arrears and amount<=due:action='Lump Sum';loan_id=None
        else:action='Overpayment review';loan_id=None
    relevant={c['loan'] for c in dated}
    loan_keys=[l['loan_key'] for l in current['loans'] if l.get('loan_key') and (l['id']==loan_id if loan_id else l['id'] in relevant)]
    proposal={'receipt':receipt,'borrower':borrower,'action':action,'loan_id':loan_id,'loan_keys':loan_keys,'facts':current,'planned_on':today}
    # R128: with the switch on, a payoff of today asks to approve the close itself, against the server's quote.
    # The close carries the slip's reference and transfer time (the receipt evidence link checks both); without them it is manual.
    if action=='Loan Close' and close_enabled(config) and receipt['date']==today and str(receipt.get('reference') or '').strip() and receipt.get('time'):
        from . import receipt_api
        try:terms,quote=close_terms(config,receipt,loan_id)
        except receipt_api.QuoteRefused as exc:
            if strict:raise ReceiptInvalid(LOAN_CLOSE_UNAVAILABLE if str(exc)==LOAN_CLOSE_UNAVAILABLE else LOAN_CLOSE_CHANGED) from None
            terms=quote=None
        except Exception:
            if strict:raise
            terms=quote=None
        if terms:proposal['close']=terms
        elif strict:
            # Echo AG-20: the result names the current closing amount when it differs from the slip.
            amount=quote['amount']
            raise ReceiptInvalid(LOAN_CLOSE_CHANGED+(':'+amount if Decimal(amount)!=Decimal(receipt['amount']) else ''))
    # R112: with the switch on, a slip of today above what is due asks which use of the remainder to post.
    if action=='Overpayment review' and options_enabled(config) and receipt['date']==today:
        choices=pay_forward_options(config,receipt,borrower['id'],current,today)
        if choices and (not tied or closes_each(choices,tied)):
            proposal.update(action=OPTIONS,options=choices)
            return proposal
    if tied:raise ReceiptInvalid('LOAN_CLOSE_AMBIGUOUS')
    # R218: an approved Overpayment posts the full amount as Lump Sum only while it is not above every charge dated on or
    # before the slip date; above that the database refuses it ("Payment does not match the current eligible balance",
    # selection_unavailable), so the request asks the Reviewer to record it in the app instead of promising a Lump Sum.
    if action=='Overpayment review' and amount<=due:proposal['approved_allocation_method']='Lump Sum'
    return proposal


def review_posts_overpayment(proposal):
    # Earlier requests explicitly promised manual handling; do not reinterpret their replies.
    return proposal.get('action')=='Overpayment review' and proposal.get('approved_allocation_method')=='Lump Sum'


def review_posts_close(proposal):
    """R128: the Reviewer approves the Loan Close itself. A close proposed before the R128 deploy has no 'close' and stays
    manual, with its own wording (Echo AG-18)."""
    return proposal.get('action')=='Loan Close' and isinstance(proposal.get('close'),dict)
