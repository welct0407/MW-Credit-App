"""R202: the Review page. The agent's open review requests and held slips, projected to the command service for the PWA,
and the answers Reviewers give there, applied through the same decision cores as an Instagram Reply.

Default off (review_app_enabled, review_app_answers_enabled). Nothing here sends to Instagram or changes what Instagram
sends: every text is built by the functions that build the Instagram request, hold alert and result, and the journal is
only read (an answer is applied by partner_review.ReviewStore.decide_app and hold_reply.decide_app). The command
service's stored digests (`known`) are the comparison base, so only new or changed items are sent."""
import hashlib
import json
import os
import re
import time
from datetime import UTC, datetime
from pathlib import Path

from .config import ConfigurationError, cutoff_ts

ITEM_ID=re.compile(r'(?:[a-f0-9]{64}|receipt-held:[a-f0-9]{64}:[a-f0-9]{16})')
REQUEST_ID=re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')
CODE=re.compile(r'[a-z0-9]+(?: [1-9])?')
REFUSAL=re.compile(r'[A-Z][A-Z0-9_]{1,63}')
READ_LIMIT=262144    # the decisions read carries every stored digest
PUT_ITEMS=20         # the command's limits (V158): items and closed entries per put, bytes per payload and per body
PUT_CLOSED=50
PAYLOAD_BYTES=31744
BODY_BYTES=200000
NOTICE_LIMIT=120
DONE_SECONDS=6*86400  # a closed review is projected for six days: inside the service's seven-day Done window
LANGUAGES=(('en','English',False),('th','ไทย',True))
# Wording for two states the Instagram flow has no single sentence for (for Echo to confirm).
RECORDING=('Approved. Recording now.','อนุมัติแล้ว กำลังบันทึกรายการ')
REPLACED=('Replaced by an updated request. Nothing was recorded for this one.','แทนที่ด้วยคำขอที่อัปเดตแล้ว ยังไม่ได้บันทึกรายการจากคำขอนี้')
# The app's own words (never part of an Instagram text): the short name of an option and the due line's start.
SHORT={'forward':{'en':'pay forward','th':'ชำระล่วงหน้า'},'principal':{'en':'reduce principal','th':'ลดเงินต้น'},'close':{'en':'close loan','th':'ปิดสัญญา'}}
DUE_FIRST={'en':'Due today ','th':'หักยอดครบกำหนดวันนี้ '}


def stamp(value):
    return datetime.fromtimestamp(int(value),UTC).strftime('%Y-%m-%dT%H:%M:%SZ')


def digest(payload):
    """The change detector the command service stores: no floats and no relative times, so it is stable between cycles."""
    return hashlib.sha256(json.dumps(payload,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()


def payload_bytes(payload):
    """The payload's size as PostgreSQL's jsonb text form measures it (', ' and ': ' separators)."""
    return len(json.dumps(payload,ensure_ascii=False,separators=(', ',': ')).encode())


# The command service ------------------------------------------------------------------------------

def pull(config):
    """The waiting app answers and the stored items' digests: {'decisions': [...], 'known': {id: (sha16, open)}}, or False
    when the command service does not serve the route (404: its switch is off). Any other shape is refused."""
    from .receipt_api import call
    result=call(config,'GET',route='review-decisions',answered=(404,),limit=READ_LIMIT)
    if isinstance(result,dict) and set(result)=={'error'}:return False
    try:
        valid=(set(result)=={'environment','decisions','known'} and result['environment']==config['receipt_environment']
               and isinstance(result['decisions'],list) and isinstance(result['known'],list)
               and all(isinstance(d,dict) and set(d)=={'itemId','requestId','code','borrowerId','actorPartnerId','requestedAt'}
                       and isinstance(d['itemId'],str) and ITEM_ID.fullmatch(d['itemId'])
                       and isinstance(d['requestId'],str) and REQUEST_ID.fullmatch(d['requestId'])
                       and isinstance(d['code'],str) and len(d['code'])<=16 and CODE.fullmatch(d['code'])
                       and (d['borrowerId'] is None or (isinstance(d['borrowerId'],str) and 0<len(d['borrowerId'].encode())<=256))
                       and isinstance(d['actorPartnerId'],str) and 0<len(d['actorPartnerId'].encode())<=256 for d in result['decisions'])
               and all(isinstance(k,dict) and set(k)=={'id','sha','open'} and isinstance(k['id'],str) and ITEM_ID.fullmatch(k['id'])
                       and isinstance(k['sha'],str) and isinstance(k['open'],bool) for k in result['known']))
    except TypeError:
        valid=False
    if not valid:raise ConfigurationError('REVIEW_APP_LIST_INVALID')
    return {'decisions':result['decisions'],'known':{k['id']:(k['sha'],k['open']) for k in result['known']}}


def report(config,decision,outcome):
    """POST one answer's outcome ('accepted' or 'refused:<CODE>'). Idempotent: a report that fails is made again by the
    next cycle, where the reply row returns the same outcome. Returns the reply status (completed or unknown)."""
    from .receipt_api import call
    body={'command':{'schemaVersion':1,'environment':config['receipt_environment'],'itemId':decision['itemId'],
                     'requestId':decision['requestId'],'outcome':outcome}}
    result=call(config,'POST',body=body,route='review-decisions',answered=(400,))
    status=result.get('status') if isinstance(result,dict) else None
    if status not in ('completed','unknown'):raise ConfigurationError('REVIEW_APP_REPORT_REFUSED')
    return status


def check(item,environment):
    """The command service's own rules for one item (contract.mjs canonicalReviewItems), applied before the push so one bad
    item is left out here and never refuses the whole batch with a 400."""
    payload=item['payload'];notice=payload.get('notice');codes=payload.get('codes')
    ok=(isinstance(notice,dict) and set(notice)=={'en','th'} and all(isinstance(text,str) and text and len(text)<=NOTICE_LIMIT for text in notice.values())
        and isinstance(codes,list) and len(codes)<=12 and all(isinstance(code,str) and len(code)<=16 and CODE.fullmatch(code) for code in codes)
        and type(payload.get('answerable')) is bool and (payload.get('image') is None or image_ok(payload['image'],environment))
        and payload_bytes(payload)<=PAYLOAD_BYTES)
    if not ok:raise ConfigurationError('REVIEW_APP_ITEM_INVALID')


def image_ok(image,environment):
    """The archive locator as the service accepts it (contract.mjs archiveEvidence)."""
    try:
        if set(image)!={'receiptId','objectKey','generation','rawSha256','mimeType','sizeBytes','capturedAt'}:return False
        extension={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}.get(image['mimeType'])
        size=image['sizeBytes'];captured=image['capturedAt']
        if (not extension or not all(isinstance(image[k],str) and re.fullmatch(r'[a-f0-9]{64}',image[k]) for k in ('receiptId','rawSha256'))
                or not isinstance(image['generation'],str) or not re.fullmatch(r'[1-9][0-9]{0,24}',image['generation'])
                or type(size) is not int or not 1<=size<=12000000
                or not isinstance(captured,str) or not re.fullmatch(r'[1-9][0-9]{0,11}(?:\.[0-9]{0,8}[1-9])?',captured)):return False
        day=datetime.fromtimestamp(float(captured),UTC).strftime('%Y/%m/%d')
        return image['objectKey']==f"receipts/{environment}/{day}/{image['receiptId']}/{image['rawSha256']}.{extension}"
    except Exception:
        return False


def push(config,items,closed):
    """POST changed items and the closed list. Returns the counts; a refused or unexpected reply is an error."""
    from .receipt_api import call
    body={'command':{'schemaVersion':1,'environment':config['receipt_environment'],'items':items,'closed':closed}}
    result=call(config,'POST',body=body,route='review-items',answered=(400,))
    keys=('stored','unchanged','ignored','closed','notified')
    if not isinstance(result,dict) or any(type(result.get(k)) is not int for k in keys):raise ConfigurationError('REVIEW_APP_PUSH_REFUSED')
    return {k:result[k] for k in keys}


# Answers ------------------------------------------------------------------------------------------

def outcome_code(outcome,accepted):
    if outcome in accepted:return 'accepted'
    return 'refused:'+(outcome if isinstance(outcome,str) and REFUSAL.fullmatch(outcome) else 'REFUSED')


def apply(run,decisions):
    """Apply each waiting answer and report its outcome. The Partner is the one the command service resolved from the
    signed-in user; it must still be a current, enabled Reviewer here. Approving only moves the review to APPROVED:
    posting stays with execute_approved and its checks (an unknown posting outcome is reconciled, never sent again)."""
    from . import hold_reply, partner_review, review_cycle
    if not decisions:return
    live=review_cycle.masters(run.config)
    partners,reviewers=live['partners'],live.get('reviewer_ids',[])
    for decision in decisions:
        with review_cycle.isolated(run.failures,'review-app-answer'):
            if decision['itemId'].startswith('receipt-held:'):
                outcome=hold_reply.decide_app(run.db,run.config,decision['itemId'],decision['requestId'],decision['code'],
                                              decision['actorPartnerId'],partners,reviewers,master=live,borrower_id=decision['borrowerId'])
                accepted=hold_reply.APP_ACCEPTED
            elif decision['borrowerId'] is not None:
                outcome,accepted='NOT_CORRELATED',()
            else:
                outcome=run.reviews.decide_app(decision['itemId'],decision['requestId'],decision['code'],decision['actorPartnerId'],partners,reviewers)
                accepted=partner_review.APP_ACCEPTED
            decided=time.time();code=outcome_code(outcome,accepted)
            report(run.config,decision,code)
            count(run,decision,code,decided)


# Statistics (R204) ---------------------------------------------------------------------------------
# Numbers for the Grafana tiles only: nothing here decides anything, and no failure here reaches the cycle or the watcher.

STATUS_FILE='review-app-status.json'
WATCH_FILE='review-app-watch.json'
WATCH_HOURS=25
# {requestId: (accepted, pickup seconds)} of the answers this process reported; it spans the passes of receipt_wake.rerun,
# and an answer the service lists again in a further pass is counted once.
REPORTED={}


def asked_at(decision):
    """The epoch second the answer was given (requestedAt from the pull), or None."""
    try:return datetime.fromisoformat(decision['requestedAt']).timestamp()
    except (KeyError,TypeError,ValueError):return None


def count(run,decision,code,decided):
    """After a successful report: one answer for the job record, with its pickup time (the agent's clock after the
    decision core returned, minus requestedAt; clamped at 0, one decimal)."""
    try:
        asked=asked_at(decision)
        REPORTED.setdefault(decision['requestId'],(code=='accepted',None if asked is None else round(max(0.0,decided-asked),1)))
        if not hasattr(run,'app_reported'):run.app_reported=set()
        run.app_reported.add(decision['requestId'])
    except Exception:  # statistics never fail the cycle
        pass


def effect():
    """The receipt cycle's job-record block, or None when this process reported no app answer:
    {'accepted': n, 'refused': n, 'pickups': [seconds, ...]}. Counts and seconds only, no ids."""
    try:
        if not REPORTED:return None
        values=list(REPORTED.values())
        return {'accepted':sum(1 for accepted,_ in values if accepted),'refused':sum(1 for accepted,_ in values if not accepted),
                'pickups':[pickup for _,pickup in values if pickup is not None]}
    except Exception:
        return None


def snapshot(decisions,now):
    asked=[at for at in (asked_at(decision) for decision in decisions) if at is not None]
    return {'at':now,'waiting':len(decisions),'oldest':min(asked) if asked else None}


def write_json(path,value):
    """Temporary file, then os.replace: a reader never sees half a file."""
    temporary=path.with_name(path.name+'.tmp')
    temporary.write_text(json.dumps(value,separators=(',',':')))
    os.replace(temporary,path)


def status(run,decisions,now=None):
    """<state_directory>/review-app-status.json after a completed projection pass: when, how many items are open, and the
    pulled answers this run did not report (with the oldest one's time). A failure here changes nothing."""
    try:
        reported=getattr(run,'app_reported',set())
        waiting=[decision for decision in decisions if decision['requestId'] not in reported]
        write_json(Path(run.config['state_directory'])/STATUS_FILE,
                   {**snapshot(waiting,time.time() if now is None else now),'open':int(getattr(run,'app_open',0))})
    except Exception:
        return False
    return True


def watched(state,decisions,woke,now):
    """<state_directory>/review-app-watch.json after a pull the watcher made: the waiting snapshot and the checks and
    wakes of each hour, at most WATCH_HOURS buckets. A failure here changes nothing."""
    try:
        path=state/WATCH_FILE
        try:
            hours=json.loads(path.read_text())['hours']
            hours={str(int(hour)):[int(pair[0]),int(pair[1])] for hour,pair in hours.items()}
        except (OSError,ValueError,KeyError,TypeError,AttributeError,IndexError):hours={}
        bucket=hours.setdefault(str(int(now//3600)),[0,0]);bucket[0]+=1;bucket[1]+=1 if woke else 0
        kept=sorted(hours,key=int)[-WATCH_HOURS:]
        write_json(path,{**snapshot(decisions,now),'hours':{hour:hours[hour] for hour in kept}})
    except Exception:
        return False
    return True


# Composition (read only) --------------------------------------------------------------------------

def cut(text):
    text=' '.join(str(text or '').split())
    return text if len(text)<=NOTICE_LIMIT else text[:NOTICE_LIMIT-1].rstrip()+'…'


def image_of(db,job_id):
    """The archived slip's locator (the command service's archiveEvidence shape), or None."""
    from decimal import Decimal
    try:
        asset=db.execute("SELECT * FROM receipt_assets WHERE job_id=? AND archive_state='ARCHIVED'",(job_id,)).fetchone()
        if not asset:return None
        capture=format(Decimal(str(json.loads(asset['source'])['captured_at'])),'f')
        if '.' in capture:capture=capture.rstrip('0').rstrip('.')
        return {'receiptId':asset['receipt_id'],'objectKey':asset['object_key'],'generation':str(asset['generation']),
                'rawSha256':asset['raw_sha256'],'mimeType':asset['mime_type'],'sizeBytes':int(asset['byte_size']),'capturedAt':capture}
    except Exception:
        return None


def names(borrower):
    borrower=borrower if isinstance(borrower,dict) else {}
    clean=lambda value:' '.join(str(value or '').split())[:100]
    return {'en':clean(borrower.get('name_en') or borrower.get('id')),'th':clean(borrower.get('name_th') or borrower.get('name_en') or borrower.get('id'))}


def review_kind(proposal):
    from .review_proposal import review_posts_close,review_posts_overpayment
    if review_posts_close(proposal):return 'close'
    if proposal.get('action')=='Pay forward options':return 'options'
    if proposal.get('action')=='Lump Sum' or review_posts_overpayment(proposal):return 'approve'
    return 'manual'


def request_words(proposal,thai,unidentified,named):
    """One language of a request, from the text Instagram gets (partner_review.compose_request): the title, the facts
    lines, the choices as (code, label) and the notes."""
    from .partner_review import REJECT_LINE,approval_action,compose_request,offered_numbers,reply_block
    _,body=compose_request(proposal,'ไทย' if thai else 'English',unidentified=unidentified,named=named)
    lines=body.split('\n')
    split=lines.index('') if '' in lines else len(lines)
    head,rest=lines[:split],lines[split+1:]
    if proposal.get('action')=='Pay forward options':
        offered=offered_numbers(proposal['options'])
        section=rest[1:rest.index('')] if '' in rest else rest[1:]
        choices=[];notes=[]
        for line in section:
            code=next((c for c in offered if line.startswith(c+' = ')),None)
            if code:choices.append((code,line[len(code)+3:]))
            elif line==REJECT_LINE[thai]:choices.append(('reject',line.split(' = ',1)[1]))
            else:notes.append(line)
        return head[0],head[1:],choices,notes,None
    action=approval_action(proposal,thai)
    return head[0],head[1:],[('yes',action),('reject',reply_block(action,thai)[2].split(' = ',1)[1])],[],action


def result_words(run,review,proposal,language,live,now):
    """One language of a closed review's result: the text of the Instagram result notice (review_cycle.notify)."""
    from .partner_notice import receipt_notice
    from .partner_review import chosen_purpose_line,close_choice_rebates,close_notice,designated_by,named_by
    from .review_cycle import SAME_OUTCOME,approved_purpose,result_text
    from .review_proposal import OPTIONS,arrears_enabled,arrears_left,chosen_close,review_posts_close
    thai=language=='ไทย';state=review['state'];detail=review['detail'] or ''
    if state in ('APPROVED','POSTING'):return RECORDING[thai]
    if state=='SUPERSEDED':return REPLACED[thai]
    if state!='POSTED':return result_text(review,proposal,{'language':language},live,now)[1]
    if review_posts_close(proposal):return close_notice(proposal,language,review['payment_id'],detail)[1]
    options=proposal.get('action')==OPTIONS
    purpose=chosen_purpose_line(proposal,detail,thai) if options else ''
    closed=chosen_close(proposal.get('options'),approved_purpose(review)) if options else None
    changed=detail.endswith(SAME_OUTCOME)
    unpaid=arrears_left(proposal) if arrears_enabled(run.config) and not changed else None
    named=named_by(designated_by(run.db,review['job_id']),live,thai)
    body=receipt_notice(proposal['receipt'],proposal['borrower'],language,review['payment_id'],changed,purpose,unpaid=unpaid,named=named)[1]
    return '\n'.join([body]+close_choice_rebates(closed,proposal.get('options') or {},thai)) if closed else body


def decided(partner_id,channel,live):
    from .review_cycle import reviewer_name
    if not partner_id:return {'channel':channel} if channel=='app' else None
    return {'partnerId':partner_id,'name':reviewer_name(partner_id,live,False),'channel':channel}


def close_action(proposal,thai,plain):
    """What approving a close does, with the loan named for the app (start date and rate, as the result notice names it).
    The Instagram request keeps its own wording (partner_review.approval_action)."""
    from .partner_review import loan_label
    key=(proposal.get('loan_keys') or [proposal.get('loan_id')])[0]
    label=loan_label(key,thai) if isinstance(key,str) else None
    if not label:return plain
    return f'ปิดสัญญา {label} ทันที' if thai else f'close loan {label} now'


def option_short(options,code):
    """The short name of an offered option code for the app's confirm button, or None (Recheck, Reject)."""
    from .partner_review import close_codes
    if code=='1':return SHORT['forward']
    if code=='2' or code.startswith('2 '):return SHORT['principal']
    if code in close_codes(options):return SHORT['close']
    return None


def review_item(run,review,live,now):
    from .partner_review import CORRECTED_DETAILS,designated_by,named_by,sender_lines,unidentified_review
    from .review_cycle import AUTO_POLICY
    from .review_proposal import review_posts_close
    review=dict(review);proposal=json.loads(review['proposal']);receipt=proposal['receipt'];borrower=proposal['borrower']
    is_open=review['state']=='PENDING';kind=review_kind(proposal)
    job_id=review['job_id'].split(':superseded:')[0]
    unidentified=unidentified_review(run.db,job_id);namer=designated_by(run.db,job_id)
    words={key:request_words(proposal,thai,unidentified,named_by(namer,live,thai)) for key,_,thai in LANGUAGES}
    codes=[code for code,_ in words['en'][2]] if is_open else []
    job=run.db.execute('SELECT detail FROM receipt_jobs WHERE id=?',(job_id,)).fetchone()
    payload={
        'answerable':is_open and run.config.get('review_app_answers_enabled') is True,
        'codes':codes,'designationOpen':False,
        'notice':{key:cut(words[key][0]) for key,_,_ in LANGUAGES},
        'image':image_of(run.db,job_id),
        'decided':None,'result':None,
        'facts':{'borrowerId':borrower['id'],'borrowerName':names(borrower),'amount':str(receipt['amount']),
                 'transferAt':str(receipt['date'])+' '+str(receipt['time'])[:5],'account':str(receipt.get('account_label') or ''),
                 'bankReference':str(receipt.get('reference') or ''),'lines':{key:words[key][1] for key,_,_ in LANGUAGES},
                 # The lines the page marks with a warning icon: the sender note (payer not identified, or named by a partner).
                 'warnLines':{key:[line for line in words[key][1] if line in sender_lines(unidentified,named_by(namer,live,thai),thai)] for key,_,thai in LANGUAGES}},
        'approvalAction':None if kind=='options' else {key:close_action(proposal,thai,words[key][4]) if review_posts_close(proposal) else words[key][4] for key,_,thai in LANGUAGES},
        'choices':[{'code':code,'label':{'en':label,'th':words['th'][2][i][1]}} for i,(code,label) in enumerate(words['en'][2])],
        'notes':{key:words[key][3] for key,_,_ in LANGUAGES},
        'flags':{'unidentified':bool(unidentified),'namedByReviewer':bool(namer),
                 'updated':bool(job) and job['detail'] in CORRECTED_DETAILS}}
    if kind=='options':
        # For the app's confirm step: the amount the choice uses, the "due today is paid first" line and a short name per option.
        options=proposal['options'];payload['facts']['remainder']=str(options['remainder'])
        payload['facts']['dueFirst']={key:next((line for line in words[key][1] if line.startswith(DUE_FIRST[key])),'') for key,_,_ in LANGUAGES}
        for choice in payload['choices']:
            short=option_short(options,choice['code'])
            if short:choice['short']=dict(short)
    if not is_open:
        automatic=(review['detail'] or '').startswith(AUTO_POLICY)
        channel='automatic' if automatic else 'app' if (review['decision_message'] or '').startswith('app:') else 'instagram'
        payload['decided']=decided(review['deciding_partner'],channel,live) if review['deciding_partner'] else None
        result={'status':review['state']}
        for key,language,_ in LANGUAGES:
            try:result[key]=result_words(run,review,proposal,language,live,now)
            except Exception:result[key]=''
        payload['result']=result
    return {'id':review['id'],'kind':kind,'state':'open' if is_open else 'closed','createdAt':stamp(review['created_at']),
            'expiresAt':stamp(review['expires_at']),'closedAt':None if is_open else stamp(closed_time(run,review,now)),'payload':payload}


# R205: when a closed review was decided. The service keeps the first closedAt it stores, so an item it first sees already
# closed (the backfill at switch-on, a closure during an outage) must carry the true time, not the time of the push.

def seconds(value):
    """A stored time as epoch seconds: REAL in the SQLite journals, timestamptz on PostgreSQL. None when there is none."""
    if value is None or isinstance(value,bool):return None
    if isinstance(value,datetime):return value.timestamp()
    return float(value)


def reply_times(run,now):
    """{message_id: event_timestamp} of the Instagram replies that decided the reviews being composed, read once per run
    from the ingress journal (read only)."""
    cached=getattr(run,'app_reply_times',None)
    if cached is not None:return cached
    from .state import connect as state_connect
    times={};run.app_reply_times=times  # set first: a failing query or an unreadable journal is not asked again in this run
    ids=[row['decision_message'] for row in run.db.execute(
        "SELECT DISTINCT decision_message FROM partner_reviews WHERE decision_message IS NOT NULL AND state<>'PENDING' AND created_at>=?",(now-DONE_SECONDS,))
         if not row['decision_message'].startswith('app:')]
    if ids:
        source=state_connect(Path(run.config['state_directory'])/'instagram-ingress.db',run.config,readonly=True)
        try:
            for start in range(0,len(ids),200):
                part=ids[start:start+200]
                for row in source.execute('SELECT message_id,event_timestamp FROM messages WHERE message_id IN ('+','.join('?'*len(part))+')',tuple(part)):
                    times[row['message_id']]=seconds(row['event_timestamp'])
        finally:source.close()
    return times


def closed_time(run,review,now):
    """The epoch second a closed review was decided, from what the agent already holds; the first source that answers wins:
    1 expired: expires_at; 2 answered on Instagram: the reply's event time; 3 pending when this run started (or created
    in it): now; 4 superseded: the job's first reconsideration at or after the review, else the job's next review (itself
    superseded or not), never after expires_at; 5 the earliest delivered result notice; 6 created_at. Clamped to created_at..now. A source that
    cannot be read falls through to the next one; nothing here fails the item."""
    created=float(review['created_at'])
    def expired():return review['expires_at'] if review['state']=='EXPIRED' else None
    def instagram():
        message=review['decision_message']
        return reply_times(run,now).get(message) if message and not message.startswith('app:') else None
    def this_run():
        states=getattr(run,'states',None)
        return now if states is not None and states.get(review['id'],'PENDING')=='PENDING' else None
    def superseded():
        if review['state']!='SUPERSEDED':return None
        job=review['job_id'].split(':superseded:')[0]
        try:
            row=run.db.execute('SELECT min(created_at) AS t FROM receipt_reconsiderations WHERE job_id=? AND created_at>=?',(job,created)).fetchone()
            at=seconds(row['t']) if row else None
        except Exception:at=None
        if at is None:  # the next review of the job, also one that was itself superseded since (renamed <job>:superseded:<id>)
            renamed=job+':superseded:'
            row=run.db.execute('SELECT min(created_at) AS t FROM partner_reviews WHERE (job_id=? OR substr(job_id,1,?)=?) AND created_at>? AND id<>?',
                               (job,len(renamed),renamed,created,review['id'])).fetchone()
            at=seconds(row['t']) if row else None
        return None if at is None else min(at,float(review['expires_at']))
    def notice():
        prefix='review-result:'+review['id']+':'
        row=run.notices.db.execute('SELECT min(accepted_at) AS t FROM partner_notices WHERE substr(event_key,1,?)=? AND accepted_at IS NOT NULL',(len(prefix),prefix)).fetchone()
        return row['t'] if row else None
    at=None
    for source in (expired,instagram,this_run,superseded,notice):
        try:at=seconds(source())
        except Exception:at=None  # an unreadable source: the next rule
        if at is not None:break
    try:return min(max(created if at is None else at,created),now)
    except Exception:return now


def hold_item(run,job,live,now):
    from .hold_reply import archived,designation_open,preferred_ids,saved
    from .receipt_hold import event_key,held_layout
    job=dict(job);result=saved(job);people={b['id']:b for b in live.get('borrowers',[])}
    borrower=result.get('borrower') if isinstance(result.get('borrower'),dict) else people.get(
        result.get('designated_borrower_id') or result.get('forwarded_borrower_id') or result.get('sender_borrower_id'))
    designation=designation_open(run.config,job)
    words={}
    for key,language,_ in LANGUAGES:
        _,body=held_layout(job,borrower,language,live.get('accounts',[]),live.get('borrowers',()),None,0,designation,live,
                           run.config.get('receipt_short_account_mask_enabled') is True)
        lines=body.split('\n')
        words[key]=(lines[0],lines[1:-1])  # the last line is the Instagram reply instruction
    slip=result.get('receipt') or result.get('extraction') or {}
    slip=slip if isinstance(slip,dict) else {}
    # A hold takes answers only once the hold-reply cutoff has passed (hold_reply.decide_app refuses any earlier one).
    answers=(run.config.get('review_app_answers_enabled') is True and bool(run.config.get('receipt_hold_reply_cutoff'))
             and now>=cutoff_ts(run.config,'receipt_hold_reply_cutoff'))
    open_designation=designation and archived(run.config,run.db,job)
    payload={
        'answerable':answers,'codes':['reject']+(['designate'] if open_designation else []),'designationOpen':bool(open_designation),
        'notice':{key:cut(words[key][0]) for key,_,_ in LANGUAGES},
        'image':image_of(run.db,job['id']),'decided':None,'result':None,
        'facts':{'borrowerId':(borrower or {}).get('id'),'borrowerName':names(borrower) if borrower else None,
                 'amount':None if slip.get('amount') in (None,'') else str(slip['amount']),'reason':job['detail'],
                 'candidateIds':[i for i in preferred_ids(result) if i in people and people[i]['enabled'] is True][:5],
                 'lines':{key:words[key][1] for key,_,_ in LANGUAGES}},
        'approvalAction':None,'choices':[],'notes':{'en':[],'th':[]},
        'flags':{'unidentified':result.get('unidentified_sender') is True,'namedByReviewer':bool(result.get('designated_borrower_id')),'updated':False}}
    return {'id':event_key(job),'kind':'hold','state':'open','createdAt':stamp(job['created_at']),'expiresAt':None,'closedAt':None,'payload':payload}


def compose(run,now=None):
    """(items, failed ids, masters): every pending review that has a request notice, the reviews closed in the last six days, and
    every held receipt. Read only on the journal; an item that cannot be composed is reported as a failure and left out."""
    from . import review_cycle
    from .receipt_hold import event_key
    now=time.time() if now is None else now
    live=review_cycle.masters(run.config)
    notify_from=cutoff_ts(run.config,'review_app_cutoff')
    requested={row['event_key'][7:] for row in run.notices.db.execute("SELECT DISTINCT event_key FROM partner_notices WHERE event_key LIKE 'review:%'")}
    items=[];failed=set()
    def add(key,build,created):
        if not ITEM_ID.fullmatch(key):return
        done=False
        try:
            with review_cycle.isolated(run.failures,'review-app-compose'):
                item=build()
                if payload_bytes(item['payload'])>PAYLOAD_BYTES:raise ConfigurationError('REVIEW_APP_ITEM_TOO_LARGE')
                check(item,run.config['receipt_environment'])
                item={**item,'sha':digest(item['payload']),'notify':item['state']=='open' and created>=notify_from}
                items.append(item);done=True
        finally:
            if not done:failed.add(key)
    for review in run.db.execute("SELECT * FROM partner_reviews WHERE state='PENDING' OR created_at>=? ORDER BY created_at,id",(now-DONE_SECONDS,)).fetchall():
        if review['id'] in requested:add(review['id'],lambda review=review:review_item(run,review,live,now),review['created_at'])
    for job in run.db.execute("SELECT * FROM receipt_jobs WHERE status='REVIEW' ORDER BY created_at,id").fetchall():
        add(event_key(dict(job)),lambda job=job:hold_item(run,job,live,now),job['created_at'])
    return items,failed,live


def closed_entry(run,key,live):
    """A stored open item the agent no longer composes: {'id','status','decided'}, or None while it is still held."""
    from .hold_reply import DESIGNATED,cleared_by,saved
    from .receipt_hold import event_key
    if not key.startswith('receipt-held:'):return {'id':key,'status':'RESOLVED','decided':None}
    job=run.db.execute('SELECT * FROM receipt_jobs WHERE id=?',(key.split(':')[1],)).fetchone()
    if job and job['status']=='REVIEW' and event_key(dict(job))==key:return None
    replies=run.db.execute('SELECT message_id,outcome FROM partner_review_replies WHERE review_id=? AND outcome IN (?,?)',(key,'HOLD_REJECTED',DESIGNATED)).fetchall()
    reply=replies[-1] if replies else None
    channel='app' if reply and reply['message_id'].startswith('app:') else 'instagram'
    if reply and reply['outcome']==DESIGNATED:
        return {'id':key,'status':'DESIGNATED','decided':decided(saved(job).get('designated_by') if job else None,channel,live)}
    if job and job['status']=='REJECTED':
        who=None if channel=='app' else cleared_by(run.db,run.notices,dict(job))
        return {'id':key,'status':'CLEARED','decided':decided(who,channel,live) if reply else None}
    return {'id':key,'status':'RESOLVED','decided':None}


def project(run,known,now=None):
    """Send the items whose digest or state differs from the stored one, and close the stored open items that are gone."""
    from . import review_cycle
    items,failed,live=compose(run,now)
    composed={item['id'] for item in items}
    changed=[item for item in items if item['id'] not in known or (known[item['id']][0]!=item['sha'][:16] and (known[item['id']][1] or item['state']=='closed'))
             or (known[item['id']][1] and item['state']=='closed')]
    closed=[]
    for key,(_,is_open) in known.items():
        if not is_open or key in composed or key in failed:continue
        with review_cycle.isolated(run.failures,'review-app-closed'):
            entry=closed_entry(run,key,live)
            if entry:closed.append(entry)
    counts=[]
    while changed or closed:
        batch=[];size=0
        while changed and len(batch)<PUT_ITEMS:
            weight=len(json.dumps(changed[0],ensure_ascii=False,separators=(',',':')).encode())
            if batch and size+weight>BODY_BYTES:break
            batch.append(changed.pop(0));size+=weight
        gone,closed=closed[:PUT_CLOSED],closed[PUT_CLOSED:]
        counts.extend(push_parts(run,batch,gone))
    mark(run.config,any(item['state']=='open' and item['payload']['answerable'] for item in items))
    run.app_open=sum(1 for item in items if item['state']=='open')  # R204: for the status file
    return counts


OPEN_MARKER='review-app-open'
MARKER_SECONDS=900
WAKE_QUIET_SECONDS=6
WOKEN_FILE='review-app-woken'
WOKEN_SECONDS=60


def mark(config,answerable):
    """R203: the open marker <state_directory>/review-app-open, written after a projection while an answerable item is open
    (and the watch switch is on) and removed otherwise. The watcher reads only this file before it asks the command
    service; a projection that does not happen leaves it to age out. A failure here never fails the cycle."""
    try:
        marker=Path(config['state_directory'])/OPEN_MARKER
        if answerable and config.get('review_app_watch_enabled') is True:
            with marker.open('w') as stream:stream.write(str(time.time()))
        else:marker.unlink(missing_ok=True)
    except (OSError,KeyError):return False
    return True


def woken_before(path):
    """{requestId: time}: the answers the watcher last woke the cycle for; {} when the file is missing or unreadable."""
    try:
        woken=json.loads(path.read_text())
        return woken if isinstance(woken,dict) and all(type(at) in (int,float) for at in woken.values()) else {}
    except (OSError,ValueError):return {}


def watch(config_path,catalogue_path,pull=None,touch=None,now=None):
    """R203 `review-app-watch` (every 5 seconds): the number of waiting app answers when it touched the receipt wake file,
    else None. With the switches on, a fresh open marker and no wake in the last 6 seconds, one GET of the waiting
    answers (no audit row, no database, no Instagram call, no lock); with any waiting answer it touches
    <state_directory>/receipt-wake and mw-receipt-wake.path starts the receipt cycle, which applies the answers as usual.
    Switches off, nothing open, every waiting answer already woken for in the last minute, any error or a failed touch:
    None (the cycle's own timer is the fallback)."""
    from . import receipt_wake
    from .config import load_controls
    try:
        config,catalogue=load_controls(config_path,catalogue_path)
        services=catalogue.get('services',{})
        if not (all(config.get(key) is True for key in ('review_app_enabled','review_app_answers_enabled','review_app_watch_enabled'))
                and all(services.get(name,{}).get('enabled') is True for name in ('review_app','shared_receipt_payment_api'))):return None
        now=time.time() if now is None else now
        state=Path(config['state_directory'])
        if now-(state/OPEN_MARKER).stat().st_mtime>=MARKER_SECONDS:return None
        try:
            if now-receipt_wake.path(config).stat().st_mtime<WAKE_QUIET_SECONDS:return None
        except FileNotFoundError:pass
        answers=(pull or globals()['pull'])(config)
        if not answers:return None
        woke=wake_for(config,state,answers['decisions'],touch or receipt_wake.wake,now)
        watched(state,answers['decisions'],woke is not None,now)  # R204: the check, the wake and the waiting snapshot
        return woke
    except Exception:  # silent by design: never the exception text
        return None


def wake_for(config,state,decisions,touch,now):
    """One wake per waiting answer per minute: an answer the cycle cannot apply or report stays listed, and must not
    start a cycle on every tick. <state_directory>/review-app-woken holds {requestId: time of its last wake}."""
    if not decisions:return None
    waiting=[decision['requestId'] for decision in decisions]
    woken=woken_before(state/WOKEN_FILE)
    if all(now-woken.get(request,0)<WOKEN_SECONDS for request in waiting):return None
    if not touch(config):return None
    try:(state/WOKEN_FILE).write_text(json.dumps({request:now for request in waiting}))
    except OSError:pass
    return len(waiting)


def push_parts(run,batch,gone):
    """One put; when the service refuses it (400), each item and the closed list go alone, so one refused item is logged
    and left out while the others are stored. Any other failure (an uncertain outcome, no token) still ends the projection."""
    def refused(exc):return isinstance(exc,ConfigurationError) and str(exc)=='REVIEW_APP_PUSH_REFUSED'
    try:return [push(run.config,batch,gone)]
    except ConfigurationError as exc:
        if not refused(exc):raise
        if len(batch)+bool(gone)<2:
            run.failures.append({'stage':'review-app-push','exception':'ConfigurationError'});return []
    counts=[]
    for part,closed in [([item],[]) for item in batch]+([([],gone)] if gone else []):
        try:counts.append(push(run.config,part,closed))
        except ConfigurationError as exc:
            if not refused(exc):raise
            run.failures.append({'stage':'review-app-push','exception':'ConfigurationError'})
    return counts
