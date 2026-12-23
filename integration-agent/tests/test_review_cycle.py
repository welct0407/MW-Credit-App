import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from mw_integration_agent.journal import IngressJournal
from mw_integration_agent.receipt_journal import ReceiptJournal
from mw_integration_agent.partner_notice import NoticeJournal
from mw_integration_agent.partner_review import ReviewStore
from mw_integration_agent.review_cycle import cycle
from mw_integration_agent import receipt_api
from mw_integration_agent.receipt_archive import Archive
REAL_RECEIPT_PAYLOAD=receipt_api.payload
REAL_DISPATCH=NoticeJournal.dispatch


class CycleTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.j=ReceiptJournal(self.root/'receipt-processing.db');self.addCleanup(self.j.close)
        ingress=IngressJournal(self.root/'instagram-ingress.db');ingress.close()
        self.config={'state_directory':str(self.root),'partner_review_cutoff':'2026-01-01T00:00:00+00:00','partner_review_execution_enabled':True,'receipt_payment_api_enabled':True,'receipt_environment':'dev'}
        self.b={'id':'b','username':'borrower','enabled':True,'name_en':'Test'}
        self.p={'id':'p','username':'partner','enabled':True,'language':'English','email':'test@example.invalid'}
        self.proposal={'action':'Lump Sum','borrower':self.b,'receipt':{'amount':'100.00','date':'2026-09-21','time':'12:10','reference':'TESTREF','account_id':'a','account_label':'Test'},'facts':{},'loan_id':None}
        from datetime import datetime
        from mw_integration_agent.receipt_rules import BANGKOK
        self.proposal['receipt']['date']=datetime.now(BANGKOK).date().isoformat()
        self.store=ReviewStore(self.j.db);self.key=self.store.reserve('job',self.proposal)
        self.j.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,status,created_at) VALUES ('job','message','123','','REVIEW_REQUESTED',0)")
        self.j.db.execute("UPDATE partner_reviews SET state='APPROVED',deciding_partner='p' WHERE id=?",(self.key,));self.j.db.commit()
        notices=NoticeJournal(self.root/'partner-notices.db');n=notices.reserve('review:'+self.key,self.p,'subject','body')
        notices.db.execute("UPDATE partner_notices SET ig_status='ACCEPTED',message_id='sent',recipient_id='456' WHERE id=?",(n,));notices.db.commit();notices.close()
        self.patches=[]
        for target,kwargs in [('masters',{'return_value':{'partners':[self.p],'reviewer_ids':['p'],'borrowers':[self.b],'accounts':[{'id':'a','active':True}]}}),
              ('check',{}),('facts',{'return_value':{}}),('plan',{'return_value':self.proposal}),('read_query',{'return_value':['actor@example.invalid']}),
              ('add_payment',{'create':True}),('readback',{'return_value':True})]:  # retired transport: not imported, patched as a tripwire
            p=patch('mw_integration_agent.review_cycle.'+target,**kwargs);setattr(self,target,p.start());self.addCleanup(p.stop)
        Archive(self.config,self.j,storage=object())
        def payload(config,review,proposal,asset,automatic):
            return {'actorPartnerId':review['deciding_partner'],'command':{'requestId':receipt_api.request_id('dev',review['id']),'reviewId':review['id'],'amountReceived':proposal['receipt']['amount'],'mode':'automatic' if automatic else 'reviewed'}}
        p=patch('mw_integration_agent.receipt_api.payload',side_effect=payload);self.payload=p.start();self.addCleanup(p.stop)
        def submitted(config,body):
            return {'kind':'recorded','reviewId':body['command']['reviewId'],'financialMatch':True,'originalOutcome':{'status':'posted','paymentId':'pwa:'+body['command']['requestId']}}
        p=patch('mw_integration_agent.receipt_api.submit',side_effect=submitted);self.submit=p.start();self.addCleanup(p.stop)
        p=patch('mw_integration_agent.receipt_api.status',return_value={'kind':'unresolved'});self.status=p.start();self.addCleanup(p.stop)
        p=patch('mw_integration_agent.partner_notice.NoticeJournal.dispatch');self.dispatch=p.start();self.addCleanup(p.stop)
    def run_cycle(self):return cycle(self.config,self.j,lambda *_:{'id':'123','username':'borrower'})
    def test_resend_only_accepted_notice_can_support_posting(self):
        notices=NoticeJournal(self.root/'partner-notices.db')
        notices.db.execute("UPDATE partner_notices SET ig_status='UNAVAILABLE',email_status='SENT'")
        key=notices.reserve('review:'+self.key+':resend:'+'a'*64,self.p,'resent','resent')
        notices.db.execute("UPDATE partner_notices SET ig_status='ACCEPTED',message_id='resent' WHERE id=?",(key,))
        notices.db.commit();notices.close()
        self.j.db.execute("UPDATE partner_reviews SET decision_message='approval'");self.j.db.commit()
        ingress=IngressJournal(self.root/'instagram-ingress.db')
        ingress.db.execute("INSERT INTO messages(message_id,sender_id,event_timestamp,text,captured_at,status,reply_to) VALUES ('approval','456',0,'yes',0,'CAPTURED_NO_PROCESSING','resent')")
        ingress.db.commit();ingress.close()
        self.run_cycle()
        self.assertEqual(self.submit.call_count,1)
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'POSTED')

    def test_signed_standalone_command_queues_requests_not_payment(self):
        import time
        self.j.db.execute("UPDATE partner_reviews SET state='PENDING'");self.j.db.commit()
        self.config['review_resend_cutoff']='2026-01-01T00:00:00+00:00'
        ingress=IngressJournal(self.root/'instagram-ingress.db')
        ingress.db.execute("INSERT INTO messages(message_id,sender_id,event_timestamp,text,captured_at,status,reply_to) VALUES (?,?,?,?,?,?,?)",
            ('command','456',time.time(),' ReViEw ',time.time(),'CAPTURED_NO_PROCESSING',''))
        ingress.db.commit();ingress.close()
        identity=lambda *_:{'id':'456','username':'partner'}
        first=cycle(self.config,self.j,identity);second=cycle(self.config,self.j,identity)
        self.assertEqual(first['failures'],[]);self.assertEqual(second['failures'],[])
        self.submit.assert_not_called()
        notices=NoticeJournal(self.root/'partner-notices.db')
        self.assertEqual(notices.db.execute("SELECT count(*) FROM partner_notices WHERE event_key LIKE 'review:%:resend:%'").fetchone()[0],1)
        notices.close()

    def test_approved_posts_once_then_result(self):
        self.run_cycle();self.run_cycle();self.assertEqual(self.submit.call_count,1)
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'POSTED')

    def test_one_directory_read_serves_reply_posting_and_result_notices(self):
        import time
        from mw_integration_agent.receipt_run import Directory
        class API:
            def __init__(self):self.calls=[]
            def request(self,path,query=None,body=None):
                self.calls.append(path)
                if path=='999/conversations':
                    return {'data':[{'participants':{'data':[{'id':'999','username':'business'},{'id':i,'username':n}]}}
                                    for i,n in (('123','borrower'),('456','partner'),('789','partner2'))]}
                if path=='999/messages':return {'message_id':'m-'+body['recipient']['id']}
                return {'id':path,'username':{'456':'partner','789':'partner2'}[path]}
        api=API();self.config.update(instagram_account_id='999',receipt_summary_enabled=True)
        self.masters.return_value['partners'].append(dict(self.p,id='p2',username='partner2'))
        self.j.db.execute("UPDATE partner_reviews SET state='PENDING',deciding_partner=NULL");self.j.db.commit()
        ingress=IngressJournal(self.root/'instagram-ingress.db')
        ingress.db.execute("INSERT INTO messages(message_id,sender_id,event_timestamp,text,captured_at,status,reply_to) VALUES ('approval','456',?,'yes',?,'CAPTURED_NO_PROCESSING','sent')",(time.time(),time.time()))
        ingress.db.commit();ingress.close()
        directory=Directory(self.config,api)
        with patch.object(NoticeJournal,'dispatch',new=lambda journal,item,config,rows,**kw:REAL_DISPATCH(journal,item,config,rows,api=api,**kw)):
            result=cycle(self.config,self.j,directory.identity,directory.recipient)
        self.assertEqual(result['failures'],[])
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'POSTED')
        self.assertEqual(api.calls.count('999/conversations'),1)
        self.assertEqual(sorted(c for c in api.calls if c.isdigit()),['456','789'])
        self.assertEqual(api.calls.count('999/messages'),2)

    def full_reviews(self,notices,changed=()):
        """Ids of the full partner_reviews rows (with their proposal) one notify() reads, and its failures."""
        import sqlite3
        from mw_integration_agent.review_cycle import notify
        read,failures=[],[];usual=self.j.db.row_factory
        def factory(cursor,row):
            row=sqlite3.Row(cursor,row)
            if 'proposal' in row.keys():read.append(row['id'])
            return row
        self.j.db.row_factory=factory
        try:notify(self.config,self.j,notices,lambda *_:{'id':'123','username':'borrower'},failures,changed=changed)
        finally:self.j.db.row_factory=usual
        self.assertEqual(failures,[]);return read

    def test_r242_a_full_review_is_read_only_for_a_result_handled_now(self):
        # 916 closed reviews (12 MB of proposals) were loaded twice per run; now only the ones to handle, however many are closed.
        self.j.db.execute("UPDATE partner_reviews SET state='REJECTED'");self.j.db.commit()
        notices=NoticeJournal(self.root/'partner-notices.db');self.addCleanup(notices.close)
        def results(key):return notices.db.execute('SELECT count(*) FROM partner_notices WHERE event_key LIKE ?',('review-result:'+key+':%',)).fetchone()[0]
        self.assertEqual(self.full_reviews(notices),[self.key]);self.assertEqual(results(self.key),1)
        self.assertEqual(self.full_reviews(notices),[])
        for count in (5,25):
            closed=[]
            for i in range(count):
                key=self.store.reserve(f'closed-{count}-{i}',dict(self.proposal,receipt=dict(self.proposal['receipt'],reference=f'C{count}N{i}')))
                notices.reserve('review-result:'+key+':REJECTED',self.p,'s','b');closed.append(key)
            self.j.db.executemany("UPDATE partner_reviews SET state='REJECTED' WHERE id=?",[(k,) for k in closed]);self.j.db.commit()
            self.assertEqual(self.full_reviews(notices),[])
        # A result decided in this run is read although it is reserved, and is not reserved twice.
        self.assertEqual(self.full_reviews(notices,{self.key}),[self.key]);self.assertEqual(results(self.key),1)
        # A new state of a review has its own result.
        self.j.db.execute("UPDATE partner_reviews SET state='POSTED',payment_id='pay' WHERE id=?",(self.key,));self.j.db.commit()
        self.assertEqual(self.full_reviews(notices),[self.key]);self.assertEqual(results(self.key),2)
        # Every Partner opted out: nothing is reserved, so the review stays a candidate until one opts in (as before).
        self.p['enabled']=False;self.j.db.execute("UPDATE partner_reviews SET state='STALE' WHERE id=?",(self.key,));self.j.db.commit()
        for _ in range(2):self.assertEqual(self.full_reviews(notices),[self.key]);self.assertEqual(results(self.key),2)
        self.p['enabled']=True
        self.assertEqual(self.full_reviews(notices),[self.key]);self.assertEqual(results(self.key),3);self.assertEqual(self.full_reviews(notices),[])

    def test_results_of_this_run_lead_capped_delivery(self):
        old=self.store.reserve('job3',dict(self.proposal,receipt=dict(self.proposal['receipt'],reference='OLD')))
        self.j.db.execute("UPDATE partner_reviews SET state='REJECTED' WHERE id=?",(old,));self.j.db.commit()
        pending=self.store.reserve('job2',dict(self.proposal,receipt=dict(self.proposal['receipt'],reference='OTHER')))
        notices=NoticeJournal(self.root/'partner-notices.db')
        notices.reserve('review:'+pending,self.p,'s','b')
        for i in range(3):notices.reserve(f'review-command-result:m{i}',self.p,'s','b')
        notices.close()
        self.run_cycle()
        order=[c.args[0]['event_key'] for c in self.dispatch.call_args_list]
        self.assertEqual(order[:2],['review-result:'+self.key+':POSTED','review-result:'+old+':REJECTED'])
        self.assertTrue(all(k.startswith('review-command-result:') for k in order[2:5]))
        self.assertEqual(order[5:],['review:'+pending])
        self.dispatch.reset_mock()
        notices=NoticeJournal(self.root/'partner-notices.db')
        for i in range(8):notices.reserve(f'review-command-result:n{i}',self.p,'s','b')
        notices.close();self.run_cycle()
        self.assertEqual(self.dispatch.call_count,6)

    def test_not_sent_returns_review_to_approved_and_resubmits_same_request_id(self):
        # AGT-SEND-03: a command that never reached the API releases the claim; the next cycle re-submits
        # under the same deterministic requestId. Nothing else about the row changes.
        expected='pwa:'+receipt_api.request_id('dev',self.key)
        submitted=self.submit.side_effect
        for code in ('RECEIPT_API_NOT_SENT_TOKEN','RECEIPT_API_NOT_SENT_401','RECEIPT_API_NOT_SENT_403'):
            with self.subTest(code=code):
                self.j.db.execute('UPDATE receipt_jobs SET retry_after=0');self.j.db.commit()
                self.submit.side_effect=receipt_api.NotSent(code)
                result=self.run_cycle()
                self.assertIn({'stage':'submit','exception':code},result['failures'])
                row=self.j.db.execute('SELECT state,payment_id,deciding_partner FROM partner_reviews').fetchone()
                self.assertEqual(tuple(row),('APPROVED',None,'p'))
                self.status.assert_not_called();self.readback.assert_not_called()
        self.assertEqual(self.submit.call_count,3)
        self.j.db.execute('UPDATE receipt_jobs SET retry_after=0');self.j.db.commit()
        self.assertEqual({c.args[1]['command']['requestId'] for c in self.submit.call_args_list},{expected.removeprefix('pwa:')})
        self.submit.side_effect=submitted
        self.assertEqual(self.run_cycle()['failures'],[])
        self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id FROM partner_reviews').fetchone()),('POSTED',expected))
        self.assertEqual(self.submit.call_count,4)

    def test_not_sent_retry_is_bounded_to_fifteen_minutes(self):
        import time
        from mw_integration_agent.review_cycle import NOT_SENT_RETRY_SECONDS
        self.assertEqual(NOT_SENT_RETRY_SECONDS,900)
        self.submit.side_effect=receipt_api.NotSent('RECEIPT_API_NOT_SENT_403')
        before=time.time();self.run_cycle();self.run_cycle()
        self.assertEqual(self.submit.call_count,1)  # two cycles inside the window: one submit
        job=self.j.db.execute('SELECT retry_after,detail,status FROM receipt_jobs').fetchone()
        self.assertGreaterEqual(job['retry_after'],before+900);self.assertEqual((job['detail'],job['status']),('RECEIPT_API_NOT_SENT_403','REVIEW_REQUESTED'))
        self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id FROM partner_reviews').fetchone()),('APPROVED',None))
        self.j.db.execute('UPDATE receipt_jobs SET retry_after=?',(time.time()-1,));self.j.db.commit()  # window elapsed
        self.run_cycle()
        self.assertEqual(self.submit.call_count,2)
        self.assertEqual({c.args[1]['command']['requestId'] for c in self.submit.call_args_list},{receipt_api.request_id('dev',self.key)})

    def test_not_sent_keeps_the_automatic_policy_marker(self):
        from mw_integration_agent.review_cycle import AUTO_POLICY
        self.config.update(receipt_auto_payment_enabled=True,receipt_auto_payment_cutoff='2026-01-01T00:00:00+00:00',receipt_auto_actor_partner_id='auto')
        self.j.db.execute("UPDATE partner_reviews SET deciding_partner='auto',detail=?",(AUTO_POLICY,))
        self.j.db.execute('UPDATE receipt_jobs SET created_at=?',(2000000000,));self.j.db.commit()
        self.masters.return_value['partners'].append({'id':'auto','username':'auto','enabled':True,'language':'English'})
        self.submit.side_effect=receipt_api.NotSent('RECEIPT_API_NOT_SENT_401')
        self.run_cycle()
        self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id,detail FROM partner_reviews').fetchone()),('APPROVED',None,AUTO_POLICY))
        self.j.db.execute('UPDATE receipt_jobs SET retry_after=0');self.j.db.commit()
        self.submit.side_effect=None
        self.submit.return_value={'kind':'recorded','reviewId':self.key,'financialMatch':True,'originalOutcome':{'status':'posted','paymentId':'pwa:'+receipt_api.request_id('dev',self.key)}}
        self.run_cycle()
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'POSTED')
        self.assertTrue(self.submit.call_args.args[0]['_receipt_automatic'])

    # R214 (6 Dec 2026 incident): the command service's exact pre-COMMIT 503 is NotSent, and an UNKNOWN review whose key the
    # service never saw closes as already recorded once the same payment was recorded by hand.
    def recorded_by_hand(self,count=1,**change):
        """The real duplicate guard over `count` Payments rows with the slip's facts (changed by `change`)."""
        from mw_integration_agent.payment_match import check
        r=self.proposal['receipt']
        row=dict({'status':'Posted','borrower':'b','amount':r['amount'],'date':r['date'],'account':'a','reference':r['reference']},**change)
        self.check.side_effect=check
        return patch('mw_integration_agent.payment_match.read_query',return_value=[dict(row) for _ in range(count)])

    def result_notices(self,state):
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:return notices.db.execute('SELECT count(*) FROM partner_notices WHERE event_key=?',('review-result:'+self.key+':'+state,)).fetchone()[0]
        finally:notices.close()

    def test_r214_pre_commit_503_retries_after_a_minute_then_fifteen_under_the_same_request_id(self):
        import time
        from mw_integration_agent.review_cycle import NOT_SENT_503_RETRY_SECONDS
        self.assertEqual(NOT_SENT_503_RETRY_SECONDS,60)
        marker=self.auto_review()
        self.submit.side_effect=receipt_api.NotSent('RECEIPT_API_NOT_SENT_503')
        before=time.time();result=self.run_cycle();after=time.time()
        self.assertIn({'stage':'submit','exception':'RECEIPT_API_NOT_SENT_503'},result['failures'])
        self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id,detail FROM partner_reviews').fetchone()),('APPROVED',None,marker))
        job=self.j.db.execute('SELECT retry_after,detail FROM receipt_jobs').fetchone()
        self.assertEqual(job['detail'],'RECEIPT_API_NOT_SENT_503');self.assertTrue(before+60<=job['retry_after']<=after+60)
        self.status.assert_not_called();self.readback.assert_not_called()
        self.run_cycle();self.assertEqual(self.submit.call_count,1)  # inside the minute: no second submit
        # A repeat (the job already names the 503) waits the 15 minutes.
        self.j.db.execute('UPDATE receipt_jobs SET retry_after=0');self.j.db.commit()
        before=time.time();self.run_cycle()
        self.assertEqual(self.submit.call_count,2)
        self.assertGreaterEqual(self.j.db.execute('SELECT retry_after FROM receipt_jobs').fetchone()[0],before+900)
        self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id,detail FROM partner_reviews').fetchone()),('APPROVED',None,marker))
        # Then it posts under the same deterministic request id, still as the automatic payment.
        self.j.db.execute('UPDATE receipt_jobs SET retry_after=0');self.j.db.commit()
        self.submit.side_effect=None
        self.submit.return_value={'kind':'recorded','reviewId':self.key,'financialMatch':True,'originalOutcome':{'status':'posted','paymentId':'pwa:'+receipt_api.request_id('dev',self.key)}}
        self.run_cycle()
        self.assertEqual(self.submit.call_count,3)
        self.assertEqual({c.args[1]['command']['requestId'] for c in self.submit.call_args_list},{receipt_api.request_id('dev',self.key)})
        self.assertTrue(self.submit.call_args.args[0]['_receipt_automatic'])
        self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id FROM partner_reviews').fetchone()),('POSTED','pwa:'+receipt_api.request_id('dev',self.key)))

    def test_r214_another_not_sent_after_a_503_keeps_fifteen_minutes(self):
        import time
        self.submit.side_effect=receipt_api.NotSent('RECEIPT_API_NOT_SENT_401')
        before=time.time();self.run_cycle()
        self.assertGreaterEqual(self.j.db.execute('SELECT retry_after FROM receipt_jobs').fetchone()[0],before+900)
        self.j.db.execute('UPDATE receipt_jobs SET retry_after=0');self.j.db.commit()
        self.submit.side_effect=receipt_api.NotSent('RECEIPT_API_NOT_SENT_503')
        before=time.time();self.run_cycle();after=time.time()
        self.assertTrue(before+60<=self.j.db.execute('SELECT retry_after FROM receipt_jobs').fetchone()[0]<=after+60,'a first 503 after another fault')

    def test_r214_payment_recorded_by_hand_between_attempts_is_stale_without_a_second_submit(self):
        self.auto_review()
        self.submit.side_effect=receipt_api.NotSent('RECEIPT_API_NOT_SENT_503')
        self.run_cycle()
        self.j.db.execute('UPDATE receipt_jobs SET retry_after=0');self.j.db.commit()
        with self.recorded_by_hand():self.run_cycle()
        self.assertEqual(self.submit.call_count,1)
        self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id,detail FROM partner_reviews').fetchone()),('STALE',None,'PAYMENT_ALREADY_RECORDED'))
        self.assertEqual(self.result_notices('STALE'),1)

    def test_r214_unknown_unresolved_with_the_payment_recorded_by_hand_is_stale_and_keeps_its_key(self):
        self.auto_review()
        key='pwa:'+receipt_api.request_id('dev',self.key)
        self.submit.side_effect=TimeoutError()
        self.run_cycle()
        self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id FROM partner_reviews').fetchone()),('UNKNOWN',key))
        self.assertEqual(self.result_notices('UNKNOWN'),1)
        with self.recorded_by_hand():self.run_cycle()
        self.assertEqual(self.submit.call_count,1);self.readback.assert_not_called()
        self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id,detail FROM partner_reviews').fetchone()),('STALE',key,'PAYMENT_ALREADY_RECORDED'))
        self.assertEqual(self.result_notices('STALE'),1)
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:body=notices.db.execute('SELECT body FROM partner_notices WHERE event_key=?',('review-result:'+self.key+':STALE',)).fetchone()[0]
        finally:notices.close()
        self.assertIn("A payment with this bank reference is already recorded. Don't record it again.",body)
        # Settled: later cycles neither reconcile nor send, and the notice is not reserved again.
        with self.recorded_by_hand():self.run_cycle()
        self.assertEqual(self.status.call_count,2);self.assertEqual(self.submit.call_count,1);self.assertEqual(self.result_notices('STALE'),1)

    def test_r214_unknown_stays_unknown_without_an_exact_match_or_an_exact_unresolved_answer(self):
        from mw_integration_agent.config import ConfigurationError
        key='pwa:'+receipt_api.request_id('dev',self.key)
        unresolved={'kind':'unresolved'}
        # (case, Payments rows, row change, status answer): POSSIBLE_EXISTING_PAYMENT_REVIEW, no payment, or another answer.
        cases=[('no payment',0,{},unresolved),
               ('different account',1,{'account':'other'},unresolved),
               ('different amount',1,{'amount':'99.00'},unresolved),
               ('different borrower',1,{'borrower':'other'},unresolved),
               ('not posted',1,{'status':'Voided'},unresolved),
               ('two payments',2,{},unresolved),
               ('not exactly unresolved',1,{},{'kind':'unresolved','reviewId':self.key}),
               ('recorded but not posted',1,{},{'kind':'recorded','reviewId':self.key,'financialMatch':False,'originalOutcome':{'status':'posted','paymentId':key}}),
               ('status outage',1,{},ConfigurationError('RECEIPT_API_OUTCOME_UNCERTAIN'))]
        self.readback.return_value=False
        for name,count,change,answer in cases:
            with self.subTest(case=name):
                self.j.db.execute("UPDATE partner_reviews SET state='UNKNOWN',payment_id=?",(key,));self.j.db.commit()
                self.status.reset_mock(side_effect=True,return_value=True)
                if isinstance(answer,Exception):self.status.side_effect=answer
                else:self.status.return_value=answer
                with self.recorded_by_hand(count,**change):self.run_cycle()
                self.status.assert_called_once()
                self.submit.assert_not_called()
                self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id FROM partner_reviews').fetchone()),('UNKNOWN',key))

    def test_r214_igr_and_close_reviews_stay_unknown_with_a_matching_payment(self):
        self.readback.return_value=False
        self.j.db.execute("UPDATE partner_reviews SET state='UNKNOWN',payment_id=?",('igr:'+self.key[:48],));self.j.db.commit()
        with self.recorded_by_hand():self.run_cycle()
        self.status.assert_not_called();self.submit.assert_not_called()
        self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id FROM partner_reviews').fetchone()),('UNKNOWN','igr:'+self.key[:48]))
        close=dict(self.proposal,action='Loan Close',loan_id='L-1',close={'amount':'100','planHash':'a'*64,'sourceVersion':'b'*64})
        key='pwa:'+receipt_api.close_request_id('dev',self.key)
        self.j.db.execute("UPDATE partner_reviews SET state='UNKNOWN',payment_id=?,proposal=?",(key,json.dumps(close)));self.j.db.commit()
        with self.recorded_by_hand(),patch('mw_integration_agent.receipt_api.close_status',return_value={'kind':'unresolved'}) as close_status, \
             patch('mw_integration_agent.receipt_api.submit_close') as submit_close:
            self.run_cycle()
            close_status.assert_called_once();submit_close.assert_not_called()
        self.submit.assert_not_called()
        self.assertEqual(tuple(self.j.db.execute('SELECT state,payment_id FROM partner_reviews').fetchone()),('UNKNOWN',key))

    def test_unknown_never_retries_add(self):
        self.submit.side_effect=TimeoutError();self.readback.return_value=False
        self.run_cycle();self.run_cycle();self.assertEqual(self.submit.call_count,1)
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'UNKNOWN')
    def test_changed_facts_no_write(self):
        self.plan.return_value={'changed':True};self.run_cycle();self.submit.assert_not_called()
    def test_manual_no_write_even_approved(self):
        self.proposal['action']='Loan Close'
        self.j.db.execute('UPDATE partner_reviews SET proposal=?',(json.dumps(self.proposal),));self.j.db.commit()
        self.run_cycle();self.submit.assert_not_called()
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'MANUAL_REQUIRED')

    def overpayment(self,new_policy=True):
        self.proposal['action']='Overpayment review'
        if new_policy:self.proposal['approved_allocation_method']='Lump Sum'
        self.j.db.execute('UPDATE partner_reviews SET proposal=?',(json.dumps(self.proposal),));self.j.db.commit()

    def test_approved_overpayment_posts_full_amount_once(self):
        self.overpayment();self.run_cycle();self.run_cycle()
        self.assertEqual(self.submit.call_count,1)
        self.assertTrue(self.submit.call_args.args[0]['_receipt_reviewer_approved'])
        self.assertEqual(self.payload.call_args.args[2]['receipt']['amount'],'100.00')
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'POSTED')

    def test_old_manual_only_overpayment_approval_stays_manual(self):
        self.overpayment(False);self.run_cycle();self.submit.assert_not_called()
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'MANUAL_REQUIRED')

    def test_overpayment_pending_rejected_or_automatic_never_posts(self):
        self.overpayment()
        for state in ('PENDING','REJECTED'):
            self.j.db.execute('UPDATE partner_reviews SET state=?',(state,));self.j.db.commit()
            self.run_cycle();self.submit.assert_not_called()
        from mw_integration_agent.review_cycle import AUTO_POLICY
        self.j.db.execute("UPDATE partner_reviews SET state='APPROVED',detail=?",(AUTO_POLICY,));self.j.db.commit()
        self.run_cycle();self.submit.assert_not_called()

    def test_overpayment_unknown_never_repeats_add(self):
        self.overpayment();self.readback.return_value=False
        self.submit.side_effect=TimeoutError()
        self.run_cycle();self.run_cycle();self.assertEqual(self.submit.call_count,1)

    def test_overpayment_changed_facts_or_reviewer_removed_blocks_add(self):
        self.overpayment();self.plan.return_value={'changed':True}
        self.run_cycle();self.submit.assert_not_called()
        self.j.db.execute("UPDATE partner_reviews SET state='APPROVED'");self.j.db.commit()
        self.masters.return_value['reviewer_ids']=[]
        self.run_cycle();self.submit.assert_not_called()
    def test_disabled_execution_no_write(self):
        self.config['partner_review_execution_enabled']=False;self.run_cycle();self.submit.assert_not_called()
    def test_reviewer_removed_after_approval_no_write(self):
        self.masters.return_value['reviewer_ids']=[]
        self.run_cycle();self.submit.assert_not_called()
        self.assertEqual(self.j.db.execute('SELECT state,detail FROM partner_reviews').fetchone()[:],('STALE','APPROVING_REVIEWER_REMOVED'))
    def validated_job(self):
        import time
        self.j.db.execute("UPDATE partner_reviews SET state='SUPERSEDED',job_id='old'")
        self.j.db.execute("UPDATE receipt_jobs SET id='new-job',status='VALIDATED',created_at=?,result=?",(time.time(),json.dumps({'receipt':self.proposal['receipt'],'borrower':self.b})))
        self.j.db.commit()

    def enable_auto(self):
        self.config.update(receipt_auto_payment_enabled=True,receipt_auto_payment_cutoff='2026-01-01T00:00:00+00:00',
                           receipt_auto_actor_partner_id='p')

    def test_auto_posts_without_reviewer_or_request_and_restarts_safely(self):
        self.validated_job();self.enable_auto();self.masters.return_value['reviewer_ids']=[]
        self.run_cycle();self.run_cycle()
        self.assertEqual(self.submit.call_count,1)
        self.assertTrue(self.submit.call_args.args[0]['_receipt_automatic'])
        self.assertEqual(self.submit.call_args.args[1]['actorPartnerId'],'p')
        row=self.j.db.execute("SELECT id,state,decision_message FROM partner_reviews WHERE job_id='new-job'").fetchone()
        self.assertEqual(row['state'],'POSTED');self.assertIsNone(row['decision_message'])
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:self.assertIsNone(notices.db.execute('SELECT 1 FROM partner_notices WHERE event_key=?',('review:'+row['id'],)).fetchone())
        finally:notices.close()

    def test_auto_unknown_never_repeats_payment(self):
        self.validated_job();self.enable_auto();self.readback.return_value=False
        self.submit.side_effect=TimeoutError()
        self.run_cycle();self.run_cycle();self.assertEqual(self.submit.call_count,1)

    def test_real_plan_partial_charge_above_small_principal_uses_automatic_executor(self):
        from mw_integration_agent.review_proposal import plan
        self.proposal['receipt']['amount']='1500.00'
        day=self.proposal['receipt']['date']
        self.facts.return_value={'loans':[
            {'id':key,'loan_key':key,'status':'ยังไม่ปิดยอด','type':'ดอกเบี้ยรายวัน',
             'auto':True,'principal':principal,'daily':'100','date':day}
            for key,principal in [('large','5000'),('small','1000')]],
            'charges':[{'loan':key,'date':day,'principal':'0','interest':amount}
                       for key,amount in [('large','2000'),('small','0')]]}
        self.plan.side_effect=plan
        self.validated_job();self.enable_auto();self.masters.return_value['reviewer_ids']=[]
        self.run_cycle();self.run_cycle()
        self.assertEqual(self.submit.call_count,1)
        self.assertEqual(self.payload.call_args.args[2]['action'],'Lump Sum')
        self.assertTrue(self.submit.call_args.args[0]['_receipt_automatic'])
        row=self.j.db.execute("SELECT state,decision_message FROM partner_reviews WHERE job_id='new-job'").fetchone()
        self.assertEqual(row['state'],'POSTED');self.assertIsNone(row['decision_message'])

    def test_auto_manual_actions_still_request_review(self):
        for action in ('Loan Close','Overpayment review'):
            with self.subTest(action=action):
                self.proposal['action']=action
                # Pure policy check ensures no manual action is auto-authorized.
                from mw_integration_agent.review_cycle import automatic_payment
                self.enable_auto()
                self.assertFalse(automatic_payment(self.config,{'created_at':9999999999},self.proposal))
        self.validated_job();self.run_cycle();self.submit.assert_not_called()
        self.assertEqual(self.j.db.execute("SELECT state FROM partner_reviews WHERE job_id='new-job'").fetchone()[0],'PENDING')

    def test_auto_duplicate_or_changed_facts_blocks_post(self):
        from mw_integration_agent.receipt_rules import ReceiptInvalid
        self.validated_job();self.enable_auto()
        self.check.side_effect=[None,ReceiptInvalid('PAYMENT_ALREADY_RECORDED')]
        self.run_cycle();self.submit.assert_not_called()
        self.assertEqual(self.j.db.execute("SELECT state FROM partner_reviews WHERE job_id='new-job'").fetchone()[0],'STALE')

    def test_auto_repeated_amount_with_different_reference_posts_once(self):
        from mw_integration_agent.payment_match import check
        self.validated_job();self.enable_auto();self.check.side_effect=check
        r=self.proposal['receipt']
        earlier={'status':'Posted','borrower':'b','amount':r['amount'],'date':r['date'],
                 'account':'a','reference':'OTHERREF','minute':r['date']+' '+r['time']}
        with patch('mw_integration_agent.payment_match.read_query',return_value=[earlier]):
            self.run_cycle();self.run_cycle()
        self.assertEqual(self.submit.call_count,1)

    def test_auto_same_reference_never_posts_again(self):
        from mw_integration_agent.payment_match import check
        self.validated_job();self.enable_auto();self.check.side_effect=check
        r=self.proposal['receipt']
        earlier={'status':'Posted','borrower':'b','amount':r['amount'],'date':r['date'],
                 'account':'a','reference':r['reference'],'minute':None}
        with patch('mw_integration_agent.payment_match.read_query',return_value=[earlier]):
            self.run_cycle();self.run_cycle()
        self.submit.assert_not_called()

    def held_job(self):
        self.validated_job()
        self.config['receipt_hold_notice_cutoff']='2026-01-01T00:00:00+00:00'
        self.j.db.execute("UPDATE receipt_jobs SET status='REVIEW',detail='POSSIBLE_EXISTING_PAYMENT_REVIEW'")
        self.j.db.commit()

    def hold_notices(self):
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:return [dict(r) for r in notices.db.execute("SELECT * FROM partner_notices WHERE event_key LIKE 'receipt-held:%'")]
        finally:notices.close()

    def test_held_receipt_notifies_only_reviewer_once_and_never_posts(self):
        self.held_job();self.masters.return_value['partners'].append(dict(self.p,id='other'))
        self.run_cycle();self.run_cycle()
        rows=self.hold_notices();self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]['partner_id'],'p');self.assertIn('bank reference',rows[0]['body'])
        self.assertIn("Can't approve here.",rows[0]['body']);self.submit.assert_not_called()
        self.assertIsNone(self.j.db.execute("SELECT 1 FROM partner_reviews WHERE job_id='new-job'").fetchone())
        from mw_integration_agent.partner_notice import display_notice
        self.assertTrue(display_notice(rows[0])[0].startswith('⚠️'))

    def test_unresolved_old_hold_is_surfaced_without_replaying_and_missing_reviewer_waits(self):
        self.held_job();self.config['receipt_hold_notice_cutoff']='2099-01-01T00:00:00+00:00'
        self.masters.return_value['reviewer_ids']=[]
        self.run_cycle();self.assertEqual(self.hold_notices(),[])
        self.masters.return_value['reviewer_ids']=['p']
        self.run_cycle();self.assertEqual(len(self.hold_notices()),1)
        self.submit.assert_not_called()

    def test_readback_outage_keeps_unknown_and_still_queues_reconciliation_notice(self):
        self.readback.side_effect=RuntimeError('private response')
        result=self.run_cycle();self.run_cycle()
        self.assertEqual(self.submit.call_count,1)
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'UNKNOWN')
        self.assertTrue(result['failures'])
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:self.assertEqual(notices.db.execute("SELECT count(*) FROM partner_notices WHERE event_key LIKE 'review-result:%:UNKNOWN'").fetchone()[0],1)
        finally:notices.close()

    def test_malformed_job_does_not_block_other_automatic_payment(self):
        self.validated_job();self.enable_auto()
        self.j.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,status,created_at,result) VALUES ('bad','bad','123','','VALIDATED',9999999999,'not-json')");self.j.db.commit()
        result=self.run_cycle()
        self.assertEqual(self.submit.call_count,1);self.assertTrue(result['failures'])
        self.assertEqual(self.j.db.execute("SELECT status FROM receipt_jobs WHERE id='bad'").fetchone()[0],'REVIEW')

    def test_interrupted_reservation_with_changed_facts_becomes_stale(self):
        self.j.db.execute("UPDATE receipt_jobs SET status='VALIDATED',created_at=9999999999,result=?",(json.dumps({'receipt':self.proposal['receipt'],'borrower':self.b}),))
        self.j.db.execute("UPDATE partner_reviews SET state='PENDING'");self.j.db.commit()
        self.plan.return_value=dict(self.proposal,facts={'changed':True})
        self.run_cycle();self.submit.assert_not_called()
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'STALE')
        self.assertEqual(self.j.db.execute('SELECT status FROM receipt_jobs').fetchone()[0],'REVIEW_REQUESTED')

    def test_partial_cycle_failure_has_nonzero_service_exit(self):
        from mw_integration_agent.cli import build_parser,execute
        args=build_parser().parse_args(['receipt-cycle','--config','unused','--catalogue','unused'])
        with patch('mw_integration_agent.receipt_run.run',return_value={'failures':[{'stage':'delivery'}]}),patch('builtins.print'):
            self.assertEqual(execute(args),2)

    def test_broken_saved_payload_and_identity_outage_still_alert(self):
        self.held_job()
        self.j.db.execute("UPDATE receipt_jobs SET result='not-json'");self.j.db.commit()
        with patch('mw_integration_agent.receipt_hold.receipt_borrower',side_effect=RuntimeError('unavailable')):
            self.run_cycle()
        self.assertEqual(len(self.hold_notices()),1);self.submit.assert_not_called()

    def test_notice_failure_does_not_block_other_partner(self):
        self.masters.return_value['partners'].append(dict(self.p,id='other',username='other'))
        self.dispatch.side_effect=[RuntimeError('unavailable'),None]
        result=self.run_cycle()
        self.assertEqual(self.dispatch.call_count,2);self.assertEqual(result['failures'],[])
        self.assertTrue(result['notification_failures'])

    def test_removed_reviewer_cannot_receive_queued_hold(self):
        self.held_job();self.run_cycle();self.dispatch.reset_mock()
        self.masters.return_value['reviewer_ids']=[]
        self.run_cycle();self.dispatch.assert_not_called()
        self.assertEqual(self.hold_notices()[0]['ig_status'],'REVIEW')

    def test_resolved_hold_suppresses_queued_alert(self):
        self.held_job();self.run_cycle();self.dispatch.reset_mock()
        self.j.db.execute("UPDATE receipt_jobs SET status='DUPLICATE'");self.j.db.commit()
        self.run_cycle();self.dispatch.assert_not_called()
        self.assertEqual(self.hold_notices()[0]['ig_status'],'REVIEW')

    # R135: copies the `review` command resends of an active hold.
    def resent_hold(self):
        from mw_integration_agent.receipt_hold import event_key
        job=dict(self.j.db.execute("SELECT * FROM receipt_jobs WHERE id='new-job'").fetchone())
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:
            notices.reserve(event_key(job)+':resend:'+'a'*64,self.p,'subject','1/1 · body')
            return event_key(job)+':resend:'+'a'*64
        finally:notices.close()

    def test_resent_hold_is_dispatched_while_held_and_parked_once_rejected(self):
        self.held_job();self.run_cycle();self.dispatch.reset_mock()
        key=self.resent_hold()
        self.run_cycle()
        self.assertIn(key,[c.args[0]['event_key'] for c in self.dispatch.call_args_list])  # dispatch is mocked: the original stays due too
        self.dispatch.reset_mock()
        self.j.db.execute("UPDATE receipt_jobs SET status='REJECTED'");self.j.db.commit()
        self.run_cycle();self.dispatch.assert_not_called()
        copy=[n for n in self.hold_notices() if n['event_key']==key][0]
        self.assertEqual((copy['ig_status'],copy['detail']),('REVIEW','HOLD_RESOLVED_OR_REVIEWER_REMOVED'))

    def test_resent_hold_for_a_changed_reason_is_parked(self):
        self.held_job();self.run_cycle();key=self.resent_hold();self.dispatch.reset_mock()
        self.j.db.execute("UPDATE receipt_jobs SET detail='AMOUNT_UNREADABLE'");self.j.db.commit()
        self.run_cycle()
        self.assertNotIn(key,[c.args[0]['event_key'] for c in self.dispatch.call_args_list])
        self.assertEqual([n['detail'] for n in self.hold_notices() if n['event_key']==key],['HOLD_RESOLVED_OR_REVIEWER_REMOVED'])

    def message(self,message_id,text,reply_to=''):
        import time
        ingress=IngressJournal(self.root/'instagram-ingress.db')
        ingress.db.execute("INSERT INTO messages(message_id,sender_id,event_timestamp,text,captured_at,status,reply_to) VALUES (?,?,?,?,?,?,?)",
            (message_id,'456',time.time(),text,time.time(),'CAPTURED_NO_PROCESSING',reply_to))
        ingress.db.commit();ingress.close()

    def test_review_command_resends_hold_and_reject_on_the_copy_clears_it(self):
        self.held_job();self.config.update(review_resend_cutoff='2026-01-01T00:00:00+00:00',receipt_hold_reply_cutoff='2026-01-01T00:00:00+00:00')
        identity=lambda config,sender:{'id':sender,'username':{'456':'partner','123':'borrower'}[sender]}
        self.message('command',' Review ')
        self.assertEqual(cycle(self.config,self.j,identity)['failures'],[])
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:
            [copy]=notices.db.execute("SELECT * FROM partner_notices WHERE event_key LIKE 'receipt-held:%:resend:%'").fetchall()
            # R175 (Echo E-HOLD-01): the counter, then the reason; how long it has been held is line 2.
            self.assertTrue(copy['body'].startswith('1/1 · Slip held: '));self.assertIn('\nStill held since ',copy['body'])
            self.assertIn('\nTest · ฿100 (read from the slip, not verified)\n',copy['body'])
            ack=notices.db.execute("SELECT body FROM partner_notices WHERE event_key LIKE 'review-command-result:%'").fetchone()[0]
            self.assertTrue(ack.startswith('Review list: 1 held receipt.'))
            notices.db.execute("UPDATE partner_notices SET ig_status='ACCEPTED',message_id='copy',recipient_id='456' WHERE id=?",(copy['id'],));notices.db.commit()
        finally:notices.close()
        self.message('reject','Reject','copy')
        self.assertEqual(cycle(self.config,self.j,identity)['failures'],[])
        self.assertEqual(self.j.db.execute("SELECT status FROM receipt_jobs WHERE id='new-job'").fetchone()[0],'REJECTED')
        self.assertEqual(self.j.db.execute("SELECT outcome FROM partner_review_replies WHERE message_id='reject'").fetchone()[0],'HOLD_REJECTED')
        self.submit.assert_not_called()

    def test_review_sent_as_a_reply_is_not_a_command(self):
        self.held_job();self.config['review_resend_cutoff']='2026-01-01T00:00:00+00:00'
        self.message('not-command','review','unrelated')
        self.run_cycle()
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:self.assertEqual(notices.db.execute("SELECT count(*) FROM partner_notices WHERE event_key LIKE '%:resend:%' OR event_key LIKE 'review-command-result:%'").fetchone()[0],0)
        finally:notices.close()
        self.assertIsNone(self.j.db.execute("SELECT 1 FROM partner_review_replies WHERE message_id='not-command'").fetchone())

    def test_unverified_identity_and_unreadable_extraction_still_alert_reviewer(self):
        self.held_job();self.p['language']='ไทย'
        self.j.db.execute("UPDATE receipt_jobs SET result=?,detail='AMOUNT_UNREADABLE'",(json.dumps({'extraction':{'amount':None}}),));self.j.db.commit()
        from mw_integration_agent.config import ConfigurationError
        with patch('mw_integration_agent.receipt_hold.receipt_borrower',side_effect=ConfigurationError('unavailable')):
            self.run_cycle()
        row=self.hold_notices()[0];self.assertIn('อ่านจำนวนเงิน',row['body']);self.assertIn('ไม่ทราบ',row['body'])
        self.assertLess(len(row['body']),1000);self.submit.assert_not_called()

    def test_auto_no_conversion_of_old_pending_review(self):
        self.enable_auto()
        self.j.db.execute("UPDATE partner_reviews SET state='PENDING'");self.j.db.commit()
        self.run_cycle();self.submit.assert_not_called()

    def test_auto_disabled_after_reservation_does_not_post(self):
        self.enable_auto()
        from mw_integration_agent.review_cycle import AUTO_POLICY
        self.j.db.execute('UPDATE partner_reviews SET detail=?',(AUTO_POLICY,));self.j.db.commit()
        self.config['receipt_auto_payment_enabled']=False
        self.run_cycle();self.submit.assert_not_called()

    def unidentified_job(self):
        self.validated_job()
        result={'receipt':self.proposal['receipt'],'borrower':self.b,'unidentified_sender':True,'group_borrower_ids':['b'],
                'payer_borrower_id':'b','payer_step':'name'}
        self.j.db.execute('UPDATE receipt_jobs SET result=?',(json.dumps(result),));self.j.db.commit()

    def test_r151_unidentified_sender_is_never_an_automatic_payment(self):
        from mw_integration_agent.review_cycle import automatic_payment
        self.unidentified_job();self.enable_auto()
        job=self.j.db.execute("SELECT * FROM receipt_jobs WHERE id='new-job'").fetchone()
        self.assertFalse(automatic_payment(self.config,job,self.proposal))
        self.j.db.execute("UPDATE receipt_jobs SET result=?",(json.dumps({'unidentified_sender':False}),))
        self.assertTrue(automatic_payment(self.config,self.j.db.execute("SELECT * FROM receipt_jobs WHERE id='new-job'").fetchone(),self.proposal))
        self.unidentified_job()
        self.run_cycle();self.run_cycle()
        self.submit.assert_not_called()
        row=self.j.db.execute("SELECT id,state FROM partner_reviews WHERE job_id='new-job'").fetchone()
        self.assertEqual(row['state'],'PENDING')
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:body=notices.db.execute('SELECT body FROM partner_notices WHERE event_key=?',('review:'+row['id'],)).fetchone()[0]
        finally:notices.close()
        self.assertIn('\nSender is not a known borrower; matched by the payer name on the slip.\n\nReply with one word:\n',body)

    def test_r151_reserved_automatic_review_of_an_unidentified_sender_never_posts(self):
        from mw_integration_agent.review_cycle import AUTO_POLICY
        self.unidentified_job();self.enable_auto()
        key=self.store.reserve('new-job',self.proposal)
        self.j.db.execute("UPDATE partner_reviews SET state='APPROVED',deciding_partner='p',detail=? WHERE id=?",(AUTO_POLICY,key));self.j.db.commit()
        self.run_cycle();self.submit.assert_not_called()
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews WHERE id=?',(key,)).fetchone()[0],'APPROVED')

    def request_outcome(self):
        from mw_integration_agent.review_resend import pending_items
        job=self.j.db.execute("SELECT status,detail FROM receipt_jobs WHERE id='new-job'").fetchone()
        rows=self.j.db.execute("SELECT state FROM partner_reviews WHERE job_id='new-job'").fetchall()
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:keys=[r['event_key'].split(':')[0]+':'+r['partner_id'] for r in notices.db.execute(
                "SELECT event_key,partner_id FROM partner_notices WHERE event_key<>?",('review:'+self.key,))]
        finally:notices.close()
        items=pending_items(self.j.db,self.config,{'event_timestamp':9e9},0)
        return tuple(job),[r[0] for r in rows],sorted(keys),[(kind,row['id']) for _,kind,row in items]

    def test_r152_a_request_that_cannot_be_built_leaves_a_plain_hold(self):
        # R152: the review is reserved only after every request was built; a too-long request leaves no PENDING review,
        # no request notice, and the hold alert and the `review` command list it as a hold.
        self.config['receipt_hold_notice_cutoff']='2026-01-01T00:00:00+00:00'
        for case in ('standard','corrected'):
            with self.subTest(case=case):
                self.validated_job()
                self.j.db.execute("DELETE FROM partner_reviews WHERE job_id<>'old'")
                if case=='corrected':
                    # R175 (Archie E-X-01): the request fits BODY_LIMIT exactly; its corrected line (and the unclear
                    # re-ask, which is longer) does not, so nothing is reserved.
                    from mw_integration_agent.partner_notice import BODY_LIMIT
                    from mw_integration_agent.partner_review import request_text
                    self.j.db.execute("UPDATE receipt_jobs SET detail='REVIEWER_REQUESTED_RECHECK'")
                    self.b['name_en']='x'
                    self.b['name_en']='x'*(BODY_LIMIT-len(request_text(self.proposal,'English')[1])+1)
                    self.assertEqual(len(request_text(self.proposal,'English')[1]),BODY_LIMIT)
                else:
                    self.b['name_en']='x'*1000
                self.j.db.commit()
                notices=NoticeJournal(self.root/'partner-notices.db')
                with notices.db:notices.db.execute("DELETE FROM partner_notices WHERE event_key<>?",('review:'+self.key,))
                notices.close()
                self.run_cycle()
                job,rows,keys,items=self.request_outcome()
                self.assertEqual(rows,[]);self.assertEqual(job,('REVIEW','REVIEW_REQUEST_TOO_LONG'))
                self.assertEqual(keys,['receipt-held:p']);self.assertEqual(items,[('hold','new-job')])
                self.submit.assert_not_called()
        self.assertIn('Slip held: the approval request was too long to send by Instagram.\n',self.hold_notices()[0]['body'])

    def test_r152_a_second_recipient_that_fails_reserves_nothing_for_either(self):
        self.config['receipt_hold_notice_cutoff']='2026-01-01T00:00:00+00:00'
        thai=dict(self.p,id='q',username='thai',language='ไทย')
        self.masters.return_value['partners'].append(thai);self.masters.return_value['reviewer_ids']=['p','q']
        self.b['name_th']='ก'*1000
        self.validated_job();self.run_cycle()
        job,rows,keys,items=self.request_outcome()
        self.assertEqual((job,rows),(('REVIEW','REVIEW_REQUEST_TOO_LONG'),[]))
        self.assertEqual(keys,['receipt-held:p','receipt-held:q']);self.assertEqual(items,[('hold','new-job')])
        # The ordinary path is unchanged: one PENDING review and one request per reviewer.
        self.b['name_th']='ชา'
        self.j.db.execute("UPDATE receipt_jobs SET status='VALIDATED',detail=''");self.j.db.commit()
        self.run_cycle()
        job,rows,keys,items=self.request_outcome()
        self.assertEqual((job[0],rows),('REVIEW_REQUESTED',['PENDING']))
        self.assertEqual(keys,['receipt-held:p','receipt-held:q','review:p','review:q'])
        self.assertEqual([kind for kind,_ in items],['review'])

    def test_r173_a_recheck_that_plans_the_same_proposal_asks_again(self):
        # R173 (PROD, 18 November 2026): the Reviewer replied 3 without editing the charges, so the new plan equalled the
        # superseded one. Its review id was the superseded row's, the insert was ignored and the job sat in
        # REVIEW_REQUESTED with no review (stalled_jobs 1) and no corrected request.
        import time
        from mw_integration_agent.receipt_health import assess
        self.validated_job();self.run_cycle()
        first=self.review('new-job');self.assertEqual(first['state'],'PENDING')
        for attempt in (1,2):
            with self.j.db:
                outcome=self.store._recheck(self.review('new-job'),self.p,{'message_id':f'recheck-{attempt}'},time.time())
            self.assertEqual(outcome,'RECHECK_QUEUED')
            self.run_cycle()
            job=self.j.db.execute("SELECT status,detail FROM receipt_jobs WHERE id='new-job'").fetchone()
            self.assertEqual(tuple(job),('REVIEW_REQUESTED','REVIEWER_REQUESTED_RECHECK'))
            row=self.review('new-job');self.assertEqual(row['state'],'PENDING')
            ids=[r[0] for r in self.j.db.execute("SELECT id FROM partner_reviews WHERE job_id LIKE 'new-job%'")]
            self.assertEqual(len(ids),attempt+1);self.assertEqual(len(set(ids)),attempt+1)
            self.assertEqual(json.loads(row['proposal']),json.loads(first['proposal']))
            request=self.notice_rows('review:'+row['id'])
            self.assertEqual(len(request),1);self.assertTrue(request[0]['body'].startswith('Updated request: use this one, not the earlier message\n'))
            self.assertEqual(request[0]['body'].count('Updated request'),1)
            jobs=[dict(r) for r in self.j.db.execute('SELECT id,status,detail,created_at FROM receipt_jobs')]
            reviews=[dict(r) for r in self.j.db.execute("SELECT id,job_id,state,created_at FROM partner_reviews WHERE state<>'SUPERSEDED'")]
            sent=[{'event_key':'review:'+row['id'],'ig_status':'ACCEPTED','email_status':'PENDING'}]
            self.assertEqual(assess(jobs,reviews,sent,time.time()+400)['stalled_jobs'],0)
        self.submit.assert_not_called()

    def test_auto_cutoff_keeps_earlier_validated_receipt_in_review(self):
        self.validated_job();self.enable_auto();self.config['receipt_auto_payment_cutoff']='2099-01-01T00:00:00+00:00'
        self.run_cycle();self.submit.assert_not_called()

    def test_success_only_enabled_partners(self):
        self.masters.return_value['partners'].append(dict(self.p,id='disabled',enabled=False))
        self.run_cycle()
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:self.assertEqual({r[0] for r in notices.db.execute("SELECT partner_id FROM partner_notices WHERE event_key LIKE 'review-result:%'")},{'p'})
        finally:notices.close()
    def test_no_result_of_any_state_for_disabled_partner(self):
        self.masters.return_value['partners'].append(dict(self.p,id='disabled',username='disabled',enabled=False))
        for state in ('REJECTED','MANUAL_REQUIRED','STALE','EXPIRED','UNKNOWN'):
            key=self.store.reserve('job-'+state,dict(self.proposal,receipt=dict(self.proposal['receipt'],reference=state)))
            self.j.db.execute("UPDATE partner_reviews SET state=? WHERE id=?",(state,key))
        self.j.db.commit()
        self.run_cycle()
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:self.assertEqual({r[0] for r in notices.db.execute("SELECT partner_id FROM partner_notices WHERE event_key LIKE 'review-result:%'")},{'p'})
        finally:notices.close()
    def test_reserved_result_to_partner_disabled_later_is_marked_not_sent(self):
        self.j.db.execute("UPDATE partner_reviews SET state='REJECTED'");self.j.db.commit()
        notices=NoticeJournal(self.root/'partner-notices.db')
        key=notices.reserve('review-result:'+self.key+':REJECTED',self.p,'s','b');notices.close()
        self.masters.return_value['partners'][0]=dict(self.p,enabled=False)
        self.run_cycle();self.dispatch.assert_not_called()
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:self.assertEqual(tuple(notices.db.execute('SELECT ig_status,detail FROM partner_notices WHERE id=?',(key,)).fetchone()),('REVIEW','PARTNER_DISABLED'))
        finally:notices.close()
    def test_partner_opted_in_later_gets_no_earlier_results(self):
        self.masters.return_value['partners'].append(dict(self.p,id='late',username='late',enabled=False))
        self.run_cycle()
        self.masters.return_value['partners'][-1]['enabled']=True
        self.run_cycle()
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:self.assertEqual({r[0] for r in notices.db.execute("SELECT partner_id FROM partner_notices WHERE event_key LIKE 'review-result:%'")},{'p'})
        finally:notices.close()
    def statements(self,closed):
        """The journal statements of one idle run with `closed` more finished reviews, each with its request, its answer
        and its result already handled."""
        notices=NoticeJournal(self.root/'partner-notices.db');ingress=IngressJournal(self.root/'instagram-ingress.db')
        for _ in range(closed):
            n=self.closed=getattr(self,'closed',0)+1
            key=self.store.reserve(f'old{n}',{**self.proposal,'n':n})
            self.j.db.execute("UPDATE partner_reviews SET state='POSTED',payment_id=?,created_at=1 WHERE id=?",('pwa:'+str(n),key))
            self.j.db.execute('INSERT INTO partner_review_replies VALUES (?,?,?)',(f'reply{n}',key,'APPROVED'))
            sent=notices.reserve('review:'+key,self.p,'subject','body')
            notices.db.execute("UPDATE partner_notices SET ig_status='ACCEPTED',message_id=? WHERE id=?",(f'request{n}',sent))
            sent=notices.reserve('review-result:'+key+':POSTED',self.p,'subject','body')
            notices.db.execute("UPDATE partner_notices SET ig_status='ACCEPTED' WHERE id=?",(sent,))
            ingress.db.execute("INSERT INTO messages(message_id,sender_id,event_timestamp,text,captured_at,status,reply_to) VALUES (?,'456',1767300000,'yes',1767300000,'CAPTURED_NO_PROCESSING',?)",
                               (f'reply{n}',f'request{n}'))
        self.j.db.commit();notices.db.commit();ingress.db.commit();notices.close();ingress.close()
        seen=[];opened=NoticeJournal.__init__
        def traced(journal,*args,**kwargs):
            opened(journal,*args,**kwargs);journal.db.set_trace_callback(seen.append)
        self.j.db.set_trace_callback(seen.append)
        try:
            with patch.object(NoticeJournal,'__init__',traced):result=self.run_cycle()
        finally:self.j.db.set_trace_callback(None)
        self.assertEqual((result['failures'],result['notification_failures']),([],[]))
        return len(seen)

    def test_an_idle_run_reads_no_more_often_as_closed_reviews_and_answers_grow(self):
        # R239: with 909 closed reviews and 314 replies an idle run made 2,645 single lookups and took about 34 s.
        self.run_cycle()  # settles the fixture's own approved review
        few=self.statements(3);many=self.statements(40)
        self.assertEqual(many,few)
        self.assertEqual(self.submit.call_count,1)
        notices=NoticeJournal(self.root/'partner-notices.db')
        self.assertEqual(notices.db.execute("SELECT count(*) FROM partner_notices WHERE event_key LIKE 'review-result:%'").fetchone()[0],44)
        notices.close()

    def test_result_with_no_notice_yet_is_reserved_on_a_later_run(self):
        self.j.db.execute("UPDATE partner_reviews SET state='REJECTED'");self.j.db.commit()
        self.run_cycle()
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:self.assertEqual(notices.db.execute("SELECT count(*) FROM partner_notices WHERE event_key=?",('review-result:'+self.key+':REJECTED',)).fetchone()[0],1)
        finally:notices.close()
    def test_new_requests_only_to_reviewer(self):
        self.validated_job()
        self.masters.return_value['partners'].append(dict(self.p,id='other',username='other'))
        self.run_cycle()
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:self.assertEqual({r[0] for r in notices.db.execute("SELECT partner_id FROM partner_notices WHERE event_key LIKE 'review:%'")},{'p'})
        finally:notices.close()
    def test_no_reviewer_keeps_validated_job_waiting(self):
        self.validated_job();self.masters.return_value['reviewer_ids']=[]
        self.run_cycle()
        self.assertEqual(self.j.db.execute('SELECT status,detail FROM receipt_jobs').fetchone()[:],('VALIDATED','NO_AI_REVIEWER'))
        self.submit.assert_not_called()
    def test_unsent_request_to_removed_reviewer_is_blocked(self):
        self.j.db.execute("UPDATE partner_reviews SET state='PENDING'");self.j.db.commit()
        notices=NoticeJournal(self.root/'partner-notices.db')
        notices.db.execute("UPDATE partner_notices SET ig_status='PENDING'");notices.db.commit();notices.close()
        self.masters.return_value['reviewer_ids']=[]
        self.run_cycle();self.dispatch.assert_not_called()
    def test_posted_results_still_go_to_all_partners(self):
        self.masters.return_value['partners'].append(dict(self.p,id='other',username='other'))
        self.run_cycle()
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:self.assertEqual({r[0] for r in notices.db.execute("SELECT partner_id FROM partner_notices WHERE event_key LIKE 'review-result:%'")},{'p','other'})
        finally:notices.close()
    def test_preexisting_ingress_schema_migrates_before_read(self):
        import sqlite3
        from contextlib import closing
        with closing(sqlite3.connect(self.root/'instagram-ingress.db')) as old:
            old.execute('ALTER TABLE messages DROP COLUMN reply_to')
            old.commit()
        self.run_cycle()
        with closing(sqlite3.connect(self.root/'instagram-ingress.db')) as current:
            self.assertIn('reply_to',{r[1] for r in current.execute('PRAGMA table_info(messages)')})

    def test_closed_ig_and_locked_email_do_not_block_next_receipt_or_duplicate_post(self):
        from mw_integration_agent.graph_email import EmailRejected
        from mw_integration_agent.instagram import InstagramAPIError
        from unittest.mock import Mock
        self.config.update(receipt_summary_enabled=True,email_fallback_enabled=True,instagram_account_id='123')
        mailer=Mock();mailer.send.side_effect=EmailRejected('account locked')
        # R058: no local gate; the provider's explicit window rejection is the only email trigger.
        api=Mock();api.request.side_effect=InstagramAPIError(400,10,2534022,window_expired=True)
        self.dispatch.side_effect=lambda journal,item,config,rows,**_: REAL_DISPATCH(
            journal,item,config,rows,api=api,mailer=mailer,
            resolver=lambda *_:'456')
        # Bound methods require autospec when replacing the class method.
        with patch.object(NoticeJournal,'dispatch',new=self.dispatch.side_effect):
            self.run_cycle()
            self.assertEqual(self.submit.call_count,1)
            self.validated_job();self.enable_auto()
            self.run_cycle();self.run_cycle()
        self.assertEqual(self.submit.call_count,2)
        self.assertEqual(self.j.db.execute("SELECT state FROM partner_reviews WHERE job_id='new-job'").fetchone()[0],'POSTED')
        notices=NoticeJournal(self.root/'partner-notices.db')
        self.addCleanup(notices.close)
        rows=notices.db.execute("SELECT * FROM partner_notices WHERE event_key LIKE 'review-result:%'").fetchall()
        self.assertEqual(len(rows),2)
        self.assertTrue(all(n['ig_status']=='WINDOW_EXPIRED' and n['email_status']=='REJECTED' and n['attempts']==1 for n in rows))
        self.assertEqual(mailer.send.call_count,2) # backoff, no immediate retry

    def test_optional_failure_does_not_fail_service_exit(self):
        from mw_integration_agent.cli import build_parser,execute
        args=build_parser().parse_args(['receipt-cycle','--config','unused','--catalogue','unused'])
        with patch('mw_integration_agent.receipt_run.run',return_value={'failures':[],
                  'notification_failures':[{'stage':'delivery'}]}),patch('builtins.print'):
            self.assertEqual(execute(args),0)

    def test_notification_preparation_failure_does_not_reopen_posting(self):
        with patch('mw_integration_agent.review_cycle.notify',side_effect=RuntimeError('private')):
            result=self.run_cycle();self.run_cycle()
        self.assertEqual(result['failures'],[])
        self.assertEqual(result['notification_failures'],[{'stage':'notification-cycle','exception':'RuntimeError'}])
        self.assertEqual(self.submit.call_count,1)

    def test_delivery_backlog_bounded_and_failed_item_deferred(self):
        self.masters.return_value['partners'].extend(dict(self.p,id=str(i)) for i in range(11))
        self.dispatch.side_effect=RuntimeError('unavailable')
        self.run_cycle()
        self.assertEqual(self.dispatch.call_count,6)
        first={call.args[0]['id'] for call in self.dispatch.call_args_list}
        self.dispatch.reset_mock();self.run_cycle()
        self.assertEqual(self.dispatch.call_count,6)
        second={call.args[0]['id'] for call in self.dispatch.call_args_list}
        self.assertFalse(first & second)

    def identity(self,*_):return {'id':'123','username':'borrower'}
    def review(self,job='job'):return self.j.db.execute('SELECT * FROM partner_reviews WHERE job_id=?',(job,)).fetchone()
    def notice_rows(self,prefix):
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:return [dict(r) for r in notices.db.execute('SELECT * FROM partner_notices WHERE event_key LIKE ?',(prefix+'%',))]
        finally:notices.close()

    def test_images_run_after_approvals_in_one_run(self):
        order=[];submitted=self.submit.side_effect
        self.submit.side_effect=lambda c,b:(order.append('post'),submitted(c,b))[1]
        cycle(self.config,self.j,self.identity,images=lambda:order.append('image'))
        self.assertEqual(order,['post','image'])

    def test_phase_order_legacy_and_with_images(self):
        from mw_integration_agent.review_cycle import Run
        order=[]
        names=('expire','propose_validated','decide_replies','execute_approved','notify')
        patches=[patch.object(Run,n,lambda self,n=n:order.append(n)) for n in names]
        for p in patches:p.start();self.addCleanup(p.stop)
        cycle(self.config,self.j,self.identity)
        self.assertEqual(order,list(names));order.clear()
        cycle(self.config,self.j,self.identity,images=lambda:order.append('images'))
        self.assertEqual(order,['expire','decide_replies','execute_approved','notify','images','propose_validated','execute_approved','notify'])

    def test_second_execute_pass_does_not_reconcile_unknown_twice(self):
        self.j.db.execute("UPDATE partner_reviews SET state='UNKNOWN',payment_id=?",('pwa:'+receipt_api.request_id('dev',self.key),));self.j.db.commit()
        cycle(self.config,self.j,self.identity,images=lambda:None)
        self.assertEqual(self.status.call_count,1)

    def test_automatic_review_from_image_phase_posts_in_same_run(self):
        self.enable_auto();self.j.db.execute("UPDATE partner_reviews SET state='POSTED'");self.j.db.commit()
        cycle(self.config,self.j,self.identity,images=self.validated_job)
        self.assertEqual(self.review('new-job')['state'],'POSTED');self.assertEqual(self.submit.call_count,1)
        self.assertEqual(len(self.notice_rows('review-result:'+self.review('new-job')['id'])),1)

    def test_automatic_review_after_processing_claim_posts_in_same_run(self):
        # R098: the image phase's processing claim sets retry_after 300 s ahead; accepting the
        # receipt ends it, so the approved automatic payment is not held until the claim expires.
        import time
        self.enable_auto();self.j.db.execute("UPDATE partner_reviews SET state='SUPERSEDED',job_id='old'")
        self.j.db.execute("UPDATE receipt_jobs SET id='new-job',status='PENDING',created_at=?,image_hash='hash'",(time.time(),));self.j.db.commit()
        def images():
            self.j.retry('new-job',1,'RECEIPT_PROCESSING_STARTED',terminal=False)
            job=dict(self.j.db.execute("SELECT * FROM receipt_jobs WHERE id='new-job'").fetchone())
            self.assertGreater(job['retry_after'],time.time()+290)
            self.assertTrue(self.j.accept(job,{'receipt':self.proposal['receipt'],'borrower':self.b},[]))
        cycle(self.config,self.j,self.identity,images=images)
        self.assertEqual(self.j.db.execute("SELECT retry_after FROM receipt_jobs WHERE id='new-job'").fetchone()[0],0)
        self.assertEqual(self.review('new-job')['state'],'POSTED');self.assertEqual(self.submit.call_count,1)

    def test_charge_raised_then_approved_posts_with_note_and_saved_proposal_hash(self):
        self.plan.return_value=dict(self.proposal,facts={'charges':['raised']},loan_keys=['changed'])
        self.run_cycle()
        row=self.review()
        self.assertEqual((row['state'],row['detail']),('POSTED','FACTS_CHANGED_SAME_OUTCOME'))
        self.assertEqual(self.payload.call_args.args[2],self.proposal)
        self.assertEqual(self.submit.call_args.args[0]['_receipt_facts_outcome'],'FACTS_CHANGED_SAME_OUTCOME')
        self.assertIn('Note: loan details changed after approval',self.notice_rows('review-result:')[0]['body'])

    def test_unchanged_facts_post_without_note(self):
        self.run_cycle()
        self.assertEqual(self.review()['detail'],'');self.assertNotIn('_receipt_facts_outcome',self.submit.call_args.args[0])
        self.assertNotIn('Note:',self.notice_rows('review-result:')[0]['body'])

    def test_label_only_change_posts_without_note(self):
        loan={'id':'loan','principal':'90','loan_key':'old label'}
        self.proposal['facts']={'loans':[loan],'charges':[]};self.proposal['loan_keys']=['old label']
        self.j.db.execute('UPDATE partner_reviews SET proposal=?',(json.dumps(self.proposal,sort_keys=True,ensure_ascii=False),));self.j.db.commit()
        self.plan.return_value=dict(self.proposal,facts={'loans':[dict(loan,loan_key='new label')],'charges':[]},loan_keys=['new label'])
        self.run_cycle()
        row=self.review();self.assertEqual((row['state'],row['detail']),('POSTED',''))
        self.assertNotIn('_receipt_facts_outcome',self.submit.call_args.args[0])
        self.assertNotIn('Note:',self.notice_rows('review-result:')[0]['body'])

    def test_reviewer_approval_survives_fresh_overpayment(self):
        self.plan.return_value=dict(self.proposal,action='Overpayment review',approved_allocation_method='Lump Sum',facts={'c':1})
        self.run_cycle();self.assertEqual(self.review()['state'],'POSTED')

    def test_fresh_loan_close_ends_manual_required_with_result_notice(self):
        self.plan.return_value=dict(self.proposal,action='Loan Close',loan_id='loan',facts={'c':1})
        self.run_cycle();self.submit.assert_not_called()
        row=self.review();self.assertEqual((row['state'],row['detail']),('MANUAL_REQUIRED','LOAN_CLOSE_REQUIRED'))
        self.assertIn('this payment now closes the loan',self.notice_rows('review-result:')[0]['body'])

    def auto_review(self):
        import time
        from mw_integration_agent.review_cycle import AUTO_POLICY
        self.enable_auto();self.j.db.execute("UPDATE partner_reviews SET detail=?",(AUTO_POLICY,))
        self.j.db.execute("UPDATE receipt_jobs SET created_at=?",(time.time(),));self.j.db.commit()
        return AUTO_POLICY

    def test_automatic_fresh_overpayment_is_replanned_once_then_stale(self):
        # R218: an automatic review whose re-plan no longer posts the same way is planned again once (here: a Reviewer
        # request, plain, as the automatic payment had none); a second change of the same slip ends STALE with its result.
        from mw_integration_agent.partner_review import REPLANNED_AUTOMATIC
        AUTO_POLICY=self.auto_review()
        self.j.db.execute("UPDATE receipt_jobs SET result=?",(json.dumps({'receipt':self.proposal['receipt'],'borrower':self.b}),));self.j.db.commit()
        self.plan.return_value=dict(self.proposal,action='Overpayment review',approved_allocation_method='Lump Sum')
        self.run_cycle()
        old=self.j.db.execute("SELECT state,detail FROM partner_reviews WHERE job_id LIKE 'job:superseded:%'").fetchone()
        self.assertEqual(tuple(old),('SUPERSEDED',REPLANNED_AUTOMATIC))
        row=self.review();self.assertEqual((row['state'],json.loads(row['proposal'])['action']),('PENDING','Overpayment review'))
        request=self.notice_rows('review:'+row['id'])
        self.assertEqual(len(request),1);self.assertNotIn('Updated request',request[0]['body'])
        # The re-planned review, approved automatically again, changes once more: no second re-plan.
        self.j.db.execute("UPDATE partner_reviews SET state='APPROVED',detail=?,deciding_partner='p' WHERE id=?",(AUTO_POLICY,row['id']))
        self.j.db.execute("UPDATE partner_reviews SET proposal=? WHERE id=?",(json.dumps(self.proposal,sort_keys=True,ensure_ascii=False),row['id']));self.j.db.commit()
        self.plan.return_value=dict(self.proposal,borrower=dict(self.b,id='other'))
        self.run_cycle()
        row=self.review();self.assertEqual((row['state'],row['detail']),('STALE','PROPOSAL_FACTS_CHANGED'))
        self.submit.assert_not_called()

    def test_automatic_same_outcome_keeps_policy_marker(self):
        AUTO_POLICY=self.auto_review()
        self.plan.return_value=dict(self.proposal,facts={'c':1});self.run_cycle()
        self.assertEqual(self.submit.call_count,1);self.assertTrue(self.submit.call_args.args[0]['_receipt_automatic'])
        self.assertEqual(self.review()['detail'],AUTO_POLICY+':FACTS_CHANGED_SAME_OUTCOME')

    def test_not_sent_after_facts_change_keeps_auto_marker(self):
        AUTO_POLICY=self.auto_review()
        self.plan.return_value=dict(self.proposal,facts={'c':1})
        self.submit.side_effect=receipt_api.NotSent('RECEIPT_API_NOT_SENT_401')
        self.run_cycle()
        row=self.review();self.assertEqual((row['state'],row['detail'],row['payment_id']),('APPROVED',AUTO_POLICY,None))

    def undelivered_request(self):
        self.j.db.execute("UPDATE partner_reviews SET state='PENDING',deciding_partner=NULL");self.j.db.commit()
        notices=NoticeJournal(self.root/'partner-notices.db')
        notices.db.execute("UPDATE partner_notices SET ig_status='PENDING',message_id=NULL");notices.db.commit();notices.close()
        self.facts.return_value={'c':1}

    def test_undelivered_request_sent_after_same_outcome_edit(self):
        self.undelivered_request();self.plan.return_value=dict(self.proposal,facts={'c':1})
        self.run_cycle()
        self.assertEqual(self.review()['state'],'PENDING')
        self.assertEqual([c.args[0]['event_key'] for c in self.dispatch.call_args_list],['review:'+self.key])

    def test_undelivered_request_stale_when_fresh_is_loan_close(self):
        self.undelivered_request();self.plan.return_value=dict(self.proposal,action='Loan Close',facts={'c':1})
        self.run_cycle()
        row=self.review();self.assertEqual((row['state'],row['detail']),('STALE','PROPOSAL_FACTS_CHANGED'))
        self.assertNotIn('review:'+self.key,[c.args[0]['event_key'] for c in self.dispatch.call_args_list])

    def test_archive_pending_alert_queued_once_per_reason_and_resolved_guard(self):
        import time
        self.config.update(receipt_hold_notice_cutoff='2026-01-01T00:00:00+00:00',receipt_archive_alert_seconds=3600)
        self.j.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,status,detail,created_at) VALUES ('slow','slow','123','https://cdn.invalid/x','PENDING','RECEIPT_ARCHIVE_PENDING',?)",(time.time()-7200,))
        self.j.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,status,detail,created_at) VALUES ('fresh','fresh','123','https://cdn.invalid/y','PENDING','RECEIPT_ARCHIVE_PENDING',?)",(time.time()-60,))
        self.j.db.execute("INSERT INTO receipt_assets(receipt_id,job_id,source,archive_state,attempts,last_error_code) VALUES ('r','slow','{}','SOURCE_PENDING',9,'RECEIPT_DOWNLOAD_FAILED')")
        self.j.db.commit()
        self.run_cycle();self.run_cycle()
        rows=self.notice_rows('receipt-archive-pending:')
        self.assertEqual([r['event_key'] for r in rows],['receipt-archive-pending:slow:RECEIPT_DOWNLOAD_FAILED'])
        # R175 (Echo E-ARC-01): three lines, no "hour(s)".
        self.assertEqual(rows[0]['body'].count('\n'),2);self.assertTrue(rows[0]['body'].startswith('Slip from Test delayed: '))
        self.assertNotIn('hour',rows[0]['body'])
        from mw_integration_agent.partner_notice import display_notice
        self.assertTrue(display_notice(rows[0])[0].startswith('⌛'))
        job=self.j.db.execute("SELECT status,url FROM receipt_jobs WHERE id='slow'").fetchone()
        self.assertEqual(tuple(job),('PENDING','https://cdn.invalid/x'))
        self.assertIn(rows[0]['event_key'],[c.args[0]['event_key'] for c in self.dispatch.call_args_list])
        self.j.db.execute("UPDATE receipt_jobs SET status='VALIDATED',detail='' WHERE id='slow'");self.j.db.commit()
        self.dispatch.reset_mock();self.run_cycle()
        self.assertNotIn(rows[0]['event_key'],[c.args[0]['event_key'] for c in self.dispatch.call_args_list])
        self.assertEqual(self.notice_rows('receipt-archive-pending:')[0]['detail'],'ARCHIVE_RESOLVED_OR_REVIEWER_REMOVED')

    def test_master_lookup_failure_backs_off_one_receipt_and_next_is_processed(self):
        from mw_integration_agent.receipt_run import run
        self.config.update(receipt_activation_cutoff='2026-01-01T00:00:00+00:00',partner_review_enabled=True)
        for name,stamp in [('first',2),('second',3)]:
            self.j.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,status,created_at) VALUES (?,?,?,'','PENDING',?)",(name,name,'123',stamp))
        self.j.db.commit()
        def processed(job,journal,*args,**kwargs):journal.mark(job['id'],'IGNORED','SYNTHETIC_TEST')
        with patch('mw_integration_agent.receipt_run.controls',return_value=self.config), \
             patch('mw_integration_agent.receipt_run.masters',side_effect=[RuntimeError('unavailable'),{}]), \
             patch('mw_integration_agent.receipt_run.process',side_effect=processed) as process, \
             patch('mw_integration_agent.review_cycle.cycle',side_effect=lambda c,j,i,r=None,images=None:(images and images()) or {'failures':[]}):
            run('unused','unused');run('unused','unused')
        self.assertEqual(process.call_count,1)
        self.assertEqual(process.call_args.args[0]['id'],'second')
        first=self.j.db.execute("SELECT status,attempts,retry_after FROM receipt_jobs WHERE id='first'").fetchone()
        self.assertEqual((first['status'],first['attempts']),('PENDING',0))
        self.assertGreater(first['retry_after'],0)


    # R175 (Archie E-APR-01, E-X-02): the plain request's re-ask and the two acknowledgements, through the cycle.
    REVIEWER=staticmethod(lambda config,sender:{'id':sender,'username':{'456':'partner','123':'borrower','789':'someone'}[sender]})

    def reviewer_cycle(self):return cycle(self.config,self.j,self.REVIEWER)

    def ack_rows(self):return self.notice_rows('review-reply-result:')

    def test_r175_a_plain_request_re_asks_an_unclear_reply_then_yes_posts_once(self):
        self.j.db.execute("UPDATE partner_reviews SET state='PENDING',deciding_partner=NULL");self.j.db.commit()
        self.message('unclear','ok',reply_to='sent')
        self.assertEqual(self.reviewer_cycle()['failures'],[]);self.reviewer_cycle()
        self.assertEqual(self.review()['state'],'PENDING');self.submit.assert_not_called()
        asks=self.notice_rows('review:'+self.key+':options:')
        self.assertEqual(len(asks),1)
        self.assertTrue(asks[0]['body'].startswith('Reply not understood; nothing was done. Reply Yes to approve or Reject (or No) to record nothing.\n'))
        self.assertEqual(self.ack_rows(),[])
        self.message('yes','Yes',reply_to='sent');self.reviewer_cycle();self.reviewer_cycle()
        self.assertEqual(self.review()['state'],'POSTED');self.assertEqual(self.submit.call_count,1)

    def test_r175_a_reply_to_a_closed_request_is_acknowledged_once(self):
        for state,subject,line in (('REJECTED','Request already closed','That request is already closed (decided or expired); nothing was done.'),
                                   ('SUPERSEDED','Request replaced','That request was replaced by an updated request; nothing was done. Reply on the updated request.')):
            with self.subTest(state=state):
                self.j.db.execute("UPDATE partner_reviews SET state=?",(state,));self.j.db.commit()
                self.message('late-'+state,'yes',reply_to='sent')
                self.reviewer_cycle();self.reviewer_cycle()
                rows=[r for r in self.ack_rows() if r['subject']==subject]
                self.assertEqual(len(rows),1);self.assertEqual(rows[0]['partner_id'],'p')
                self.assertEqual(rows[0]['body'].split('\n')[1],line);self.assertTrue(rows[0]['body'].startswith('Test ฿100 ('))
                self.assertEqual(self.review()['state'],state)
        self.submit.assert_not_called()

    def test_r175_no_acknowledgement_for_others_old_replies_or_a_reply_to_an_acknowledgement(self):
        import time
        self.j.db.execute("UPDATE partner_reviews SET state='REJECTED'");self.j.db.commit()
        ingress=IngressJournal(self.root/'instagram-ingress.db')
        for message_id,sender,stamp in (('stranger','789',time.time()),('old','456',time.time()-90000)):
            ingress.db.execute("INSERT INTO messages(message_id,sender_id,event_timestamp,text,captured_at,status,reply_to) VALUES (?,?,?,?,?,?,?)",
                (message_id,sender,stamp,'yes',time.time(),'CAPTURED_NO_PROCESSING','sent'))
        ingress.db.commit();ingress.close()
        self.reviewer_cycle();self.reviewer_cycle()
        self.assertEqual(self.ack_rows(),[])
        # A reply to an acknowledgement is not a reply to a request.
        notices=NoticeJournal(self.root/'partner-notices.db')
        try:
            key=notices.reserve('review-reply-result:'+'a'*64,self.p,'Use Reply','x')
            with notices.db:notices.db.execute("UPDATE partner_notices SET ig_status='ACCEPTED',message_id='ack-out' WHERE id=?",(key,))
        finally:notices.close()
        self.message('to-ack','yes',reply_to='ack-out');self.reviewer_cycle()
        self.assertEqual(len(self.ack_rows()),1)
        # A partner who is not (or no longer) an AI Reviewer gets nothing.
        self.masters.return_value['reviewer_ids']=[]
        self.message('not-reviewer','yes',reply_to='sent');self.reviewer_cycle()
        self.assertEqual(len(self.ack_rows()),1)

    def test_r175_a_bare_answer_gets_one_use_reply_acknowledgement(self):
        self.j.db.execute("UPDATE partner_reviews SET state='PENDING',deciding_partner=NULL");self.j.db.commit()
        self.message('bare','1');self.reviewer_cycle();self.reviewer_cycle()
        [row]=self.ack_rows()
        self.assertEqual(row['subject'],'Use Reply')
        self.assertEqual(row['body'].split('\n')[0],'Nothing was done: answers count only as a Reply on the request message. '
                         'Swipe right on the request (or press and hold, then Reply) and send your answer again.')
        self.assertTrue(row['body'].split('\n')[1].startswith('Waiting: Test ฿100 ('))
        self.assertEqual(self.j.db.execute("SELECT outcome FROM partner_review_replies WHERE message_id='bare'").fetchone()[0],'REPLY_REQUIRED')
        self.assertEqual(self.review()['state'],'PENDING');self.submit.assert_not_called()
        for message_id,text in (('chat','hello there'),('attachment-only','')):
            self.message(message_id,text)
        self.reviewer_cycle();self.assertEqual(len(self.ack_rows()),1)
        # Nothing waiting: silent.
        self.j.db.execute("UPDATE partner_reviews SET state='REJECTED'");self.j.db.commit()
        self.message('bare-2','no');self.reviewer_cycle()
        self.assertEqual(len(self.ack_rows()),1)

    def test_r175_an_expired_request_is_acknowledged_with_the_closed_text(self):
        # Case 21: a reply after expires_at expires the review (EXPIRED) and gets the generic closed-request line.
        self.j.db.execute("UPDATE partner_reviews SET state='PENDING',deciding_partner=NULL,expires_at=?",(__import__('time').time()-60,));self.j.db.commit()
        self.message('after-expiry','yes',reply_to='sent');self.reviewer_cycle();self.reviewer_cycle()
        self.assertEqual(self.review()['state'],'EXPIRED');self.submit.assert_not_called()
        [row]=self.ack_rows()
        self.assertEqual((row['subject'],row['partner_id']),('Request already closed','p'))
        self.assertEqual(row['body'].split('\n')[1],'That request is already closed (decided or expired); nothing was done.')
        self.assertEqual(self.notice_rows('review:'+self.key+':options:'),[])

    def test_r175_a_non_reviewer_or_a_changed_partner_snapshot_gets_no_acknowledgement(self):
        # Case 22: NOT_REVIEWER and PARTNER_CHANGED stay silent, for a closed request and for an open one.
        for state in ('REJECTED','PENDING'):
            with self.subTest(state=state):
                self.j.db.execute("UPDATE partner_reviews SET state=?",(state,));self.j.db.commit()
                self.masters.return_value['reviewer_ids']=[]
                self.message('not-reviewer-'+state,'maybe',reply_to='sent');self.reviewer_cycle()
                self.masters.return_value['reviewer_ids']=['p']
                self.masters.return_value['partners']=[dict(self.p,email='changed@example.invalid')]
                self.message('changed-'+state,'maybe',reply_to='sent');self.reviewer_cycle()
                self.masters.return_value['partners']=[self.p]
                self.assertEqual(self.ack_rows(),[]);self.assertEqual(self.notice_rows('review:'+self.key+':options:'),[])
                self.assertEqual(self.review()['state'],state)
        outcomes=dict(self.j.db.execute("SELECT message_id,outcome FROM partner_review_replies").fetchall())
        self.assertEqual(outcomes,{},'denied replies leave no decision record')
        self.submit.assert_not_called()

    def test_r175_a_review_command_or_an_attachment_gets_no_bare_answer_acknowledgement(self):
        # Case 23: the `review` command keeps its own result, and an image-only message is receipt intake.
        import time
        self.j.db.execute("UPDATE partner_reviews SET state='PENDING',deciding_partner=NULL");self.j.db.commit()
        self.config['review_resend_cutoff']='2026-01-01T00:00:00+00:00'
        self.message('command','review')
        ingress=IngressJournal(self.root/'instagram-ingress.db')
        ingress.db.execute("INSERT INTO messages(message_id,sender_id,event_timestamp,text,captured_at,status,reply_to,attachments) VALUES (?,?,?,?,?,?,?,?)",
            ('image','456',time.time(),'',time.time(),'CAPTURED_NO_PROCESSING','',json.dumps([{'type':'image'}])))
        ingress.db.commit();ingress.close()
        self.reviewer_cycle();self.reviewer_cycle()
        self.assertEqual(self.ack_rows(),[])
        self.assertEqual(len(self.notice_rows('review-command-result:')),1)
        self.assertIsNone(self.j.db.execute("SELECT 1 FROM partner_review_replies WHERE message_id='image'").fetchone())

    def test_r175_a_bare_answer_from_a_non_reviewer_is_silent(self):
        self.j.db.execute("UPDATE partner_reviews SET state='PENDING',deciding_partner=NULL");self.j.db.commit()
        ingress=IngressJournal(self.root/'instagram-ingress.db')
        ingress.db.execute("INSERT INTO messages(message_id,sender_id,event_timestamp,text,captured_at,status,reply_to) VALUES ('stranger','789',?,'yes',?,'CAPTURED_NO_PROCESSING','')",
                           (__import__('time').time(),__import__('time').time()))
        ingress.db.commit();ingress.close()
        self.reviewer_cycle()
        self.masters.return_value['reviewer_ids']=[]
        self.message('bare','yes');self.reviewer_cycle()
        self.assertEqual(self.ack_rows(),[])


class SenderNoteTests(unittest.TestCase):
    """R151 (Echo UX-R151-3): every approval request of an unidentified sender says the payer name chose the borrower."""
    NOTE=('Sender is not a known borrower; matched by the payer name on the slip.','ผู้ส่งไม่ใช่ผู้กู้ที่รู้จัก ระบุผู้กู้จากชื่อผู้โอนในสลิป')

    def test_standard_options_and_close_requests_carry_the_note_only_when_set(self):
        from mw_integration_agent.partner_review import request_text
        from test_partner_review_options import PROPOSAL
        from test_review_close import BORROWER,RECEIPT,close
        standard={'action':'Lump Sum','borrower':BORROWER,'receipt':RECEIPT,'facts':{},'loan_id':None}
        closing={'action':'Loan Close','borrower':BORROWER,'receipt':RECEIPT,'close':close(),'loan_keys':['K-1'],'loan_id':'L1','facts':{}}
        from mw_integration_agent.partner_notice import BODY_LIMIT
        for language,note in (('English',self.NOTE[0]),('ไทย',self.NOTE[1])):
            for name,proposal in (('standard',standard),('close',closing),('options',PROPOSAL)):
                with self.subTest(language=language,request=name):
                    plain=request_text(proposal,language)[1]
                    self.assertNotIn(note,plain)
                    for unclear in ((False,True) if name=='options' else (False,)):
                        body=request_text(proposal,language,unclear=unclear,unidentified=True)[1]
                        self.assertEqual(body.count(note),1);self.assertLessEqual(len(body),BODY_LIMIT)
                        # R175: after the transfer and loan lines, before the rest.
                        lines=body.split('\n');at=lines.index(note)
                        self.assertTrue(lines[at-1].startswith(('Loan','Transferred','สัญญา','โอน')),lines[at-1])
        self.assertTrue(request_text(closing,'English',unidentified=True)[0].startswith('Loan close'))

    def test_the_note_never_pushes_the_worst_case_request_past_one_message(self):
        # Chase (R151), R175 (Archie E-X-01 fit ladder): full with the note, short with it, full, short. The note stays
        # whenever some form fits with it and is dropped (never a hold) otherwise; the corrected line is counted.
        from mw_integration_agent.partner_notice import BODY_LIMIT
        from mw_integration_agent.partner_review import compose_request,request_text
        from mw_integration_agent.review_proposal import loan_display_key
        from test_partner_review_options import OWNER
        for language,name,descriptions,note in (('English','Wilaiwan Phongphanit',('Fruit','Curry','Online','Repair','Capital'),self.NOTE[0]),
                                                ('ไทย','วิไลวรรณ พงษ์พานิช',('ร้านผลไม้','ร้านข้าวแกง','ขายของออนไลน์','ซ่อมรถ','ทุนหมุนเวียน'),self.NOTE[1])):
            keys=[loan_display_key(name,d,'150000',f'2026-03-1{n}','1.5') for n,d in enumerate(descriptions)]
            five=json.loads(json.dumps(OWNER));five['loan_keys']=keys;five['borrower']=dict(five['borrower'],name_en=name,name_th=name)
            five['receipt'].update(amount='25000',account_label='KBank 123-4-56789-0')
            five['options'].update(dueTotal='1450',dueInterest='1200',dueLate='250',duePrincipal='0',remainder='23550')
            five['options']['forward'].update(last='2026-12-31',through='2026-12-31')
            five['options']['principal']=[{'loanId':f'L{n}','loanKey':k,'amount':str(23550-300*n),'dailyAfter':'1875','outstandingAfter':'1'} for n,k in enumerate(keys,1)]
            for unclear in (False,True):
                for corrected in ((False,True) if not unclear else (False,)):
                    with self.subTest(language=language,unclear=unclear,corrected=corrected):
                        noted=request_text(five,language,unclear=unclear,unidentified=True,corrected=corrected)[1]
                        self.assertLessEqual(len(noted),BODY_LIMIT)
                        fits=[len(compose_request(five,language,unclear,True,corrected,short)[1])<=BODY_LIMIT for short in (False,True)]
                        self.assertEqual(noted.count(note),1 if any(fits) else 0)
                        if not fits[0]:self.assertIn('(→ = ',noted)  # the short form, not a hold
        standard={'action':'Lump Sum','borrower':{'id':'b','name_en':'Cha'},'facts':{},'loan_id':None,
                  'receipt':{'amount':'1','date':'2026-11-13','time':'20:36','account_label':'A'}}
        body=request_text(standard,'English',unidentified=True)[1]
        self.assertIn(self.NOTE[0],body)
        standard['borrower']['name_en']='C'*(BODY_LIMIT-len(body)+4)
        self.assertGreater(len(compose_request(standard,'English',False,True)[1]),BODY_LIMIT)
        self.assertNotIn(self.NOTE[0],request_text(standard,'English',unidentified=True)[1])
        standard['borrower']['name_en']='C'*(BODY_LIMIT-len(body)+3)
        self.assertIn(self.NOTE[0],request_text(standard,'English',unidentified=True)[1])

    def test_the_review_command_resend_and_the_unclear_prompt_read_the_job(self):
        from mw_integration_agent.partner_review import unidentified_review
        with tempfile.TemporaryDirectory() as temp:
            j=ReceiptJournal(Path(temp)/'receipt-processing.db')
            try:
                j.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,created_at,result) VALUES ('u','m','1','',0,?)",(json.dumps({'unidentified_sender':True}),))
                j.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,created_at,result) VALUES ('k','n','1','',0,?)",(json.dumps({'borrower':{}}),))
                j.db.commit()
                self.assertEqual([unidentified_review(j.db,x) for x in ('u','k','missing')],[True,False,False])
            finally:j.close()


class SettleReviewStatementTests(unittest.TestCase):
    def test_sqlite_keeps_detail_without_a_note_and_replaces_it_with_one(self):
        # R095: the cast form (for PostgreSQL's 42P18) still runs on the SQLite backend, with the same meaning.
        import sqlite3
        from mw_integration_agent.review_cycle import SETTLE_REVIEW_SQL
        db = sqlite3.connect(':memory:'); self.addCleanup(db.close)
        db.execute("CREATE TABLE partner_reviews(id TEXT PRIMARY KEY, state TEXT, detail TEXT NOT NULL DEFAULT '')")
        for note, detail in ((None, 'kept'), ('policy: note', 'policy: note')):
            with self.subTest(note=note):
                db.execute("INSERT OR REPLACE INTO partner_reviews VALUES ('r','POSTING','kept')")
                db.execute(SETTLE_REVIEW_SQL, ('UNKNOWN', note, note, 'r'))
                self.assertEqual(db.execute("SELECT state,detail FROM partner_reviews WHERE id='r'").fetchone(), ('UNKNOWN', detail))
