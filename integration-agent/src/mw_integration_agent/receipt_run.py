"""Receipt-only orchestration. No AppSheet or PostgreSQL mutation clients."""
import json
from decimal import Decimal,InvalidOperation
from functools import partial
from .state import connect as state_connect
from pathlib import Path

from .config import ConfigurationError,cutoff_ts,load_controls
from .graph_email import GraphEmail,EmailRejected
from .instagram import Instagram
from .receipt_image import download,extract,second_read
from .receipt_journal import ReceiptJournal
from .receipt_master import masters
from .receipt_people import service_names
from .receipt_identity import TWIN_RECHECK,PayerHeld,group_twin,provenance as job_provenance,receipt_context,resolve_payer
from .payer_name import best,lines,readable
from .payment_match import check as check_existing_payment
from .receipt_rules import (ReceiptInvalid,SenderUnbound,account_fits,borrower_for,outgoing_transfer,recipients,same_number,summary,
                            two_accounts,validate_receipt,username)
from .statement_delivery import resolve_recipient

# Extraction-class failure ladder per attempt: next run, then 60 s; attempt 3 ends REVIEW.
UNAVAILABLE_RETRY=(0,60,300)
# Archive failures no retry can fix; any other archive error keeps the 300 s deferral.
ARCHIVE_TERMINAL={'RECEIPT_ARCHIVE_REQUIRES_OPERATOR','RECEIPT_SOURCE_MISSING','RECEIPT_SOURCE_CONFLICT','RECEIPT_SPOOL_MISSING'}


def controls(config_path,catalogue_path):
    config,catalogue=load_controls(config_path,catalogue_path)
    if config.get('receipt_payment_api_enabled') and not catalogue['services'].get('shared_receipt_payment_api',{}).get('enabled'):
        raise ConfigurationError('SHARED_RECEIPT_PAYMENT_API_DISABLED')
    if config.get('receipt_archive_enabled') and not catalogue['services'].get('receipt_evidence',{}).get('enabled'):
        raise ConfigurationError('RECEIPT_EVIDENCE_SERVICE_DISABLED')
    if config.get('partner_review_enabled') and not catalogue['services'].get('partner_receipt_review',{}).get('enabled'):
        raise ConfigurationError('PARTNER_REVIEW_SERVICE_DISABLED')
    # R202: the Review page projection runs only while its catalogue service is enabled.
    if config.get('review_app_enabled') and not catalogue['services'].get('review_app',{}).get('enabled'):
        raise ConfigurationError('REVIEW_APP_SERVICE_DISABLED')
    for service in ('receipt_summary','signed_webhook_ingress','database_connectivity',
                    'partner_authentication','instagram_delivery','email_fallback'):
        if not catalogue['services'].get(service,{}).get('enabled'):
            raise ConfigurationError('RECEIPT_SERVICE_DISABLED')
    if config.get('receipt_summary_enabled') is not True:
        raise ConfigurationError('RECEIPT_SUMMARY_DISABLED')
    return config


def conversation_identity(config,sender,api=None):
    """Bind signed sender ID to the account's conversation participant; no profile consent call."""
    sender=str(sender)
    if not sender.isdigit() or sender==str(config['instagram_account_id']):
        raise ReceiptInvalid('IG_SENDER_INVALID')
    api=api or Instagram(config)
    bindings=set();seen=set();after=None
    for _ in range(100):
        query={'platform':'instagram','fields':'id,participants','limit':100}
        if after:
            query['after']=after
        page=api.request(config['instagram_account_id']+'/conversations',query)
        if not isinstance(page.get('data'),list):
            raise ConfigurationError('IG_CONVERSATION_DIRECTORY_UNAVAILABLE')
        for conversation in page['data']:
            peers=conversation.get('participants',{})
            if peers.get('paging',{}).get('next') or not isinstance(peers.get('data'),list):
                raise ConfigurationError('IG_PARTICIPANTS_INCOMPLETE')
            for peer in peers['data']:
                identifier=str(peer.get('id') or '')
                name=username(peer.get('username'))
                if identifier.isdigit() and name:
                    bindings.add((identifier,name))
        paging=page.get('paging',{})
        if not paging.get('next'):
            break
        after=paging.get('cursors',{}).get('after')
        if not after or after in seen:
            raise ConfigurationError('IG_CONVERSATION_PAGINATION_INCOMPLETE')
        seen.add(after)
    else:
        raise ConfigurationError('IG_CONVERSATION_PAGINATION_LIMIT')
    names={name for identifier,name in bindings if identifier==sender}
    # R151: no binding at all (the id left every participants list) is told apart from a conflicting one.
    if not names:raise SenderUnbound(name for _,name in bindings)
    if len(names)!=1:
        raise ReceiptInvalid('IG_CONVERSATION_IDENTITY_AMBIGUOUS')
    name=names.pop()
    if {identifier for identifier,n in bindings if n==name}!={sender}:
        raise ReceiptInvalid('IG_CONVERSATION_IDENTITY_AMBIGUOUS')
    return {'id':sender,'username':name}


class Directory:
    """One conversation-directory read per run for sender identity and notice recipients.
    Only successful pages are kept; the readers' fail-closed checks run unchanged on them."""
    def __init__(self,config,api=None):
        self.config=config;self.api=api;self.pages={}

    def request(self,path,query):
        self.api=self.api or Instagram(self.config)
        if path!=self.config['instagram_account_id']+'/conversations':
            return self.api.request(path,query)  # profile lookups stay live
        key=json.dumps(query,sort_keys=True)
        if key not in self.pages:self.pages[key]=self.api.request(path,query)
        return self.pages[key]

    def identity(self,config,sender):return conversation_identity(config,sender,self)

    def recipient(self,api,partner):return resolve_recipient(self,partner)


def archive_state(journal,job_id):
    try:row=journal.db.execute('SELECT archive_state FROM receipt_assets WHERE job_id=?',(job_id,)).fetchone()
    except Exception:return None
    return row and row['archive_state']


def images(journal,config_path,catalogue_path,directory,budget,clock=None):
    """Pending images oldest first until none is left or the budget is spent (one image may overrun).
    A job tried in this run is not picked again, even when its retry is due at once."""
    import time
    clock=clock or time.monotonic;deadline=clock()+budget;seen=[]
    while clock()<deadline:
        batch=journal.pending(seen)
        if not batch:return
        job=batch[0];seen.append(job['id'])
        config=controls(config_path,catalogue_path)
        try:
            master=masters(config)
        except Exception:
            # A dependency outage before extraction must not spend image
            # attempts or discard source evidence. Let later intake run.
            with journal.db:
                journal.db.execute('UPDATE receipt_jobs SET retry_after=?,detail=? WHERE id=?',
                    (time.time()+300,SENT_AS_FILE if job['detail']==SENT_AS_FILE else 'RECEIPT_MASTER_UNAVAILABLE',job['id']))
            continue
        process(job,journal,config,master,identity_reader=directory.identity)


OUTGOING='OUTGOING_TRANSFER'
SENT_AS_FILE='RECEIPT_SENT_AS_FILE'


ACCOUNTS_UNREADABLE='ACCOUNTS_UNREADABLE'
OWN_ACCOUNT_SENDER='OWN_ACCOUNT_SENDER'


def short_on(config):return config.get('receipt_short_account_mask_enabled') is True


def sides_on(config,value):
    """R235: the from and to accounts were asked for (the switch is on and this reading has both fields; a reading saved
    before the switch keeps the earlier rules)."""
    return config.get('receipt_two_accounts_enabled') is True and 'from_account' in value and 'to_account' in value


def recipient_only(config,value):
    """The reading as validate_receipt gets it: only the to account can be the receiving account. Without a readable one,
    every printed number but the sender's (reached only for a slip whose borrower a Reviewer named)."""
    if not sides_on(config,value):return value
    sender,recipient=two_accounts(value,short=short_on(config))
    numbers=value.get('account_numbers')
    if recipient:numbers=[recipient]
    elif sender and isinstance(numbers,list):numbers=[n for n in numbers if not same_number(n,sender)]
    return {**value,'account_numbers':numbers}


def accounts_doubt(config,value,master):
    """R235: why the two accounts do not settle the slip's direction, or None: one is missing, or the sender's fits an account
    of ours and the slip is not certainly our own transfer (a borrower's masked number can look like ours)."""
    short=short_on(config);sender,recipient=two_accounts(value,short=short)
    if not (sender and recipient):return ACCOUNTS_UNREADABLE
    if any(a['active'] is True and account_fits(sender,a,short=short) for a in master['accounts']) and not outgoing(config,value,master):
        return OWN_ACCOUNT_SENDER
    return None


def same_slip(first,again):
    """Both readings show one completed transfer: equal date, amount and bank reference."""
    def facts(value):
        return (value.get('is_payment_receipt'),value.get('transfer_successful'),value.get('date'),
                Decimal(str(value.get('amount')).replace(',','')),''.join(c for c in str(value.get('reference')).upper() if c.isalnum()))
    try:return facts(first)==facts(again)
    except InvalidOperation:return False


def other_name(first,second):
    """True when the first reading shows a readable name that is not, even nearly, the second one."""
    return readable(first) and best(lines(second),first) is None


def accounts_again(config,job,value,master,provenance,save,second,last=True):
    """R235 (owner, 22 December 2026: "re-process the slip with a higher resolution. only when the 2nd round still missing
    info ... ask me"): one second reading when accounts_doubt finds one. It fills a missing side only when it is the same
    slip and contradicts no side the first reading had. Returns the reading to use and the doubt that is left. The reading is
    kept (accounts_read), so read_again uses its payer name instead of a third reading, and a restart never repeats it. A reading the provider could
    not give is tried again with the job's own retries; on the `last` attempt the doubt goes to the Reviewer."""
    doubt=accounts_doubt(config,value,master)
    if doubt is None:return value,None
    if not provenance.get('accounts_read'):
        provenance['accounts_read']={'state':'started'};save()
        try:provenance['accounts_read']={'state':'read','reading':dict(second(config,job['image']))}
        except Exception:
            if not last:
                del provenance['accounts_read'];save();raise
            provenance['accounts_read']={'state':'unavailable'}
        save()
    again=provenance['accounts_read'].get('reading')
    if not again or not same_slip(value,again):return value,doubt
    short=short_on(config);first,fresh=two_accounts(value,short=short),two_accounts(again,short=short)
    if any(a and b and not same_number(a,b) for a,b in zip(first,fresh)):return value,doubt
    sender,recipient=(a or b for a,b in zip(first,fresh))
    merged={**value,'from_account':sender,'to_account':recipient}
    if sender and recipient:merged['account_numbers']=[sender,recipient]
    # The second name counts here only to show our own transfer, and only when the first was unreadable or close to it: a slip
    # that first showed somebody else's name is never ignored on the second reading alone.
    named={**merged,'payer_name':again.get('payer_name')}
    if outgoing(config,named,master) and not other_name(value.get('payer_name'),again.get('payer_name')):merged=named
    return merged,accounts_doubt(config,merged,master)


def outgoing(config,value,master):
    """R177: with receipt_outgoing_ignore_enabled on, True when the slip is certainly a transfer sent from one of our cash
    accounts by its holder (receipt_rules.outgoing_transfer). Any doubt or fault is False: the slip is processed."""
    try:
        if config.get('receipt_outgoing_ignore_enabled') is not True:return False
        if sides_on(config,value):
            sender,recipient=two_accounts(value,short=short_on(config))
            if not (sender and recipient):return False
            value={**value,'account_numbers':[sender,recipient]}
        return outgoing_transfer(value,master['accounts'],config.get('receipt_outgoing_senders'),
                                 short=config.get('receipt_short_account_mask_enabled') is True)
    except Exception:
        return False


def read_again(journal,config,job,value,receipt,master,context,held,provenance,save,second):
    """R234 (owner, 22 December 2026: "there's a chance the borrower's name was read wrongly in the first try"): one careful
    second reading of a slip whose payer name is unreadable or fits no borrower. It is never told any name. Its name is used
    only when date, amount, reference and receiving account equal the first reading and the name fully matches exactly one
    borrower: then (borrower, payer lines, step), and the slip goes on as usual. OUTGOING when the name now shows our own
    transfer. None keeps the hold, which shows both names. Written down before the call, so a slip is read twice at most."""
    if (config.get('receipt_second_read_enabled') is not True or not held.unmatched or not context['active']
            or provenance.get('second_read')):return None
    # R235: a slip already read twice for its accounts is not read a third time; that reading's name is used, if there is one.
    earlier=provenance.get('accounts_read')
    if earlier:
        if not earlier.get('reading'):return None
        second=lambda *_:earlier['reading']
    # The same picture sent to two chats is one slip: when the other copy had its second reading, this one keeps its hold.
    if not earlier and any((json.loads(row[0] or '{}') or {}).get('second_read') for row in journal.db.execute(
            'SELECT result FROM receipt_jobs WHERE image_hash=? AND id<>?',(job['image_hash'],job['id'])).fetchall()):return None
    provenance['second_read']={'state':'started'};save(payer_candidates=held.candidates)
    short=config.get('receipt_short_account_mask_enabled') is True
    try:
        again=second(config,job['image'])
        name=str(again.get('payer_name') or '')
        provenance['second_read']={'state':'differs','payer_name':name}
        checked=validate_receipt(recipient_only(config,again),master['accounts'],short=short)
        same=all(checked[key]==receipt[key] for key in ('date','amount','reference','account_id'))
    except ReceiptInvalid:same=False
    except Exception:
        # The second reading is a help, never a need: any failure leaves the first reading's hold as it was.
        provenance['second_read']={'state':'unavailable'};same=False
    if same and name:
        provenance['second_read']['state']='agreed'
        merged={**value,'payer_name':name}
        if outgoing(config,merged,master):save(payer_candidates=held.candidates);return OUTGOING
        try:found=resolve_payer(context,merged,receipt,master,exact=True)
        except PayerHeld as still:found=None;held.candidates=still.candidates or held.candidates
        if found:
            provenance['second_read']['state']='used';receipt['payer_name']=name
            save();return found
    save(payer_candidates=held.candidates);return None


def process(job,journal,config,master,fetch=download,extractor=None,identity_reader=conversation_identity,second=None):
    from .receipt_archive import Archive,required
    # R242: both audited readings carry this slip's job id.
    extractor=extractor or partial(extract,job_id=job['id']);second=second or partial(second_read,job_id=job['id'])
    if job.get('detail')==SENT_AS_FILE:
        # R234: a file by direct message is never read. Our own accounts' files are nothing; every other one is shown.
        try:own=username(identity_reader(config,job['sender_id']).get('username')) in service_names(config)
        except Exception:own=False
        journal.mark(job['id'],'IGNORED' if own else 'REVIEW','' if own else SENT_AS_FILE);return
    archive=None
    if required(config,job):
        try:
            archive=Archive(config,journal)
            data,digest=archive.capture(job)
            journal.image(job['id'],data,digest)
            job.update(image=data,image_hash=digest)
        except Exception as exc:
            if isinstance(exc,ConfigurationError) and str(exc) in ARCHIVE_TERMINAL or archive_state(journal,job['id']) in (
                    'SOURCE_UNAVAILABLE','INTEGRITY_CONFLICT'):
                journal.mark(job['id'],'REVIEW','RECEIPT_ARCHIVE_UNAVAILABLE');return
            # Archive outages never spend extraction attempts or clear source URLs.
            import time
            with journal.db:
                journal.db.execute('UPDATE receipt_jobs SET retry_after=?,detail=? WHERE id=?',
                    (time.time()+300,'RECEIPT_ARCHIVE_PENDING',job['id']))
            return
    # Persist the attempt before external work so repeated crashes cannot retry forever.
    attempt=job['attempts']+1
    if attempt>3:
        journal.mark(job['id'],'REVIEW','RECEIPT_RETRY_LIMIT');return
    journal.retry(job['id'],attempt,'RECEIPT_PROCESSING_STARTED',terminal=False)
    try:
        # R095: the sender context is resolved before extraction; C4/C5 have no borrower until the payer name.
        context=receipt_context(config,job,journal,master,identity_reader)
        borrower=context['borrower']
        if job['image'] is None:
            data,digest=fetch(job['url'])
            journal.image(job['id'],data,digest)
            job.update(image=data,image_hash=digest)
        # R227 B3: a forwarder DM yields to its group copy (receipt_identity.group_twin); waiting spends no attempt.
        if context['kind']=='forwarder_dm':
            import time
            twin=group_twin(config,journal,job,time.time())
            if twin=='WAIT':
                with journal.db:
                    journal.db.execute('UPDATE receipt_jobs SET attempts=?,retry_after=?,detail=? WHERE id=?',
                        (job['attempts'],time.time()+TWIN_RECHECK,'RECEIPT_GROUP_TWIN_WAIT',job['id']))
                return
            if twin=='DUPLICATE':
                journal.mark(job['id'],'DUPLICATE','RECEIPT_GROUP_TWIN'); return
        if journal.duplicate(job['image_hash']):
            journal.mark(job['id'],'DUPLICATE','RECEIPT_ALREADY_PROCESSED'); return
        saved=json.loads(job.get('result') or '{}')
        value=saved.get('extraction') or extractor(config,job['image'])
        if archive:archive.classify(job['id'],value)
        provenance=job_provenance(job);provenance.update(context.get('flags') or {})
        def save(**extra):
            with journal.db:
                journal.db.execute('UPDATE receipt_jobs SET result=? WHERE id=?',(json.dumps({'extraction':value,'borrower':borrower,**provenance,**extra}),job['id']))
        save()
        doubt=None
        if (sides_on(config,value) and value.get('is_payment_receipt') is True and value.get('transfer_successful') is True
                and context['kind']!='designated'):
            value,doubt=accounts_again(config,job,value,master,provenance,save,second,last=attempt>=3);save()
        # R177: our own outgoing transfer is no incoming payment: IGNORED before validation, so no hold, request or reply.
        if outgoing(config,value,master):
            journal.mark(job['id'],'IGNORED',OUTGOING);return
        if doubt:raise ReceiptInvalid(doubt)
        receipt=validate_receipt(recipient_only(config,value),master['accounts'],short=short_on(config))
        try:
            from .review_proposal import facts as proposal_facts
            borrower,payer_lines,step=resolve_payer(context,value,receipt,master,facts=lambda borrower_id:proposal_facts(config,borrower_id),
                                                    hints=provenance.get('hint_texts'))
        except PayerHeld as held:
            # Weak context only: the hold names the candidates the reviewer can choose from in the app.
            save(payer_candidates=held.candidates)
            found=read_again(journal,config,job,value,receipt,master,context,held,provenance,save,second)
            if found is None:raise
            if found==OUTGOING:
                journal.mark(job['id'],'IGNORED',OUTGOING);return
            borrower,payer_lines,step=found
        if context['borrower'] is None:
            provenance.update(payer_borrower_id=borrower['id'],payer_step=step);save()
        if context['kind']=='designated' and context.get('fill') is True and payer_lines is None:
            # R179: a designated slip's name that is not learned says why in the audit (never the name itself).
            from .hold_reply import audit_not_learned
            from .receipt_identity import designated_learning
            audit_not_learned(config,job['id'],borrower['id'],designated_learning(borrower,value.get('payer_name') or '',master,context.get('holders',()))[1])
        # The payer-lines change the posting command carries (guarded by the value read here), or None.
        receipt['payer_lines']=payer_lines
        # The fresh reference check distinguishes posted matches from conflicting/error rows.
        check_existing_payment(config,receipt,borrower)
        journal.accept(job,{'receipt':receipt,'borrower':borrower,**provenance},[])
    except ReceiptInvalid as exc:
        if str(exc)=='PAYMENT_ALREADY_RECORDED':
            journal.mark(job['id'],'DUPLICATE',str(exc));return
        ignored=str(exc) in ('NOT_PAYMENT_RECEIPT','BORROWER_NOT_UNIQUELY_ENABLED')
        journal.mark(job['id'],'IGNORED' if ignored else 'REVIEW',str(exc))
    except Exception:
        # Fixed safe error codes only; do not persist provider responses or signed URLs in detail.
        journal.retry(job['id'],attempt,'RECEIPT_PROCESSING_UNAVAILABLE',delay=UNAVAILABLE_RETRY[attempt-1])


def dispatch(email,journal,config,master,sender=None,identity_reader=conversation_identity):
    try:
        result=json.loads(email['result']); destination=json.loads(email['payload'])
        borrower=borrower_for(identity_reader(config,email['sender_id']),master['borrowers'])
        if borrower['id']!=result['borrower']['id']:
            raise ReceiptInvalid('BORROWER_MAPPING_CHANGED')
        current={p['email']:p for p in recipients(master['partners'])}.get(destination['email'])
        if current!=destination:
            raise ReceiptInvalid('PARTNER_DELIVERY_CHANGED')
        if not any(a['id']==result['receipt']['account_id'] and a['active'] is True for a in master['accounts']):
            raise ReceiptInvalid('CASH_ACCOUNT_CHANGED')
        subject,body=summary(result['receipt'],borrower,destination['languages'])
    except ReceiptInvalid as exc:
        journal.finish_email(email['id'],'REVIEW',str(exc)); return
    if not journal.begin_email(email['id']):
        return
    try:
        (sender or GraphEmail(config)).send(destination['email'],subject,body,[],email['id'])
    except EmailRejected:
        journal.finish_email(email['id'],'REJECTED','EMAIL_DEFINITELY_NOT_ACCEPTED')
    except Exception:
        journal.finish_email(email['id'],'UNKNOWN','EMAIL_ACCEPTANCE_UNCERTAIN')
    else:
        journal.finish_email(email['id'],'SENT')


def run(config_path,catalogue_path):
    import fcntl
    config=controls(config_path,catalogue_path)
    root=Path(config['state_directory']); root.mkdir(parents=True,exist_ok=True)
    with (root/'receipt-worker.lock').open('a') as lock:
        try:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            return {'status':'already_running'}
        journal=ReceiptJournal(root/'receipt-processing.db', config=config)
        directory=Directory(config)
        try:
            ingress=state_connect(root/'instagram-ingress.db',config,readonly=True)
            pass  # row format supplied by state adapter
            try:
                journal.ingest(ingress,cutoff_ts(config,'receipt_activation_cutoff'))
            finally:
                ingress.close()
            budget=config.get('receipt_cycle_image_budget_seconds',60)
            def image_phase():images(journal,config_path,catalogue_path,directory,budget)
            from .partner_notice import NoticeJournal,receipt_notice
            if config.get('partner_review_enabled'):
                from .review_cycle import cycle
                # Approvals and their notices first; images after, under the time budget.
                result=cycle(config,journal,directory.identity,directory.recipient,images=image_phase)
                if config.get('receipt_archive_enabled'):
                    from .receipt_projection import reconcile
                    result['receipt_evidence']=reconcile(config,journal)
                return result
            image_phase()
            # Supersede definitely unsent legacy direct-email work. SENT/UNKNOWN history stays intact.
            with journal.db:
                journal.db.execute("UPDATE receipt_emails SET status='SUPERSEDED' WHERE status IN ('PENDING','REJECTED')")
            notices=NoticeJournal(root/'partner-notices.db', config=config)
            try:
                config=controls(config_path,catalogue_path)
                if not config.get('partner_notice_cutoff'):raise ConfigurationError('PARTNER_NOTICE_CUTOFF_REQUIRED')
                jobs=journal.db.execute("SELECT * FROM receipt_jobs WHERE status='VALIDATED' AND created_at>=?",
                    (cutoff_ts(config,'partner_notice_cutoff'),)).fetchall()
                for job in jobs:
                    result=json.loads(job['result']);live=masters(config)
                    borrower=borrower_for(directory.identity(config,job['sender_id']),live['borrowers'])
                    try:check_existing_payment(config,result['receipt'],borrower)
                    except ReceiptInvalid as exc:
                        journal.mark(job['id'],'DUPLICATE' if str(exc)=='PAYMENT_ALREADY_RECORDED' else 'REVIEW',str(exc));continue
                    if borrower['id']!=result['borrower']['id']:continue
                    if not any(a['id']==result['receipt']['account_id'] and a['active'] is True for a in live['accounts']):continue
                    for partner in live['partners']:
                        subject,body=receipt_notice(result['receipt'],borrower,partner['language'])
                        notices.reserve('receipt:'+job['id'],partner,subject,body)
                    with journal.db:
                        journal.db.execute("UPDATE receipt_jobs SET status='NOTICE_QUEUED' WHERE id=? AND status='VALIDATED'",(job['id'],))
                for notice in notices.due():
                    config=controls(config_path,catalogue_path)
                    live=masters(config)
                    job=journal.db.execute('SELECT * FROM receipt_jobs WHERE id=?',(notice['event_key'].removeprefix('receipt:'),)).fetchone()
                    try:
                        if not job:raise ReceiptInvalid('RECEIPT_MISSING')
                        result=json.loads(job['result'])
                        borrower=borrower_for(directory.identity(config,job['sender_id']),live['borrowers'])
                        check_existing_payment(config,result['receipt'],borrower)
                        if borrower['id']!=result['borrower']['id']:raise ReceiptInvalid('BORROWER_MAPPING_CHANGED')
                        if not any(a['id']==result['receipt']['account_id'] and a['active'] is True for a in live['accounts']):
                            raise ReceiptInvalid('CASH_ACCOUNT_CHANGED')
                    except ReceiptInvalid:
                        with notices.db:notices.db.execute("UPDATE partner_notices SET ig_status='REVIEW',detail='RECEIPT_MASTER_CHANGED' WHERE id=?",(notice['id'],))
                        continue
                    notices.dispatch(notice,config,live['partners'],resolver=directory.recipient)
            finally:notices.close()
            return journal.counts()
        finally:
            journal.close()
