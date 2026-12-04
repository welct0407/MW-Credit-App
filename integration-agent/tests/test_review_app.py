"""R202: the Review page in the agent. Answers given in the app go through the same decision cores as an Instagram Reply
(authorization, idempotency, first answer wins, expiry), an approval posts through execute_approved with the current
reviewer checks, an unknown posting outcome is never sent again, the projection sends only changed items, and with the
switches off the agent makes no new call and reserves the same Instagram notices. Synthetic names and identities only."""
import hashlib
import json
import os
import sqlite3
import tempfile
import time
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from mw_integration_agent import hold_reply, receipt_api, review_app
from mw_integration_agent.config import ConfigurationError, load_json, validate_config
from mw_integration_agent.journal import IngressJournal
from mw_integration_agent.partner_notice import NoticeJournal
from mw_integration_agent.partner_review import APP_ACCEPTED, RECHECKED, ReviewStore, authorize_app, request_text
from mw_integration_agent.receipt_archive import Archive
from mw_integration_agent.receipt_hold import event_key, held_text
from mw_integration_agent.receipt_journal import ReceiptJournal
from mw_integration_agent.receipt_rules import BANGKOK
from mw_integration_agent.review_cycle import Run, cycle
from test_config import ROOT
import test_partner_review_options as options_fixture

REQUEST='0c970c97-0c97-4c97-8c97-0c970c970c97'
OTHER='1c970c97-0c97-4c97-8c97-0c970c970c97'
P={'id':'p','username':'partner','enabled':True,'language':'English','email':'test@example.invalid'}
Q={'id':'q','username':'second','enabled':True,'language':'ไทย','email':'second@example.invalid'}
CUTOFF='2026-01-01T00:00:00+00:00'
HOLD_JOB='c'*64


class AuthorizeAppTests(unittest.TestCase):
    def test_exactly_one_enabled_current_reviewer(self):
        self.assertIsNone(authorize_app('p',[P,Q],['p']))
        self.assertEqual(authorize_app('x',[P,Q],['p','x']),'UNAUTHORIZED')
        self.assertEqual(authorize_app('p',[P,dict(P)],['p']),'UNAUTHORIZED')
        self.assertEqual(authorize_app('q',[P,Q],['p']),'NOT_REVIEWER')
        self.assertEqual(authorize_app('p',[dict(P,enabled=False)],['p']),'UNAUTHORIZED')
        self.assertEqual(authorize_app(None,[P],['p']),'UNAUTHORIZED')
        # No Instagram identity, notice or language is needed: a Reviewer without a language still answers in the app.
        self.assertIsNone(authorize_app('p',[dict(P,language=None,username=None)],['p']))


class DecideAppTests(unittest.TestCase):
    """The review decision core, reached from the app (in-memory journal, as the options reply tests)."""
    def setUp(self):
        self.db=sqlite3.connect(':memory:');self.db.row_factory=sqlite3.Row;self.addCleanup(self.db.close)
        self.store=ReviewStore(self.db)
        self.db.executescript('''CREATE TABLE receipt_jobs(id TEXT PRIMARY KEY,status TEXT,detail TEXT,result TEXT,attempts INTEGER,retry_after REAL);
          CREATE TABLE receipt_reconsiderations(id INTEGER PRIMARY KEY,job_id TEXT NOT NULL,created_at REAL NOT NULL,previous TEXT NOT NULL);
          INSERT INTO receipt_jobs VALUES ('job','REVIEW_REQUESTED','RECEIPT_PROCESSING_STARTED','{}',1,0);''')
        self.plain={'action':'Lump Sum','borrower':{'id':'b','name_en':'Test'},'receipt':{'amount':'100.00','date':'2026-12-03','time':'12:10','reference':'T','account_id':'a','account_label':'Test'},'facts':{},'loan_id':None}

    def reserve(self,proposal):
        self.db.execute('DELETE FROM partner_reviews');self.db.execute('DELETE FROM partner_review_replies')
        self.db.execute("UPDATE receipt_jobs SET status='REVIEW_REQUESTED'")
        self.key=self.store.reserve('job',proposal,100);return self.key
    def app(self,code,request=REQUEST,partner='p',partners=(P,Q),reviewers=('p','q'),now=120):
        return self.store.decide_app(self.key,request,code,partner,list(partners),list(reviewers),now)
    def row(self):return self.db.execute('SELECT * FROM partner_reviews WHERE id=?',(self.key,)).fetchone()

    def test_every_code_of_a_plain_request(self):
        for code,outcome,state in (('yes','APPROVED','APPROVED'),('reject','REJECTED','REJECTED'),('1','OPTIONS_REQUIRED','PENDING'),('designate','OPTIONS_REQUIRED','PENDING')):
            self.reserve(self.plain)
            self.assertEqual(self.app(code),outcome,code);row=self.row()
            self.assertEqual(row['state'],state)
            if state!='PENDING':self.assertEqual((row['deciding_partner'],row['decision_message']),('p','app:'+REQUEST))
            self.assertEqual(outcome in APP_ACCEPTED,state!='PENDING')

    def test_every_code_of_an_options_request(self):
        proposal=options_fixture.PROPOSAL
        for code,outcome,state in (('1','APPROVED','APPROVED'),('2','APPROVED','APPROVED'),('reject','REJECTED','REJECTED'),('3',RECHECKED,'SUPERSEDED'),
                                   ('4','OPTIONS_REQUIRED','PENDING'),('2 2','OPTIONS_REQUIRED','PENDING'),('yes','OPTIONS_REQUIRED','PENDING')):
            self.reserve(proposal)
            self.assertEqual(self.app(code),outcome,code);self.assertEqual(self.row()['state'],state,code)
        self.reserve(proposal);self.app('1')
        self.assertEqual(json.loads(self.row()['detail'])['purpose']['forward'],True)
        self.assertIn(RECHECKED,APP_ACCEPTED)

    def test_same_request_twice_is_one_decision(self):
        self.reserve(self.plain)
        self.assertEqual(self.app('yes'),'APPROVED')
        # The replay returns the recorded outcome whatever it carries now, even after the Reviewer was removed.
        self.assertEqual(self.app('reject'),'APPROVED');self.assertEqual(self.app('yes',reviewers=()),'APPROVED')
        self.assertEqual(self.db.execute('SELECT count(*) FROM partner_review_replies').fetchone()[0],1)
        self.assertEqual(self.row()['state'],'APPROVED')

    def test_first_answer_wins_across_the_channels(self):
        notice={'ig_status':'ACCEPTED','event_key':'','message_id':'out','recipient_id':'123','partner_id':'p','partner':json.dumps(P)}
        event={'reply_to':'out','sender_id':'123','message_id':'in','event_timestamp':110,'text':'yes'}
        identity={'id':'123','username':'partner'}
        # Instagram first, then the app.
        self.reserve(self.plain);notice['event_key']='review:'+self.key
        self.assertEqual(self.store.decide(event,notice,[P,Q],identity,120,reviewer_ids=['p','q']),'APPROVED')
        self.assertEqual(self.app('reject',partner='q'),'ALREADY_DECIDED')
        self.assertEqual((self.row()['state'],self.row()['deciding_partner'],self.row()['decision_message']),('APPROVED','p','in'))
        # The app first, then Instagram.
        self.reserve(self.plain);notice['event_key']='review:'+self.key
        self.assertEqual(self.app('reject',partner='q'),'REJECTED')
        self.assertEqual(self.store.decide(dict(event,message_id='in2'),notice,[P,Q],identity,120,reviewer_ids=['p','q']),'ALREADY_DECIDED')
        self.assertEqual((self.row()['state'],self.row()['deciding_partner'],self.row()['decision_message']),('REJECTED','q','app:'+REQUEST))
        # Two app answers from two Reviewers.
        self.reserve(self.plain)
        self.assertEqual(self.app('yes'),'APPROVED');self.assertEqual(self.app('yes',request=OTHER,partner='q'),'ALREADY_DECIDED')

    def test_non_reviewer_disabled_expired_and_unknown_review(self):
        self.reserve(self.plain)
        self.assertEqual(self.app('yes',reviewers=('q',)),'NOT_REVIEWER')
        self.assertEqual(self.app('yes',partners=(dict(P,enabled=False),)),'UNAUTHORIZED')
        self.assertEqual(self.app('yes',partner='x'),'UNAUTHORIZED')
        self.assertEqual(self.row()['state'],'PENDING');self.assertEqual(self.db.execute('SELECT count(*) FROM partner_review_replies').fetchone()[0],0)
        self.assertEqual(self.app('yes',now=100+86401),'EXPIRED');self.assertEqual(self.row()['state'],'EXPIRED')
        self.assertEqual(self.app('yes',request=OTHER),'ALREADY_DECIDED')
        self.assertEqual(self.store.decide_app('f'*64,OTHER.replace('1c','2c'),'yes','p',[P],['p'],120),'NOT_CORRELATED')
        for outcome in ('NOT_REVIEWER','UNAUTHORIZED','EXPIRED','ALREADY_DECIDED','NOT_CORRELATED','OPTIONS_REQUIRED'):
            self.assertEqual(review_app.outcome_code(outcome,APP_ACCEPTED),'refused:'+outcome)
        self.assertEqual(review_app.outcome_code('APPROVED',APP_ACCEPTED),'accepted')
        self.assertEqual(review_app.outcome_code('not a code',APP_ACCEPTED),'refused:REFUSED')


class Api:
    """The command service's three review routes: the waiting answers, the stored digests and what was posted."""
    def __init__(self):
        self.calls=[];self.decisions=[];self.known={};self.reports=[];self.puts=[];self.served=True;self.fail_report=False;self.refuse=set()
    def decision(self,item,code,request=REQUEST,partner='p',borrower=None):
        self.decisions.append({'itemId':item,'requestId':request,'code':code,'borrowerId':borrower,'actorPartnerId':partner,'requestedAt':'2026-12-03T04:06:00.000Z'})
    def __call__(self,config,method,request=None,body=None,route='receipt-payments',answered=(422,),limit=32768):
        self.calls.append((method,route,limit))
        if route=='review-decisions' and method=='GET':
            if not self.served:return {'error':'not_found'}
            return {'environment':'dev','decisions':[dict(d) for d in self.decisions],
                    'known':[{'id':k,'sha':v[0],'open':v[1]} for k,v in self.known.items()]}
        command=body['command']
        if route=='review-decisions':
            if self.fail_report:raise ConfigurationError('RECEIPT_API_OUTCOME_UNCERTAIN')
            self.reports.append((command['itemId'],command['requestId'],command['outcome']))
            self.decisions=[d for d in self.decisions if d['requestId']!=command['requestId']]
            return {'status':'completed','outcome':command['outcome']}
        if route=='review-items':
            self.puts.append(command);stored=0
            # The service refuses a whole put (400) for one item it does not accept.
            if any(item['id'] in self.refuse for item in command['items']):return {'ok':False,'code':'invalid_request'}
            for item in command['items']:
                self.known[item['id']]=(item['sha'][:16],item['state']=='open');stored+=1
            for entry in command['closed']:self.known[entry['id']]=('0'*16,False)
            return {'stored':stored,'unchanged':0,'ignored':0,'closed':len(command['closed']),'notified':0}
        raise AssertionError('unexpected route '+route)
    def review_calls(self):return [c for c in self.calls if c[1] in ('review-items','review-decisions')]


class Lab:
    """One state directory: a requested review (PENDING), its request notice, and optionally a held receipt."""
    def __init__(self,test,app=True,answers=True,hold=None,created=None):
        tmp=tempfile.TemporaryDirectory();test.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name);self.j=ReceiptJournal(self.root/'receipt-processing.db');test.addCleanup(self.j.close)
        IngressJournal(self.root/'instagram-ingress.db').close()
        self.config={'state_directory':str(self.root),'partner_review_cutoff':CUTOFF,'partner_review_execution_enabled':True,
                     'receipt_payment_api_enabled':True,'receipt_environment':'dev','receipt_hold_reply_cutoff':CUTOFF,
                     'receipt_archive_enabled':True,'receipt_archive_cutoff':CUTOFF,
                     **({'review_app_enabled':True,'review_app_answers_enabled':answers,'review_app_cutoff':CUTOFF} if app else {})}
        self.store=ReviewStore(self.j.db);self.key=self.store.reserve('job',test.proposal)
        created=time.time()-60 if created is None else created
        self.j.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,status,created_at) VALUES ('job','message','123','','REVIEW_REQUESTED',?)",(created,))
        Archive(self.config,self.j,storage=object())
        self.asset('job','d'*64)
        if hold:
            result={'extraction':{'amount':'900.00','date':datetime.now(BANGKOK).date().isoformat(),'time':'09:14','reference':'SYNHOLD','payer_name':'นาย ทดสอบ','account_label':'Test'},
                    'payer_candidates':['b']}
            self.j.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,status,created_at,detail,result) VALUES (?,?,?,?,?,?,?,?)",
                              (HOLD_JOB,'held-message','124','','REVIEW',created,hold,json.dumps(result)))
            self.asset(HOLD_JOB,'e'*64)
        self.j.db.commit()
        notices=NoticeJournal(self.root/'partner-notices.db')
        for p in (P,Q):notices.reserve('review:'+self.key,p,*request_text(test.proposal,p['language']))
        notices.db.execute("UPDATE partner_notices SET ig_status='ACCEPTED',message_id='sent-'||partner_id,recipient_id='456'");notices.db.commit();notices.close()
    def asset(self,job,receipt):
        self.j.db.execute("INSERT INTO receipt_assets(receipt_id,job_id,source,archive_state,object_key,raw_sha256,mime_type,byte_size,generation) VALUES (?,?,?,?,?,?,?,?,?)",
                          (receipt,job,json.dumps({'captured_at':1796270706}),'ARCHIVED',f'receipts/dev/2026/12/03/{receipt}/{"f"*64}.jpg','f'*64,'image/jpeg',123,'17'))
    def hold_key(self):return event_key(dict(self.j.db.execute('SELECT * FROM receipt_jobs WHERE id=?',(HOLD_JOB,)).fetchone()))
    def review(self):return self.j.db.execute('SELECT * FROM partner_reviews WHERE id=?',(self.key,)).fetchone()
    def job(self,job=HOLD_JOB):return self.j.db.execute('SELECT * FROM receipt_jobs WHERE id=?',(job,)).fetchone()
    def cycle(self):return cycle(self.config,self.j,lambda *_:{'id':'456','username':'partner'})
    def notices(self):
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:return [tuple(r) for r in notices.db.execute('SELECT event_key,partner_id,subject,body,ig_status FROM partner_notices ORDER BY event_key,partner_id')]
        finally:notices.close()


class AppCycleTests(unittest.TestCase):
    def setUp(self):
        self.b={'id':'b','username':'borrower','enabled':True,'name_en':'Test','name_th':'ทดสอบ'}
        self.proposal={'action':'Lump Sum','borrower':self.b,'receipt':{'amount':'100.00','date':datetime.now(BANGKOK).date().isoformat(),'time':'12:10','reference':'TESTREF','account_id':'a','account_label':'Test'},'facts':{},'loan_id':None}
        self.live={'partners':[P,Q],'reviewer_ids':['p','q'],'borrowers':[self.b,{'id':'off','username':'off','enabled':False,'name_en':'Off'}],
                   'accounts':[{'id':'a','active':True,'label':'Test'}],'partner_names':{'p':'Owner','q':'Second'}}
        for target,kwargs in [('masters',{'side_effect':lambda config:self.live}),('check',{}),('facts',{'return_value':{}}),('plan',{'return_value':self.proposal}),
                              ('read_query',{'return_value':['actor@example.invalid']}),('readback',{'return_value':True}),('receipt_borrower',{'return_value':self.b})]:
            p=patch('mw_integration_agent.review_cycle.'+target,**kwargs);setattr(self,target,p.start());self.addCleanup(p.stop)
        def payload(config,review,proposal,asset,automatic):
            return {'actorPartnerId':review['deciding_partner'],'command':{'requestId':receipt_api.request_id('dev',review['id']),'reviewId':review['id'],'amountReceived':proposal['receipt']['amount'],'mode':'automatic' if automatic else 'reviewed'}}
        def submitted(config,body):
            return {'kind':'recorded','reviewId':body['command']['reviewId'],'financialMatch':True,'originalOutcome':{'status':'posted','paymentId':'pwa:'+body['command']['requestId']}}
        for name,kwargs in (('payload',{'side_effect':payload}),('submit',{'side_effect':submitted}),('status',{'return_value':{'kind':'unresolved'}})):
            p=patch('mw_integration_agent.receipt_api.'+name,**kwargs);setattr(self,name,p.start());self.addCleanup(p.stop)
        self.api=Api();p=patch('mw_integration_agent.receipt_api.call',side_effect=self.api);p.start();self.addCleanup(p.stop)
        p=patch('mw_integration_agent.partner_notice.NoticeJournal.dispatch');self.dispatch=p.start();self.addCleanup(p.stop)
        review_app.REPORTED.clear();self.addCleanup(review_app.REPORTED.clear)

    def status_file(self,lab):
        path=lab.root/review_app.STATUS_FILE
        return json.loads(path.read_text()) if path.exists() else None

    def test_job_effect_counts_each_reported_answer_once_with_its_pickup_seconds(self):
        self.assertIsNone(review_app.effect())
        lab=Lab(self);lab.cycle();self.assertIsNone(review_app.effect(),'a run without app answers has no effect block')
        asked=datetime.fromtimestamp(time.time()-7.26,BANGKOK).isoformat()
        self.api.decision(lab.key,'yes');self.api.decisions[-1]['requestedAt']=asked;self.api.fail_report=True
        lab.cycle();self.assertIsNone(review_app.effect(),'a failed report is not counted')
        self.api.fail_report=False;lab.cycle()
        first=review_app.effect();self.assertEqual((first['accepted'],first['refused'],len(first['pickups'])),(1,0,1))
        self.assertTrue(7.2<=first['pickups'][0]<9 and first['pickups'][0]==round(first['pickups'][0],1),first)
        # A further pass of the same process: the service lists the answer again (replayed, counted once); a second
        # answer is refused, asked "in the future" by a skewed clock (clamped at 0); a third has no readable time.
        self.api.decision(lab.key,'yes');self.api.decision(lab.key,'reject',request=OTHER);self.api.decisions[-1]['requestedAt']='2999-01-01T00:00:00.000Z'
        third='33333333-3333-4333-8333-333333333333';self.api.decision(lab.key,'yes',request=third);self.api.decisions[-1]['requestedAt']='soon'
        lab.cycle()
        self.assertEqual(review_app.effect(),{'accepted':1,'refused':2,'pickups':[first['pickups'][0],0.0]})
        self.assertEqual(len(self.api.reports),4);self.assertEqual(self.submit.call_count,1)
        # Counts and seconds only.
        self.assertNotIn(lab.key,json.dumps(review_app.effect()));self.assertNotIn(REQUEST,json.dumps(review_app.effect()))

    def test_counting_never_fails_the_cycle(self):
        lab=Lab(self);self.api.decision(lab.key,'yes')
        with patch('mw_integration_agent.review_app.asked_at',side_effect=RuntimeError('broken')),patch('mw_integration_agent.review_app.write_json',side_effect=OSError('full')):
            result=lab.cycle()
        self.assertEqual(result['failures'],[]);self.assertEqual(self.api.reports,[(lab.key,REQUEST,'accepted')]);self.assertEqual(lab.review()['state'],'POSTED')
        self.assertIsNone(self.status_file(lab))
        with patch.object(review_app,'REPORTED',None):self.assertIsNone(review_app.effect())

    def test_status_file_follows_a_completed_projection(self):
        lab=Lab(self,hold='AMOUNT_UNREADABLE');before=time.time()
        result=lab.cycle();status=self.status_file(lab)
        self.assertEqual(set(status),{'at','open','waiting','oldest'})
        self.assertEqual((status['open'],status['waiting'],status['oldest']),(2,0,None));self.assertTrue(before<=status['at']<=time.time())
        self.assertEqual(list(lab.root.glob('*.tmp')),[])
        # Nothing to send is still a completed pass.
        puts=len(self.api.puts);os.utime(lab.root/review_app.STATUS_FILE,(1,1));lab.cycle()
        self.assertEqual(len(self.api.puts),puts);self.assertGreaterEqual(self.status_file(lab)['at'],status['at'])
        # An answer the cycle could not report is still waiting, with its time; a reported one is not.
        self.api.decision(lab.key,'yes');self.api.decisions[-1]['requestedAt']='2026-12-03T04:06:00.000Z';self.api.fail_report=True
        lab.cycle();status=self.status_file(lab)
        self.assertEqual((status['waiting'],status['oldest'],status['open']),(1,1796270760.0,1))
        self.api.fail_report=False;lab.cycle();status=self.status_file(lab)
        self.assertEqual((status['waiting'],status['oldest'],status['open']),(0,None,1))
        # One item that cannot be composed, or one the service refuses, is logged; the others are pushed and the file is
        # still written (the projection is not stale).
        os.utime(lab.root/review_app.STATUS_FILE,(1,1))
        real=review_app.review_item
        def broken(run,review,live,now):
            if review['id']==lab.key:raise RuntimeError('cannot compose')
            return real(run,review,live,now)
        lab.j.db.execute("UPDATE receipt_jobs SET detail='ACCOUNT_UNKNOWN' WHERE id=?",(HOLD_JOB,));lab.j.db.commit();puts=len(self.api.puts)
        with patch('mw_integration_agent.review_app.review_item',side_effect=broken):partial=lab.cycle()
        self.assertIn({'stage':'review-app-compose','exception':'RuntimeError'},partial['failures'])
        self.assertEqual([i['id'] for i in self.api.puts[-1]['items']],[lab.hold_key()]);self.assertEqual(len(self.api.puts),puts+1)
        self.assertGreater(self.status_file(lab)['at'],1);self.assertEqual(self.status_file(lab)['open'],1)
        os.utime(lab.root/review_app.STATUS_FILE,(1,1));self.api.refuse={lab.hold_key()}
        del self.api.known[lab.hold_key()]  # the service does not have the item, so it is sent again
        refused=lab.cycle();self.api.refuse=set()
        self.assertIn({'stage':'review-app-push','exception':'ConfigurationError'},refused['failures']);self.assertGreater(self.status_file(lab)['at'],1)
        lab.cycle()
        # No file after a failed pull, a route that is off or a failed push; the last one stays as it was.
        kept=(lab.root/review_app.STATUS_FILE).read_text()
        self.api.served=False;lab.cycle();self.api.served=True
        with patch('mw_integration_agent.review_app.pull',side_effect=ConfigurationError('RECEIPT_API_UNAVAILABLE')):lab.cycle()
        lab.j.db.execute("UPDATE receipt_jobs SET detail='PAYER_UNKNOWN' WHERE id=?",(HOLD_JOB,));lab.j.db.commit()
        with patch('mw_integration_agent.review_app.push',side_effect=ConfigurationError('RECEIPT_API_OUTCOME_UNCERTAIN')):failed=lab.cycle()
        self.assertTrue(failed['failures']);self.assertEqual((lab.root/review_app.STATUS_FILE).read_text(),kept)
        # A write failure leaves the cycle's result as it is.
        with patch('mw_integration_agent.review_app.write_json',side_effect=OSError('full')):again=lab.cycle()
        self.assertEqual(again['failures'],[]);self.assertEqual(result['failures'],[])

    def test_app_approval_is_applied_reported_and_posted_once(self):
        lab=Lab(self);self.api.decision(lab.key,'yes')
        result=lab.cycle();self.assertEqual(result['failures'],[])
        self.assertEqual(self.api.reports,[(lab.key,REQUEST,'accepted')])
        review=lab.review();self.assertEqual((review['state'],review['deciding_partner'],review['decision_message']),('POSTED','p','app:'+REQUEST))
        self.assertEqual(self.submit.call_count,1)
        self.assertEqual(self.submit.call_args.args[1]['actorPartnerId'],'p')
        # The result goes out on Instagram as today, and the item is projected closed with who decided and where.
        self.assertTrue(any(n[0]=='review-result:'+lab.key+':POSTED' for n in lab.notices()))
        item=self.api.puts[-1]['items'][0]
        self.assertEqual((item['id'],item['state'],item['payload']['decided'],item['payload']['result']['status']),(lab.key,'closed',{'partnerId':'p','name':'Owner','channel':'app'},'POSTED'))
        self.assertEqual(item['payload']['codes'],[]);self.assertIs(item['payload']['answerable'],False);self.assertIs(item['notify'],False)
        self.assertTrue(item['payload']['result']['en']);self.assertTrue(item['payload']['result']['th'])
        lab.cycle();self.assertEqual(self.submit.call_count,1);self.assertEqual(len(self.api.reports),1)

    def test_a_watcher_wake_during_a_running_cycle_is_one_more_pass_that_only_replays_the_outcome(self):
        from mw_integration_agent import receipt_wake
        lab=Lab(self);lab.config['review_app_watch_enabled']=True
        lab.cycle();self.assertTrue((lab.root/review_app.OPEN_MARKER).exists())
        self.api.decision(lab.key,'yes');catalogue={'services':{'review_app':{'enabled':True},'shared_receipt_payment_api':{'enabled':True}}}
        passes=[]
        def run(config_path,catalogue_path):
            passes.append(len(self.api.reports))
            if len(passes)==1:
                # The watcher ticks while this pass runs: the answer is still listed, so it touches the wake file.
                with patch('mw_integration_agent.config.load_controls',return_value=(lab.config,catalogue)):
                    self.assertEqual(review_app.watch(config_path,catalogue_path),1)
            result=lab.cycle()
            # The service still lists the answer when the further pass reads it (its report is replayed, not re-decided).
            if len(passes)==1:self.api.decision(lab.key,'yes')
            return result
        with patch('mw_integration_agent.config.load_json',return_value=lab.config):
            result=receipt_wake.rerun(run,'c','k')
        self.assertEqual(result['failures'],[]);self.assertEqual(passes,[0,1],'one further pass for the watcher wake')
        self.assertEqual(self.api.reports,[(lab.key,REQUEST,'accepted')]*2)
        self.assertEqual(self.submit.call_count,1);self.assertEqual(lab.review()['state'],'POSTED')
        self.assertEqual(lab.j.db.execute('SELECT count(*) FROM partner_review_replies').fetchone()[0],1)
        self.assertEqual(len([n for n in lab.notices() if n[0]=='review-result:'+lab.key+':POSTED']),2)  # one per Partner, once

    def test_reject_and_refused_answers_are_reported(self):
        lab=Lab(self);self.api.decision(lab.key,'reject',partner='q')
        lab.cycle();self.assertEqual(self.api.reports,[(lab.key,REQUEST,'accepted')]);self.assertEqual(lab.review()['state'],'REJECTED')
        self.submit.assert_not_called()
        self.api.decision(lab.key,'yes',request=OTHER)
        lab.cycle();self.assertEqual(self.api.reports[-1],(lab.key,OTHER,'refused:ALREADY_DECIDED'))
        lab=Lab(self);self.api.reports.clear();self.api.known.clear();self.live['reviewer_ids']=['q'];self.api.decision(lab.key,'yes')
        lab.cycle();self.assertEqual(self.api.reports,[(lab.key,REQUEST,'refused:NOT_REVIEWER')]);self.assertEqual(lab.review()['state'],'PENDING')
        # A hold code on a review, or a borrower with a review code, decides nothing.
        self.api.decision(lab.key,'yes',request=OTHER,partner='q',borrower='b')
        lab.cycle();self.assertEqual(self.api.reports[-1],(lab.key,OTHER,'refused:NOT_CORRELATED'));self.assertEqual(lab.review()['state'],'PENDING')

    def test_a_failed_report_is_made_again_with_the_same_outcome(self):
        lab=Lab(self);self.api.decision(lab.key,'yes');self.api.fail_report=True
        result=lab.cycle()
        self.assertIn({'stage':'review-app-answer','exception':'ConfigurationError'},result['failures'])
        self.assertEqual(lab.review()['state'],'POSTED');self.assertEqual(self.submit.call_count,1)
        self.api.fail_report=False;lab.cycle()
        self.assertEqual(self.api.reports,[(lab.key,REQUEST,'accepted')]);self.assertEqual(self.submit.call_count,1)
        self.assertEqual(lab.j.db.execute('SELECT count(*) FROM partner_review_replies').fetchone()[0],1)

    def test_reviewer_removed_or_changed_before_execution_does_not_post(self):
        for change,detail in ((lambda:self.live.update(reviewer_ids=['q']),'APPROVING_REVIEWER_REMOVED'),
                              (lambda:self.live.update(partners=[dict(P,enabled=False),Q]),'APPROVING_PARTNER_CHANGED')):
            self.live.update(partners=[P,Q],reviewer_ids=['p','q'])
            lab=Lab(self);lab.config['review_app_answers_enabled']=False
            lab.j.db.execute("UPDATE partner_reviews SET state='APPROVED',deciding_partner='p',decision_message=?",('app:'+REQUEST,));lab.j.db.commit()
            change();lab.cycle()
            self.assertEqual((lab.review()['state'],lab.review()['detail']),('STALE',detail))
        self.submit.assert_not_called()

    def test_app_approval_needs_no_instagram_request_but_an_instagram_one_still_does(self):
        # No accepted request notice for the approver: an app approval posts, an Instagram approval is refused as before.
        for message,state in (('app:'+REQUEST,'POSTED'),('instagram-reply','STALE')):
            lab=Lab(self)
            notices=NoticeJournal(lab.root/'partner-notices.db');notices.db.execute("UPDATE partner_notices SET ig_status='UNAVAILABLE'");notices.db.commit();notices.close()
            lab.j.db.execute("UPDATE partner_reviews SET state='APPROVED',deciding_partner='p',decision_message=?",(message,));lab.j.db.commit()
            lab.cycle();self.assertEqual(lab.review()['state'],state,message)

    def test_unknown_posting_outcome_is_never_sent_again(self):
        lab=Lab(self);self.api.decision(lab.key,'yes')
        self.submit.side_effect=TimeoutError('synthetic');self.readback.return_value=False
        lab.cycle();self.assertEqual(lab.review()['state'],'UNKNOWN');self.assertEqual(self.submit.call_count,1)
        self.assertEqual(self.api.reports,[(lab.key,REQUEST,'accepted')])
        self.assertEqual(self.api.puts[-1]['items'][0]['payload']['result']['status'],'UNKNOWN')
        # The same answer pulled again (its report was lost) replays the outcome; nothing is posted a second time.
        self.api.decision(lab.key,'yes')
        for _ in range(2):lab.cycle()
        self.assertEqual(self.submit.call_count,1);self.assertEqual(lab.review()['state'],'UNKNOWN')
        self.assertEqual(self.api.reports[-1],(lab.key,REQUEST,'accepted'))

    def test_hold_cleared_from_the_app(self):
        lab=Lab(self,hold='AMOUNT_UNREADABLE');key=lab.hold_key()
        lab.cycle();held=next(i for i in self.api.puts[0]['items'] if i['id']==key)
        self.assertEqual((held['kind'],held['state'],held['payload']['codes'],held['payload']['designationOpen'],held['notify']),('hold','open',['reject'],False,True))
        self.api.decision(key,'yes');self.api.decision(key,'designate',request=OTHER,borrower='b')
        lab.cycle();self.assertEqual(self.api.reports,[(key,REQUEST,'refused:HOLD_REJECT_REQUIRED'),(key,OTHER,'refused:HOLD_REJECT_REQUIRED')])
        self.assertEqual(lab.job()['status'],'REVIEW')
        third=OTHER.replace('1c','2c');self.api.decision(key,'reject',request=third,partner='q')
        before=lab.notices();lab.cycle()
        self.assertEqual(self.api.reports[-1],(key,third,'accepted'));self.assertEqual(lab.job()['status'],'REJECTED')
        self.assertEqual(self.api.puts[-1]['closed'],[{'id':key,'status':'CLEARED','decided':{'channel':'app'}}])
        self.assertEqual([n for n in lab.notices() if n[0].startswith('hold-reply-result:')],[],'no acknowledgement is queued for an app answer')
        self.assertEqual(len(lab.notices()),len(before))
        # A later answer finds the hold gone; the same request replays.
        self.api.decision(key,'reject',request=third,partner='q');self.api.decision(key,'reject',request=REQUEST.replace('0c97-4','1c97-4'))
        lab.cycle();self.assertEqual(self.api.reports[-2:],[(key,third,'accepted'),(key,REQUEST.replace('0c97-4','1c97-4'),'refused:HOLD_NOT_ACTIVE')])

    def test_hold_designated_by_borrower_id(self):
        lab=Lab(self,hold='PAYER_UNRESOLVED');lab.config['receipt_hold_designation_enabled']=True;key=lab.hold_key()
        lab.cycle();held=next(i for i in self.api.puts[0]['items'] if i['id']==key)
        self.assertEqual((held['payload']['codes'],held['payload']['designationOpen'],held['payload']['facts']['candidateIds']),(['reject','designate'],True,['b']))
        self.assertEqual(held['payload']['image']['objectKey'],f'receipts/dev/2026/12/03/{"e"*64}/{"f"*64}.jpg')
        for request,borrower in ((REQUEST,'missing'),(OTHER,'off')):
            self.api.decision(key,'designate',request=request,borrower=borrower)
        lab.cycle();self.assertEqual([r[2] for r in self.api.reports],['refused:HOLD_BORROWER_UNCLEAR']*2);self.assertEqual(lab.job()['status'],'REVIEW')
        third=OTHER.replace('1c','2c');self.api.decision(key,'designate',request=third,partner='q',borrower='b')
        self.receipt_borrower.side_effect=AssertionError('the projection never resolves a borrower')
        with patch('mw_integration_agent.review_cycle.Run.propose_validated'):lab.cycle()
        self.assertEqual(self.api.reports[-1],(key,third,'accepted'))
        job=lab.job();saved=json.loads(job['result'])
        self.assertEqual((job['status'],job['detail']),('PENDING','REVIEWER_DESIGNATED_BORROWER'))
        self.assertEqual((saved['designated_borrower_id'],saved['designated_by'],saved['designated_message']),('b','q','app:'+third))
        self.assertEqual(self.api.puts[-1]['closed'],[{'id':key,'status':'DESIGNATED','decided':{'partnerId':'q','name':'Second','channel':'app'}}])

    def test_hold_answers_need_the_hold_reply_cutoff(self):
        lab=Lab(self,hold='AMOUNT_UNREADABLE');lab.config['receipt_hold_reply_cutoff']=None;key=lab.hold_key()
        self.api.decision(key,'reject');lab.cycle()
        self.assertEqual(self.api.reports,[(key,REQUEST,'refused:HOLD_REPLIES_DISABLED')]);self.assertEqual(lab.job()['status'],'REVIEW')
        self.assertIs(next(i for i in self.api.puts[0]['items'] if i['id']==key)['payload']['answerable'],False)
        self.assertEqual(hold_reply.decide_app(lab.j.db,lab.config|{'receipt_hold_reply_cutoff':'2999-01-01T00:00:00+00:00'},key,OTHER,'reject','p',[P],['p']),'BEFORE_HOLD_REPLY_CUTOFF')
        self.assertEqual(hold_reply.decide_app(lab.j.db,lab.config|{'receipt_hold_reply_cutoff':CUTOFF},'review:x',OTHER,'reject','p',[P],['p']),'NOT_CORRELATED')

    def test_items_carry_the_instagram_text_in_both_languages(self):
        lab=Lab(self,hold='AMOUNT_UNREADABLE');lab.cycle()
        items={i['id']:i for i in self.api.puts[0]['items']};review=items[lab.key];payload=review['payload']
        english=request_text(self.proposal,'English')[1].split('\n');thai=request_text(self.proposal,'ไทย')[1].split('\n')
        self.assertEqual(payload['notice'],{'en':english[0],'th':thai[0]})
        self.assertEqual(payload['facts']['lines'],{'en':english[1:english.index('')],'th':thai[1:thai.index('')]})
        self.assertEqual(payload['facts']['warnLines'],{'en':[],'th':[]})
        self.assertEqual((review['kind'],review['state'],payload['codes'],payload['answerable'],review['notify'],review['closedAt']),('approve','open',['yes','reject'],True,True,None))
        self.assertEqual([c['code'] for c in payload['choices']],['yes','reject'])
        self.assertEqual(payload['approvalAction'],{'en':'record this payment','th':'บันทึกการชำระเงินนี้'})
        self.assertIn('Yes = '+payload['choices'][0]['label']['en'],english);self.assertIn('อนุมัติ = '+payload['choices'][0]['label']['th'],thai)
        self.assertEqual(payload['facts']['borrowerName'],{'en':'Test','th':'ทดสอบ'});self.assertEqual(payload['facts']['amount'],'100.00')
        self.assertEqual(payload['image']['receiptId'],'d'*64);self.assertEqual(payload['image']['capturedAt'],'1796270706')
        self.assertEqual(review['sha'],hashlib.sha256(json.dumps(payload,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest())
        held=items[lab.hold_key()]['payload'];job=dict(lab.job())
        for key,language in (('en','English'),('th','ไทย')):
            lines=held_text(job,None,language,self.live['accounts'],self.live['borrowers'],live=self.live)[1].split('\n')
            self.assertEqual(held['notice'][key],lines[0]);self.assertEqual(held['facts']['lines'][key],lines[1:-1])
        self.assertEqual(held['facts']['reason'],'AMOUNT_UNREADABLE')

    def test_the_sender_note_is_flagged_for_the_warning_icon_and_the_text_keeps_its_words(self):
        from mw_integration_agent.partner_review import SENDER_NOTE
        with patch('mw_integration_agent.partner_review.unidentified_review',return_value=True):
            lab=Lab(self,hold='AMOUNT_UNREADABLE');lab.cycle()
        facts={i['id']:i for i in self.api.puts[0]['items']}[lab.key]['payload']['facts']
        self.assertEqual(facts['warnLines'],{'en':[SENDER_NOTE[False]],'th':[SENDER_NOTE[True]]})
        for key,language in (('en','English'),('th','ไทย')):
            text=request_text(self.proposal,language,unidentified=True)[1].split('\n')
            self.assertEqual(facts['lines'][key],text[1:text.index('')]);self.assertIn(facts['warnLines'][key][0],facts['lines'][key])

    def test_options_item_offers_exactly_the_request_codes(self):
        self.proposal=json.loads(json.dumps(options_fixture.PROPOSAL));self.proposal['receipt']['date']=datetime.now(BANGKOK).date().isoformat()
        lab=Lab(self);lab.cycle();item=self.api.puts[0]['items'][0];payload=item['payload']
        self.assertEqual((item['kind'],payload['codes'],payload['approvalAction']),('options',['1','2','3','reject'],None))
        body=request_text(self.proposal,'English')[1]
        for choice in payload['choices']:
            if choice['code']!='reject':self.assertIn(choice['code']+' = '+choice['label']['en'],body)
        self.assertEqual(len(payload['choices']),4)
        # For the app's confirm step: the remainder, the due line as Instagram words it, and a short name per option.
        options=self.proposal['options'];self.assertEqual(payload['facts']['remainder'],str(options['remainder']))
        for key,language in (('en','English'),('th','ไทย')):
            text=request_text(self.proposal,language)[1].split('\n');due=payload['facts']['dueFirst'][key]
            self.assertTrue(due=='' or due in text);self.assertEqual(bool(due),any(line.startswith(review_app.DUE_FIRST[key]) for line in text))
        self.assertEqual({c['code']:c.get('short') for c in payload['choices']},
                         {'1':{'en':'pay forward','th':'ชำระล่วงหน้า'},'2':{'en':'reduce principal','th':'ลดเงินต้น'},'3':None,'reject':None})
        self.assertEqual(review_app.option_short({'close':[{}]},'4'),{'en':'close loan','th':'ปิดสัญญา'});self.assertIsNone(review_app.option_short({'close':[{}]},'4 1'))
        self.assertEqual(review_app.option_short({'close':[{},{}]},'4 2')['en'],'close loan');self.assertEqual(review_app.option_short({},'2 1')['en'],'reduce principal')

    def test_close_item_names_the_loan_and_the_instagram_text_keeps_its_words(self):
        import test_review_close as close_fixture
        self.proposal={**json.loads(json.dumps(close_fixture.TextTests.proposal,default=str)),'borrower':self.b}
        self.proposal['receipt']={**self.proposal['receipt'],'date':datetime.now(BANGKOK).date().isoformat()}
        lab=Lab(self);before=lab.notices();lab.cycle();item=self.api.puts[0]['items'][0];payload=item['payload']
        self.assertEqual(item['kind'],'close')
        self.assertEqual(payload['approvalAction'],{'en':'close loan ฿1,000 (26 Oct, 1.5%) now','th':'ปิดสัญญา ฿1,000 (26 ต.ค., 1.5%) ทันที'})
        # The Instagram request and its Yes line are untouched.
        english=request_text(self.proposal,'English')[1];self.assertIn('Yes = close the loan now',english);self.assertEqual(payload['choices'][0]['label']['en'],'close the loan now')
        self.assertEqual(lab.notices(),before)
        # A key that does not parse keeps the plain words.
        self.assertEqual(review_app.close_action({'loan_keys':['odd']},False,'close the loan now'),'close the loan now')
        self.assertEqual(review_app.close_action({'loan_id':None},True,'ปิดสัญญาทันที'),'ปิดสัญญาทันที')

    def test_digest_is_stable_and_only_changes_are_sent(self):
        lab=Lab(self,hold='AMOUNT_UNREADABLE')
        lab.cycle();self.assertEqual(len(self.api.puts),1);self.assertEqual(len(self.api.puts[0]['items']),2)
        first=dict(self.api.known)
        lab.cycle();lab.cycle()
        self.assertEqual(len(self.api.puts),1,'nothing changed: no put');self.assertEqual(self.api.known,first)
        run=Run(lab.config,lab.j,lambda *_:{});self.addCleanup(run.close)
        a=review_app.compose(run,now=time.time())[0];b=review_app.compose(run,now=time.time()+3600)[0]
        self.assertEqual([i['sha'] for i in a],[i['sha'] for i in b])
        # One item changes (the answers switch is turned off): both are sent again, because both carry `answerable`.
        lab.config['review_app_answers_enabled']=False;lab.cycle()
        self.assertEqual(len(self.api.puts),2);self.assertTrue(all(i['payload']['answerable'] is False for i in self.api.puts[1]['items']))
        # The command service lost an item: it is sent again; an unknown open item it still holds is closed.
        del self.api.known[lab.key];self.api.known['9'*64]=('1'*16,True)
        lab.cycle();self.assertEqual([i['id'] for i in self.api.puts[2]['items']],[lab.key])
        self.assertEqual(self.api.puts[2]['closed'],[{'id':'9'*64,'status':'RESOLVED','decided':None}])

    def test_notify_follows_the_cutoff_and_ids_the_service_refuses_are_left_out(self):
        lab=Lab(self,created=time.time()-3600);lab.config['review_app_cutoff']=datetime.fromtimestamp(time.time()-600,BANGKOK).isoformat()
        lab.j.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,status,created_at,detail,result) VALUES ('short','m2','125','','REVIEW',?,'AMOUNT_UNREADABLE','{}')",(time.time(),))
        lab.j.db.execute('UPDATE partner_reviews SET created_at=?',(time.time()-3600,));lab.j.db.commit()
        lab.cycle();self.assertEqual([(i['id'],i['notify']) for i in self.api.puts[0]['items']],[(lab.key,False)])

    def test_the_open_marker_follows_the_answerable_open_items(self):
        lab=Lab(self);marker=lab.root/review_app.OPEN_MARKER
        lab.cycle();self.assertFalse(marker.exists(),'the watch switch is off')
        lab.config['review_app_watch_enabled']=True
        result=lab.cycle();self.assertEqual(result['failures'],[]);self.assertTrue(marker.exists())
        os.utime(marker,(1,1));lab.cycle();self.assertGreater(marker.stat().st_mtime,time.time()-60,'refreshed by each projection')
        # A marker that cannot be written leaves the cycle's result as it is.
        with patch('mw_integration_agent.review_app.Path.open',side_effect=OSError('full')):again=lab.cycle()
        self.assertEqual(again,result)
        lab.config['review_app_answers_enabled']=False;lab.cycle();self.assertFalse(marker.exists(),'nothing answerable is open')
        lab.config['review_app_answers_enabled']=True;lab.cycle();self.assertTrue(marker.exists())
        self.api.served=False;os.utime(marker,(1,1));lab.cycle();self.assertEqual(marker.stat().st_mtime,1,'no pull, no refresh: the marker ages out')
        self.api.served=True;self.api.decision(lab.key,'reject');lab.cycle();lab.cycle();self.assertFalse(marker.exists(),'the review is closed')

    def test_hold_is_answerable_only_after_the_hold_reply_cutoff(self):
        lab=Lab(self,hold='AMOUNT_UNREADABLE');key=lab.hold_key();lab.config['receipt_hold_reply_cutoff']='2999-01-01T00:00:00+00:00'
        held=lambda:next(i for i in self.api.puts[-1]['items'] if i['id']==key)['payload']['answerable']
        lab.cycle();self.assertIs(held(),False,'before the cutoff the agent would refuse the answer, so the app offers none')
        lab.config['receipt_hold_reply_cutoff']=CUTOFF;lab.cycle();self.assertIs(held(),True)

    def test_an_item_the_service_would_refuse_is_left_out_before_the_put(self):
        lab=Lab(self,hold='AMOUNT_UNREADABLE');key=lab.hold_key();real=review_app.review_item
        def bad(*args):
            item=real(*args);item['payload']['codes']=['Not A Code'];return item
        with patch('mw_integration_agent.review_app.review_item',side_effect=bad):result=lab.cycle()
        self.assertEqual([i['id'] for put in self.api.puts for i in put['items']],[key],'the held slip is stored; the invalid request never leaves the agent')
        self.assertIn({'stage':'review-app-compose','exception':'ConfigurationError'},result['failures'])
        item={'payload':real(Run(lab.config,lab.j,lambda *_:{'id':'456','username':'partner'}),lab.review(),self.live,time.time())['payload']}
        review_app.check(item,'dev')
        image=item['payload']['image']
        for change in ({'notice':{'en':'','th':'x'}},{'notice':{'en':'x'*121,'th':'x'}},{'notice':{'en':'x'}},{'codes':['x']*13},{'codes':['a'*17]},{'codes':[1]},{'answerable':'yes'},
                       {'image':{**image,'objectKey':image['objectKey'].replace('/dev/','/prod/')}},{'image':{**image,'sizeBytes':0}},{'image':{**image,'mimeType':'image/gif'}},{'image':{'receiptId':'d'*64}}):
            with self.assertRaisesRegex(ConfigurationError,'REVIEW_APP_ITEM_INVALID',msg=str(change)[:40]):review_app.check({'payload':{**item['payload'],**change}},'dev')
        with self.assertRaisesRegex(ConfigurationError,'REVIEW_APP_ITEM_INVALID'):review_app.check(item,'prod')
        review_app.check({'payload':{**item['payload'],'image':None}},'prod')

    def test_a_refused_put_is_split_so_one_item_does_not_block_the_others(self):
        lab=Lab(self,hold='AMOUNT_UNREADABLE');key=lab.hold_key();self.api.refuse={lab.key}
        result=lab.cycle()
        self.assertEqual([[i['id'] for i in put['items']] for put in self.api.puts],[[lab.key,key],[lab.key],[key]])
        self.assertEqual(set(self.api.known),{key});self.assertEqual(result['failures'],[{'stage':'review-app-push','exception':'ConfigurationError'}])
        # Alone and refused, it is logged again and nothing else is held back; once accepted it is stored.
        result=lab.cycle();self.assertEqual([[i['id'] for i in put['items']] for put in self.api.puts[3:]],[[lab.key]])
        self.assertEqual(result['failures'],[{'stage':'review-app-push','exception':'ConfigurationError'}])
        self.api.refuse=set();lab.cycle();self.assertEqual(set(self.api.known),{key,lab.key})
        # Any other failure of the put is not a refusal and still ends the projection.
        with patch('mw_integration_agent.review_app.push',side_effect=ConfigurationError('RECEIPT_API_OUTCOME_UNCERTAIN')):
            with self.assertRaisesRegex(ConfigurationError,'OUTCOME_UNCERTAIN'):review_app.push_parts(Run(lab.config,lab.j,lambda *_:{}),[{'id':'x'}],[])

    def test_route_not_served_and_invalid_lists(self):
        lab=Lab(self);self.api.served=False;self.api.decision(lab.key,'yes')
        result=lab.cycle();self.assertEqual(result['failures'],[])
        self.assertEqual(self.api.review_calls(),[('GET','review-decisions',262144)],'one read, nothing applied or put')
        self.assertEqual(lab.review()['state'],'PENDING')
        for bad in ({'environment':'prod','decisions':[],'known':[]},{'environment':'dev','decisions':[{'itemId':'x'}],'known':[]},
                    {'environment':'dev','decisions':[],'known':[{'id':lab.key,'sha':1,'open':True}]},{'environment':'dev','decisions':[]},[]):
            with patch('mw_integration_agent.receipt_api.call',return_value=bad):
                with self.assertRaisesRegex(ConfigurationError,'REVIEW_APP_LIST_INVALID'):review_app.pull(lab.config)
        with patch('mw_integration_agent.receipt_api.call',return_value={'error':'invalid_request'}):
            with self.assertRaisesRegex(ConfigurationError,'REVIEW_APP_PUSH_REFUSED'):review_app.push(lab.config,[],[])
            with self.assertRaisesRegex(ConfigurationError,'REVIEW_APP_REPORT_REFUSED'):review_app.report(lab.config,{'itemId':lab.key,'requestId':REQUEST},'accepted')

    def test_answers_switch_off_projects_but_applies_nothing(self):
        lab=Lab(self,answers=False);self.api.decision(lab.key,'yes')
        lab.cycle();self.assertEqual(self.api.reports,[]);self.assertEqual(lab.review()['state'],'PENDING')
        self.assertIs(self.api.puts[0]['items'][0]['payload']['answerable'],False)

    def script(self,lab):
        """A pending request, a hold alert, an Instagram approval that posts and its result, over three cycles."""
        lab.config['receipt_hold_notice_cutoff']=CUTOFF
        lab.cycle()
        ingress=IngressJournal(lab.root/'instagram-ingress.db')
        ingress.db.execute("INSERT INTO messages(message_id,sender_id,event_timestamp,text,captured_at,status,reply_to) VALUES ('approval','456',?,'yes',?,'CAPTURED_NO_PROCESSING','sent-p')",(time.time(),time.time()))
        ingress.db.commit();ingress.close()
        lab.cycle();lab.cycle()
        return lab.review()['state'],lab.notices()

    def test_switch_off_makes_no_call_and_instagram_notices_are_identical(self):
        created=time.time()-60
        off=Lab(self,app=False,hold='AMOUNT_UNREADABLE',created=created)
        state_off,notices_off=self.script(off)
        self.assertEqual(self.api.review_calls(),[],'no review-app call with the switch off')
        for flags in ({'review_app_enabled':False,'review_app_answers_enabled':True},{'review_app_answers_enabled':True}):
            lab=Lab(self,app=False,created=created);lab.config.update(flags);lab.cycle()
        self.assertEqual(self.api.review_calls(),[],'the answers switch alone does nothing')
        self.submit.reset_mock()
        on=Lab(self,app=True,hold='AMOUNT_UNREADABLE',created=created)
        state_on,notices_on=self.script(on)
        self.assertTrue(self.api.review_calls())
        self.assertEqual((state_off,state_on),('POSTED','POSTED'))
        self.assertTrue(notices_off);self.assertEqual(notices_on,notices_off)
        # R203: the watch switch changes nothing on Instagram either (the watcher sends nothing; the cycle only writes the marker).
        self.submit.reset_mock()
        watched=Lab(self,app=True,hold='AMOUNT_UNREADABLE',created=created);watched.config['review_app_watch_enabled']=True
        state_watched,notices_watched=self.script(watched)
        self.assertEqual((state_watched,notices_watched),('POSTED',notices_off))
        self.assertEqual({n[0].split(':')[0] for n in notices_off},{'review','review-result','receipt-held'})


class ClosedTimeTests(unittest.TestCase):
    """R205: closedAt is when the review was decided, from what the agent holds, not when the item was pushed."""
    def setUp(self):
        AppCycleTests.setUp(self)  # the same patched cycle and command service
        self.created=float(int(time.time()))-7200;self.now=self.created+7000
        self.lab=Lab(self,created=self.created)
        self.lab.j.db.execute('UPDATE partner_reviews SET created_at=?,expires_at=?',(self.created,self.created+3600));self.lab.j.db.commit()

    def close(self,state,message=None,detail='',partner='p',job=None):
        self.lab.j.db.execute('UPDATE partner_reviews SET state=?,decision_message=?,detail=?,deciding_partner=?,job_id=coalesce(?,job_id) WHERE id=?',
                              (state,message,detail,partner,job,self.lab.key));self.lab.j.db.commit()

    def reply(self,message,at):
        ingress=IngressJournal(self.lab.root/'instagram-ingress.db')
        ingress.db.execute("INSERT INTO messages(message_id,sender_id,event_timestamp,text,captured_at,status,reply_to) VALUES (?,'456',?,'yes',?,'CAPTURED_NO_PROCESSING','sent-p')",(message,at,at+1))
        ingress.db.commit();ingress.close()

    def result_notice(self,state,*accepted):
        notices=NoticeJournal(self.lab.root/'partner-notices.db')
        for partner,at in zip((P,Q),accepted):
            notices.reserve('review-result:'+self.lab.key+':'+state,partner,'s','b')
            notices.db.execute('UPDATE partner_notices SET accepted_at=? WHERE event_key=? AND partner_id=?',(at,'review-result:'+self.lab.key+':'+state,partner['id']))
        notices.db.commit();notices.close()

    def at(self,now=None,pending=False):
        """closed_time in a new run; pending: the review was still PENDING when the run started."""
        run=Run(self.lab.config,self.lab.j,lambda *_:{});self.addCleanup(run.close)
        if pending:run.states[self.lab.key]='PENDING'
        return review_app.closed_time(run,dict(self.lab.review()),self.now if now is None else now)-self.created

    def test_expired_is_the_expiry_time(self):
        self.close('EXPIRED',partner=None);self.assertEqual(self.at(),3600)
        self.assertEqual(self.at(pending=True),3600,'also in the run that expires it')

    def test_instagram_answer_is_the_reply_time_whatever_state_followed(self):
        self.reply('ig-1',self.created+125.5);self.result_notice('POSTED',self.created+900)
        for state,detail in (('APPROVED',''),('REJECTED',''),('POSTED',''),('STALE','APPROVING_PARTNER_CHANGED'),('MANUAL_REQUIRED',''),('UNKNOWN',''),
                             ('APPROVED','option:1'),('SUPERSEDED','REVIEWER_REQUESTED_RECHECK')):
            with self.subTest(state=state,detail=detail):
                self.close(state,'ig-1',detail,job='job:superseded:'+self.lab.key if state=='SUPERSEDED' else 'job')
                self.assertEqual(self.at(),125.5);self.assertEqual(self.at(pending=True),125.5,'the reply time, not the run that read it')

    def test_app_answer_in_the_deciding_run_is_now_and_seen_later_is_the_result_notice(self):
        self.close('POSTED','app:'+REQUEST)
        self.assertEqual(self.at(pending=True),7000)
        run=Run(self.lab.config,self.lab.j,lambda *_:{});self.addCleanup(run.close);del run.states[self.lab.key]
        self.assertEqual(review_app.closed_time(run,dict(self.lab.review()),self.now)-self.created,7000,'created and closed in this run')
        self.result_notice('POSTED',self.created+410,self.created+405.5)
        self.assertEqual(self.at(),405.5,'the earliest delivered result notice');self.assertEqual(self.at(pending=True),7000)

    def test_automatic_policy_is_the_result_notice_and_no_source_is_created_at(self):
        from mw_integration_agent.review_cycle import AUTO_POLICY
        self.close('POSTED',detail=AUTO_POLICY,partner=None)
        self.assertEqual(self.at(),0,'no source: created_at, a lower bound')
        notices=NoticeJournal(self.lab.root/'partner-notices.db')
        notices.reserve('review-result:'+self.lab.key+':POSTED',P,'s','b');notices.reserve('review-result:'+self.lab.key+'x:POSTED',Q,'s','b')
        notices.db.execute("UPDATE partner_notices SET accepted_at=? WHERE event_key LIKE 'review-result:%x:POSTED'",(self.created+5,));notices.db.commit();notices.close()
        self.assertEqual(self.at(),0,'a notice not yet delivered, or another review\'s, is no source')
        self.result_notice('POSTED',self.created+33,self.created+31)
        self.assertEqual(self.at(),31)

    def test_superseded_is_the_reconsideration_or_the_next_review(self):
        db=self.lab.j.db
        self.close('SUPERSEDED',job='job:superseded:'+self.lab.key,partner=None)
        self.assertEqual(self.at(),0,'no reconsideration table and no later review')
        db.execute('INSERT INTO partner_reviews(id,job_id,proposal,created_at,expires_at) VALUES (?,?,?,?,?)',('n'*64,'job','{}',self.created+70,self.created+9000));db.commit()
        self.assertEqual(self.at(),70,'the job\'s next review')
        db.execute("UPDATE partner_reviews SET state='SUPERSEDED',job_id=? WHERE id=?",('job:superseded:'+'n'*64,'n'*64))
        db.execute('INSERT INTO partner_reviews(id,job_id,proposal,created_at,expires_at) VALUES (?,?,?,?,?)',('m'*64,'job',"{}",self.created+300,self.created+9000))
        db.execute('INSERT INTO partner_reviews(id,job_id,proposal,created_at,expires_at) VALUES (?,?,?,?,?)',('o'*64,'job2:superseded:x',"{}",self.created+10,self.created+9000));db.commit()
        self.assertEqual(self.at(),70,'a next review that was itself superseded since still counts; another job\'s does not')
        db.execute('UPDATE partner_reviews SET created_at=? WHERE id IN (?,?)',(self.created+4000,'n'*64,'m'*64));db.commit()
        self.assertEqual(self.at(),3600,'a next review after the expiry: never later than expires_at')
        db.execute('UPDATE partner_reviews SET created_at=? WHERE id=?',(self.created+70,'n'*64));db.commit()
        db.execute('CREATE TABLE receipt_reconsiderations (id INTEGER PRIMARY KEY,job_id TEXT NOT NULL,created_at REAL NOT NULL,previous TEXT NOT NULL)')
        for job,at in (('job',self.created-10),('other',self.created+20),('job',self.created+64),('job',self.created+50.5)):
            db.execute("INSERT INTO receipt_reconsiderations(job_id,created_at,previous) VALUES (?,?,'{}')",(job,at))
        db.commit();self.assertEqual(self.at(),50.5,'the first reconsideration of this job at or after the review')
        db.execute('DELETE FROM receipt_reconsiderations WHERE created_at>?',(self.created,))
        db.execute("INSERT INTO receipt_reconsiderations(job_id,created_at,previous) VALUES ('job',?,'{}')",(self.created+5000,));db.commit()
        self.assertEqual(self.at(),3600,'reconsidered after it had expired: never later than expires_at')

    def test_an_unreadable_source_falls_through_and_never_fails(self):
        self.close('POSTED','ig-gone');self.result_notice('POSTED',self.created+88)
        self.assertEqual(self.at(),88,'the reply row is missing: the next rule')
        self.reply('ig-gone',self.created+40);self.assertEqual(self.at(),40)
        run=Run(self.lab.config,self.lab.j,lambda *_:{});self.addCleanup(run.close)
        with patch('mw_integration_agent.state.connect',side_effect=RuntimeError('ingress unreadable')) as connect:
            for _ in range(3):self.assertEqual(review_app.closed_time(run,dict(self.lab.review()),self.now)-self.created,88)
            self.assertEqual(connect.call_count,1,'asked once per run')
        class Failing:
            def __init__(self,db):self.db=db;self.asked=0
            def execute(self,sql,*args):
                if 'DISTINCT decision_message' in sql:self.asked+=1;raise RuntimeError('journal query failed')
                return self.db.execute(sql,*args)
            def __getattr__(self,name):return getattr(self.db,name)
        run=Run(self.lab.config,self.lab.j,lambda *_:{});self.addCleanup(run.close);failing=run.db=Failing(run.db)
        for _ in range(3):self.assertEqual(review_app.closed_time(run,dict(self.lab.review()),self.now)-self.created,88,'the next rule')
        self.assertEqual(failing.asked,1,'a failing id query is tried once per run, not once per item')
        # Every lookup broken: created_at; a broken row: now. Never an exception.
        broken=type('Broken',(),{'config':self.lab.config,'states':{self.lab.key:'POSTED'},'db':None,'notices':None})()
        review=dict(self.lab.review())
        self.assertEqual(review_app.closed_time(broken,dict(review,decision_message=None,state='SUPERSEDED'),self.now),self.created)
        self.assertEqual(review_app.closed_time(broken,dict(review,expires_at='x',state='EXPIRED',decision_message=None),self.now),self.created)

    def test_clamped_between_created_and_now(self):
        self.close('POSTED','ig-early');self.reply('ig-early',self.created-500)
        self.assertEqual(self.at(),0,'a source before created_at')
        self.close('POSTED','ig-late');self.reply('ig-late',self.created+9999)
        self.assertEqual(self.at(),7000,'a source after now')
        self.close('EXPIRED',partner=None);self.assertEqual(self.at(now=self.created+100),100,'an expiry still ahead of the clock')

    def test_an_item_first_seen_closed_carries_its_true_time_and_one_closing_now_carries_now(self):
        lab=self.lab;item=lambda:next(i for i in self.api.puts[-1]['items'] if i['id']==lab.key)
        self.close('REJECTED','ig-1');self.reply('ig-1',self.created+125.5)
        before=int(time.time());lab.cycle()
        self.assertEqual((item()['state'],item()['closedAt']),('closed',review_app.stamp(self.created+125)))  # floor, as the correction's list
        self.assertNotEqual(item()['closedAt'][:13],review_app.stamp(before)[:13])
        # Composed again at another time: the same digest, and nothing is sent while the service knows it.
        run=Run(lab.config,lab.j,lambda *_:{});self.addCleanup(run.close)
        a=review_app.compose(run,now=time.time())[0];b=review_app.compose(run,now=time.time()+3600)[0]
        self.assertEqual([(i['sha'],i['closedAt']) for i in a],[(i['sha'],i['closedAt']) for i in b])
        puts=len(self.api.puts);lab.cycle();self.assertEqual(len(self.api.puts),puts)
        # A review that is open in the service and answered in the app closes in this run: now.
        other=Lab(self);self.api.known.clear();other.cycle()
        self.assertIsNone(self.api.puts[-1]['items'][0]['closedAt'])
        self.api.decision(other.key,'reject');before=int(time.time());other.cycle();after=int(time.time())
        closed=next(i for i in self.api.puts[-1]['items'] if i['id']==other.key)
        self.assertEqual(closed['state'],'closed');self.assertIn(closed['closedAt'],{review_app.stamp(t) for t in range(before,after+1)})

    def test_holds_are_unchanged(self):
        lab=Lab(self,hold='AMOUNT_UNREADABLE');lab.cycle()
        held=next(i for i in self.api.puts[-1]['items'] if i['id']==lab.hold_key())
        self.assertEqual((held['state'],held['closedAt'],held['expiresAt']),('open',None,None))
        with patch('mw_integration_agent.review_app.closed_time',side_effect=AssertionError('not for holds or open items')):
            run=Run(lab.config,lab.j,lambda *_:{});self.addCleanup(run.close)
            self.assertEqual([i['closedAt'] for i in review_app.compose(run)[0]],[None,None])


class WatchTests(unittest.TestCase):
    """R203 review-app-watch: one read of the waiting answers while an answerable item is open, then the receipt wake."""
    NOW=1796270000.0

    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);self.root=Path(tmp.name)
        self.config={'state_directory':str(self.root),'review_app_enabled':True,'review_app_answers_enabled':True,'review_app_watch_enabled':True}
        self.catalogue={'services':{'review_app':{'enabled':True},'shared_receipt_payment_api':{'enabled':True}}}
        p=patch('mw_integration_agent.config.load_controls',side_effect=lambda *_:(self.config,self.catalogue));p.start();self.addCleanup(p.stop)
        self.pulls=[];self.touches=[];self.answers={'decisions':[{'itemId':'i','requestId':REQUEST}],'known':{}};self.touched=True
        self.file(review_app.OPEN_MARKER,60)

    def file(self,name,age):
        path=self.root/name;path.write_text('x');os.utime(path,(self.NOW-age,self.NOW-age))

    def pull(self,config):
        self.pulls.append(config)
        if isinstance(self.answers,Exception):raise self.answers
        return self.answers

    def touch(self,config):
        self.touches.append(config);return self.touched

    def watch(self,later=0):return review_app.watch('c','k',pull=self.pull,touch=self.touch,now=self.NOW+later)

    def test_one_waiting_answer_is_one_touch(self):
        self.assertEqual(self.watch(),1);self.assertEqual((len(self.pulls),len(self.touches)),(1,1))
        self.answers['decisions'].append({'itemId':'j','requestId':OTHER});self.assertEqual(self.watch(),2)

    def test_the_real_touch_writes_the_receipt_wake_file_and_the_next_run_within_6_seconds_does_not_ask(self):
        from mw_integration_agent import receipt_wake
        os.utime(self.root/review_app.OPEN_MARKER)  # the real clock: a marker written now
        self.assertEqual(review_app.watch('c','k',pull=self.pull),1)
        self.assertTrue(receipt_wake.path(self.config).exists())
        self.assertIsNone(review_app.watch('c','k',pull=self.pull));self.assertEqual(len(self.pulls),1)

    def test_each_switch_or_catalogue_service_off_asks_nothing(self):
        for key in ('review_app_enabled','review_app_answers_enabled','review_app_watch_enabled'):
            for value in (False,None,'true'):
                with self.subTest(key=key,value=value),patch.dict(self.config,{key:value}):self.assertIsNone(self.watch())
            with self.subTest(missing=key):
                saved=self.config.pop(key);self.assertIsNone(self.watch());self.config[key]=saved
        for name in ('review_app','shared_receipt_payment_api'):
            for entry in ({'enabled':False},{},None):
                with self.subTest(service=name,entry=entry):
                    saved=self.catalogue['services'].pop(name)
                    if entry is not None:self.catalogue['services'][name]=entry
                    self.assertIsNone(self.watch());self.catalogue['services'][name]=saved
        self.assertEqual((self.pulls,self.touches),([],[]))
        self.assertEqual(self.watch(),1)

    def test_no_marker_or_one_older_than_15_minutes_asks_nothing(self):
        self.file(review_app.OPEN_MARKER,900);self.assertIsNone(self.watch())
        (self.root/review_app.OPEN_MARKER).unlink();self.assertIsNone(self.watch())
        self.assertEqual(self.pulls,[])
        self.file(review_app.OPEN_MARKER,899);self.assertEqual(self.watch(),1)

    def test_a_wake_in_the_last_6_seconds_asks_nothing(self):
        self.file('receipt-wake',5.9);self.assertIsNone(self.watch());self.assertEqual(self.pulls,[])
        self.file('receipt-wake',6);self.assertEqual(self.watch(),1)

    def test_a_stuck_answer_wakes_once_a_minute_not_every_tick(self):
        # The cycle cannot apply or report the answer, so it stays listed and the projection keeps the marker fresh.
        woken=[later for later in range(0,185,5) if self.watch(later)]
        self.assertEqual(woken,[0,60,120,180]);self.assertEqual((len(self.pulls),len(self.touches)),(37,4))
        # A new answer beside the stuck one wakes at once; then both wait their minute.
        self.answers['decisions'].append({'itemId':'j','requestId':OTHER})
        self.assertEqual(self.watch(185),2);self.assertIsNone(self.watch(190));self.assertIsNone(self.watch(240));self.assertEqual(self.watch(245),2)
        # Only the answers still waiting are remembered; an unreadable state file wakes (the 6 s rule still limits it).
        self.assertEqual(json.loads((self.root/review_app.WOKEN_FILE).read_text()),{REQUEST:self.NOW+245,OTHER:self.NOW+245})
        for text in ('not json','[]','{"x":"y"}'):
            (self.root/review_app.WOKEN_FILE).write_text(text);self.assertEqual(self.watch(250),2)

    def test_a_failed_touch_is_not_remembered_and_a_failed_state_write_still_wakes(self):
        self.touched=False;self.assertIsNone(self.watch());self.assertFalse((self.root/review_app.WOKEN_FILE).exists())
        self.touched=True
        with patch('mw_integration_agent.review_app.Path.write_text',side_effect=OSError('full')):self.assertEqual(self.watch(5),1)

    def watch_file(self):return json.loads((self.root/review_app.WATCH_FILE).read_text())

    def test_watch_file_counts_checks_and_wakes_by_hour_and_keeps_the_waiting_snapshot(self):
        hour=int(self.NOW//3600);self.answers['decisions'][0]['requestedAt']='2026-12-03T04:06:00.000Z'
        self.assertEqual(self.watch(),1);self.assertIsNone(self.watch(5))
        self.assertEqual(self.watch_file(),{'at':self.NOW+5,'waiting':1,'oldest':1796270760.0,'hours':{str(hour):[2,1]}})
        self.answers={'decisions':[],'known':{}};self.assertIsNone(self.watch(10))
        self.assertEqual(self.watch_file(),{'at':self.NOW+10,'waiting':0,'oldest':None,'hours':{str(hour):[3,1]}})
        # No pull, no check: switches off, an old marker, a wake in the last 6 seconds, a failed or unserved pull.
        kept=(self.root/review_app.WATCH_FILE).read_text()
        with patch.dict(self.config,{'review_app_watch_enabled':False}):self.watch(15)
        self.file('receipt-wake',-18);self.watch(20);(self.root/'receipt-wake').unlink()
        for answers in (False,OSError('down')):
            self.answers=answers;self.watch(25)
        self.assertEqual((self.root/review_app.WATCH_FILE).read_text(),kept)
        self.assertEqual(list(self.root.glob('*.tmp')),[])

    def test_watch_file_keeps_25_hours_and_survives_a_bad_file_or_a_failed_write(self):
        hour=int(self.NOW//3600);self.answers={'decisions':[],'known':{}}
        (self.root/review_app.WATCH_FILE).write_text(json.dumps({'at':1,'waiting':9,'oldest':1,'hours':{str(hour-n):[n,1] for n in range(1,40)}}))
        self.watch();hours=self.watch_file()['hours']
        self.assertEqual(sorted(hours,key=int),[str(hour-n) for n in range(24,-1,-1)]);self.assertEqual((hours[str(hour)],hours[str(hour-24)]),([1,0],[24,1]))
        for text in ('not json','[]','{"hours":[]}','{"hours":{"x":[1,2]}}','{"hours":{"1":"ab"}}'):
            (self.root/review_app.WATCH_FILE).write_text(text);self.watch()
            self.assertEqual(self.watch_file()['hours'],{str(hour):[1,0]},text)
        # A failed write changes nothing: the wake and the remembered wake are as before (R203).
        self.answers={'decisions':[{'itemId':'i','requestId':REQUEST}],'known':{}}
        with patch('mw_integration_agent.review_app.write_json',side_effect=OSError('full')):self.assertEqual(self.watch(),1)
        self.assertEqual(json.loads((self.root/review_app.WOKEN_FILE).read_text()),{REQUEST:self.NOW});self.assertEqual(len(self.touches),1)
        self.assertEqual(self.watch_file()['hours'],{str(hour):[1,0]})

    def test_nothing_waiting_or_a_failure_touches_nothing(self):
        for answers in ({'decisions':[],'known':{}},False,ConfigurationError('REVIEW_APP_LIST_INVALID'),OSError('down')):
            with self.subTest(answers=answers):
                self.answers=answers;self.assertIsNone(self.watch())
        self.assertEqual((len(self.pulls),self.touches),(4,[]))

    def test_a_failed_touch_or_unreadable_controls_is_none(self):
        self.touched=False;self.assertIsNone(self.watch());self.assertEqual(len(self.touches),1)
        with patch('mw_integration_agent.config.load_controls',side_effect=ConfigurationError('bad')):self.assertIsNone(self.watch())

    def test_the_command_is_silent_unless_it_wakes_and_always_exits_0(self):
        import contextlib
        import io
        from mw_integration_agent import cli
        for woken,printed in ((None,''),(2,'{"status": "woken", "answers": 2}\n')):
            out=io.StringIO()
            with patch('sys.argv',['mw-integration-agent','review-app-watch','--config','c','--catalogue','k']),patch('mw_integration_agent.review_app.watch',return_value=woken) as watch,\
                    patch('mw_integration_agent.audit.job',side_effect=AssertionError('wrapped in a job')),contextlib.redirect_stdout(out):
                self.assertEqual(cli.main(),0)
            watch.assert_called_once_with('c','k');self.assertEqual(out.getvalue(),printed)

    def test_mark_writes_and_removes_and_never_raises(self):
        marker=self.root/review_app.OPEN_MARKER;marker.unlink()
        self.assertTrue(review_app.mark(self.config,True));self.assertTrue(marker.exists())
        self.assertTrue(review_app.mark(self.config,False));self.assertFalse(marker.exists())
        self.assertTrue(review_app.mark(dict(self.config,review_app_watch_enabled=False),True));self.assertFalse(marker.exists())
        self.assertFalse(review_app.mark(dict(self.config,state_directory=str(self.root/'missing')),True))
        self.assertFalse(review_app.mark({},True))


class ConfigTests(unittest.TestCase):
    def example(self,**changes):
        config=load_json(ROOT/'config.example.json');config.update(changes);return config

    def test_example_has_the_three_keys_off(self):
        config=self.example()
        self.assertEqual((config['review_app_enabled'],config['review_app_answers_enabled'],config['review_app_cutoff']),(False,False,None))
        self.assertIs(config['review_app_watch_enabled'],False)
        validate_config(config)

    def test_switch_rules(self):
        for key in ('review_app_enabled','review_app_answers_enabled','review_app_watch_enabled'):
            for value in ('true',1,None):
                with self.assertRaisesRegex(ConfigurationError,key+' must be boolean'):validate_config(self.example(**{key:value}))
        with self.assertRaisesRegex(ConfigurationError,'review_app_enabled requires'):validate_config(self.example(review_app_enabled=True,review_app_cutoff=CUTOFF))
        with self.assertRaisesRegex(ConfigurationError,'review_app_answers_enabled requires review_app_enabled'):validate_config(self.example(review_app_answers_enabled=True))
        with self.assertRaisesRegex(ConfigurationError,'review_app_cutoff must include timezone'):validate_config(self.example(review_app_cutoff='2026-12-03T00:00:00'))
        validate_config(self.example(review_app_cutoff=CUTOFF))
        with self.assertRaisesRegex(ConfigurationError,'review_app_watch_enabled requires review_app_answers_enabled'):validate_config(self.example(review_app_watch_enabled=True))

    def test_catalogue_service_disabled_stops_an_enabled_projection(self):
        from mw_integration_agent.receipt_run import controls
        config=self.example(review_app_enabled=True,review_app_cutoff=CUTOFF,partner_review_enabled=True)
        catalogue=json.loads((ROOT/'service-catalogue.json').read_text())
        for service in catalogue['services'].values():service['enabled']=True
        def outcome():
            with patch('mw_integration_agent.receipt_run.load_controls',return_value=(config,catalogue)):
                try:controls('config','catalogue')
                except ConfigurationError as exc:return str(exc)
        catalogue['services']['review_app']['enabled']=False;self.assertEqual(outcome(),'REVIEW_APP_SERVICE_DISABLED')
        del catalogue['services']['review_app'];self.assertEqual(outcome(),'REVIEW_APP_SERVICE_DISABLED')
        # Not this check: with the service enabled, or with the projection switched off.
        catalogue['services']['review_app']={'enabled':True};self.assertNotEqual(outcome(),'REVIEW_APP_SERVICE_DISABLED')
        catalogue['services']['review_app']={'enabled':False};config['review_app_enabled']=False;self.assertNotEqual(outcome(),'REVIEW_APP_SERVICE_DISABLED')

    def test_api_routes_and_read_limit(self):
        config={'receipt_payment_api_enabled':False}
        for route in ('review-items','review-decisions'):
            with self.assertRaisesRegex(ConfigurationError,'RECEIPT_PAYMENT_API_DISABLED'):receipt_api.call(config,'GET',route=route)
        self.assertEqual(review_app.READ_LIMIT,262144)


if __name__=='__main__':
    unittest.main()
