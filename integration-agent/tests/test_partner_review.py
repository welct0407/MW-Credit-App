import json
import sqlite3
import unittest
from mw_integration_agent.partner_review import ReviewStore,request_text
from mw_integration_agent.review_proposal import plan

class ReviewTests(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(':memory:');self.db.row_factory=sqlite3.Row;self.addCleanup(self.db.close)
        self.store=ReviewStore(self.db);self.key=self.store.reserve('job',{'action':'Lump Sum'},100)
        self.p={'id':'p','username':'partner','enabled':True,'language':'English','email':'test@example.invalid'}
        self.notice={'ig_status':'ACCEPTED','event_key':'review:'+self.key,'message_id':'out','recipient_id':'123','partner_id':'p','partner':json.dumps(self.p)}
        self.event={'reply_to':'out','sender_id':'123','message_id':'in','event_timestamp':110,'text':'Approve'}
        self.identity={'id':'123','username':'partner'}
    def decide(self,event=None,notice=None):return self.store.decide(event or self.event,notice or self.notice,[self.p],self.identity,120,reviewer_ids=['p'])
    def test_linked_approve_and_replay(self):
        self.assertEqual(self.decide(),'APPROVED');self.assertEqual(self.decide(),'APPROVED')
        self.assertEqual(self.decide(dict(self.event,message_id='in2',text='Reject')),'ALREADY_DECIDED')
    def test_unlinked_wrong_sender_unknown_send(self):
        self.assertEqual(self.decide(dict(self.event,reply_to='')),'NOT_CORRELATED')
        self.assertEqual(self.decide(dict(self.event,sender_id='other')),'NOT_CORRELATED')
        self.assertEqual(self.decide(notice=dict(self.notice,ig_status='UNKNOWN')),'NOT_CORRELATED')
    def test_any_other_direct_reply_is_asked_again(self):
        # R175 (Archie E-APR-01): only the approval and reject words decide a plain request; anything else re-asks.
        self.assertEqual(self.decide(dict(self.event,text='maybe approve later')),'OPTIONS_REQUIRED')
        self.assertEqual(self.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'PENDING')
    def test_held_receipt_alert_cannot_authorize_posting(self):
        self.assertEqual(self.decide(notice=dict(self.notice,event_key='receipt-held:job:reason')),'NOT_CORRELATED')
        self.assertEqual(self.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'PENDING')
    def test_current_partner_required(self):
        self.p['enabled']=False;self.assertEqual(self.decide(),'UNAUTHORIZED')
    def test_expired_and_no_reply(self):
        self.assertEqual(self.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'PENDING')
        self.assertEqual(self.store.decide(self.event,self.notice,[self.p],self.identity,100000,reviewer_ids=['p']),'EXPIRED')
    def test_nonreviewer_cannot_approve_or_reject(self):
        for reply in ('yes','reject'):
            event=dict(self.event,text=reply)
            self.assertEqual(self.store.decide(event,self.notice,[self.p],self.identity,120,reviewer_ids=['someone-else']),'NOT_REVIEWER')
        self.assertEqual(self.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'PENDING')
    def test_missing_reviewer_role_fails_closed(self):
        self.assertEqual(self.store.decide(self.event,self.notice,[self.p],self.identity,120),'NOT_REVIEWER')
    def test_reviewer_selection_keeps_notification_partners(self):
        from mw_integration_agent.review_cycle import reviewer_partners
        other=dict(self.p,id='other',enabled=False)
        live={'partners':[self.p,other],'reviewer_ids':['other']}
        self.assertEqual(reviewer_partners(live),[other])
        self.assertEqual(live['partners'],[self.p,other])
        self.assertEqual(reviewer_partners({'partners':[self.p]}),[])
    def test_thai_approval(self):
        self.assertEqual(self.decide(dict(self.event,text='อนุมัติ')),'APPROVED')
    def test_case_insensitive_yes_and_approved(self):
        from mw_integration_agent.partner_review import APPROVE
        for word in ('YES',' yes ','Approved','APPROVE','aPpRoVeD'):
            self.assertIn(word.strip().casefold(),APPROVE)
    def test_proposal_immutable(self):
        from mw_integration_agent.config import ConfigurationError
        with self.assertRaises(ConfigurationError):self.store.reserve('job',{'action':'Loan Close'})
    def test_superseded_reply_cannot_approve_replacement(self):
        self.db.execute("UPDATE partner_reviews SET state='SUPERSEDED',job_id='job:old' WHERE id=?",(self.key,));self.db.commit()
        replacement=self.store.reserve('job',{'action':'Lump Sum','corrected':True},115)
        self.assertNotEqual(replacement,self.key)
        self.assertEqual(self.decide(),'ALREADY_DECIDED')
        self.assertEqual(self.db.execute('SELECT state FROM partner_reviews WHERE id=?',(replacement,)).fetchone()[0],'PENDING')

class ReplanTests(unittest.TestCase):
    """R218: an approved, never-submitted payment whose re-plan changed is superseded and its job planned again, once."""
    def setUp(self):
        self.db=sqlite3.connect(':memory:');self.db.row_factory=sqlite3.Row;self.addCleanup(self.db.close)
        self.db.execute("CREATE TABLE receipt_jobs (id TEXT PRIMARY KEY,status TEXT,detail TEXT,result TEXT,attempts INTEGER,retry_after REAL)")
        self.db.execute("INSERT INTO receipt_jobs VALUES ('job','REVIEW_REQUESTED','','{}',1,0)");self.db.commit()
        self.store=ReviewStore(self.db)
    def approved(self,n=1):
        key=self.store.reserve('job',{'action':'Lump Sum','n':n},100)
        self.db.execute("UPDATE partner_reviews SET state='APPROVED',deciding_partner='auto',detail='OWNER_AUTHORIZED_AUTO_PAYMENT' WHERE id=?",(key,))
        self.db.commit()
        return dict(self.db.execute('SELECT * FROM partner_reviews WHERE id=?',(key,)).fetchone())
    def test_replanned_once_per_job(self):
        from mw_integration_agent.partner_review import REPLANNED_AUTOMATIC
        row=self.approved()
        self.assertTrue(self.store.replan(row,True,200))
        old=self.db.execute('SELECT state,job_id,detail,deciding_partner FROM partner_reviews').fetchone()
        self.assertEqual(tuple(old),('SUPERSEDED','job:superseded:'+row['id'],REPLANNED_AUTOMATIC,'auto'))
        job=self.db.execute("SELECT status,detail,attempts FROM receipt_jobs").fetchone()
        self.assertEqual(tuple(job),('VALIDATED',REPLANNED_AUTOMATIC,0))
        self.assertEqual(json.loads(self.db.execute('SELECT previous FROM receipt_reconsiderations').fetchone()[0])['status'],'REVIEW_REQUESTED')
        # The next plan is approved and changes again: no second re-plan.
        self.db.execute("UPDATE receipt_jobs SET status='REVIEW_REQUESTED'");self.db.commit()
        self.assertFalse(self.store.replan(self.approved(2),False,300))
        self.assertEqual(self.db.execute("SELECT status FROM receipt_jobs").fetchone()[0],'REVIEW_REQUESTED')
    def test_a_submitted_or_decided_review_is_never_replanned(self):
        row=self.approved()
        self.db.execute("UPDATE partner_reviews SET payment_id='pwa:x'");self.db.commit()
        self.assertFalse(self.store.replan(row,True,200))
        self.db.execute("UPDATE partner_reviews SET payment_id=NULL,state='POSTED'");self.db.commit()
        self.assertFalse(self.store.replan(row,True,200))
        self.assertEqual(self.db.execute("SELECT status FROM receipt_jobs").fetchone()[0],'REVIEW_REQUESTED')
    def test_reviewer_approval_replanned_is_an_updated_request(self):
        from mw_integration_agent.partner_review import CORRECTED_DETAILS,REPLANNED_APPROVED,REPLANNED_AUTOMATIC
        self.assertTrue(self.store.replan(self.approved(),False,200))
        self.assertEqual(self.db.execute("SELECT detail FROM receipt_jobs").fetchone()[0],REPLANNED_APPROVED)
        self.assertIn(REPLANNED_APPROVED,CORRECTED_DETAILS);self.assertNotIn(REPLANNED_AUTOMATIC,CORRECTED_DETAILS)

class PlanTests(unittest.TestCase):
    def multi_loan_facts(self,large_charge='2400',small_principal='1000',small_charge='0'):
        loans=[{'id':key,'loan_key':key,'status':'ยังไม่ปิดยอด','type':'ดอกเบี้ยรายวัน',
                'auto':True,'principal':principal,'daily':'100','date':'2026-09-18'}
               for key,principal in [('large','5000'),('small',small_principal)]]
        charges=[{'loan':key,'date':'2026-09-25','principal':'0','interest':amount}
                 for key,amount in [('large',large_charge),('small',small_charge)]]
        return {'loans':loans,'charges':charges}

    def propose(self,amount,current):
        return plan({'amount':amount,'date':'2026-09-25'},{'id':'test-borrower'},current,'2026-09-25')

    def test_partial_and_full_current_charge_above_small_loan_principal_are_ordinary(self):
        for amount,charge in [('1450','2400'),('1500','2000'),('2400','2400')]:
            with self.subTest(amount=amount,charge=charge):
                p=self.propose(amount,self.multi_loan_facts(large_charge=charge))
                self.assertEqual(p['action'],'Lump Sum');self.assertIsNone(p['loan_id'])

    def test_incidental_exact_or_ambiguous_payoff_does_not_override_current_charge(self):
        f=self.multi_loan_facts(small_principal='1400',small_charge='100')
        self.assertEqual(self.propose('1500',f)['action'],'Lump Sum')
        f['loans'].append(dict(f['loans'][1],id='another',loan_key='another'))
        f['charges'].append(dict(f['charges'][1],loan='another'))
        self.assertEqual(self.propose('1500',f)['action'],'Lump Sum')
        # Outside current charges, ambiguous exact payoffs still fail closed.
        f['charges'][0]['interest']='0'
        from mw_integration_agent.receipt_rules import ReceiptInvalid
        with self.assertRaisesRegex(ReceiptInvalid,'LOAN_CLOSE_AMBIGUOUS'):self.propose('1500',f)

    def test_above_current_charge_without_exact_payoff_requires_overpayment_review(self):
        p=self.propose('1500',self.multi_loan_facts(large_charge='1200'))
        self.assertEqual(p['action'],'Overpayment review')
        # R218: above every due charge the database refuses a Lump Sum, so no full Lump Sum is promised (manual request).
        self.assertNotIn('approved_allocation_method',p)
        self.assertIn('\nYes = you record it in the app yourself\n',request_text(dict(p,receipt=dict(p['receipt'],time='12:10',account_label='Test')),'English')[1])

    def test_future_charge_cannot_make_receipt_ordinary(self):
        f=self.multi_loan_facts(large_charge='2000',small_charge='100')
        f['charges'][0]['date']='2026-09-26'
        self.assertEqual(self.propose('1500',f)['action'],'Overpayment review')

    def test_negative_balance_still_blocks_ordinary_payment(self):
        from mw_integration_agent.receipt_rules import ReceiptInvalid
        with self.assertRaisesRegex(ReceiptInvalid,'BALANCES_REQUIRE_RECONCILIATION'):
            self.propose('1500',self.multi_loan_facts(small_charge='-1'))

    def test_overpayment_proposal_promises_full_lump_sum_only_after_approval(self):
        r={'amount':'450.00','date':'2026-09-23','time':'12:10','account_label':'Test'}
        f={'loans':[{'id':'l','loan_key':'Readable loan','status':'ยังไม่ปิดยอด','type':'other','auto':False,'principal':'5000'}],
           'charges':[{'loan':'l','date':'2026-09-22','principal':'0','interest':'300'},
                      {'loan':'l','date':'2026-09-23','principal':'0','interest':'300'}]}
        p=plan(r,{'id':'b'},f,'2026-09-23')
        self.assertEqual(p['action'],'Overpayment review');self.assertEqual(p['approved_allocation_method'],'Lump Sum')
        for language in ('English','ไทย'):
            body=request_text(p,language)[1]
            self.assertIn('Lump Sum',body);self.assertIn('฿450 ',body);self.assertNotIn('450.00',body)
            self.assertNotIn('in the app yourself',body);self.assertNotIn('ในแอปเอง',body)
        # R175 (Echo section 2): the approval line says what Yes does; a manual overpayment is recorded by the Reviewer.
        self.assertIn('\nYes = record the full ฿450 as Lump Sum\n',request_text(p,'English')[1])
        self.assertIn('\nอนุมัติ = บันทึกยอดเต็ม ฿450 เป็น Lump Sum\n',request_text(p,'ไทย')[1])
        p.pop('approved_allocation_method')
        self.assertIn('\nYes = you record it in the app yourself\n',request_text(p,'English')[1])
        self.assertIn('\nอนุมัติ = คุณบันทึกในแอปเอง\n',request_text(p,'ไทย')[1])
    def test_same_day_charges_are_combined(self):
        r={'amount':'300.00','date':'2026-09-21','time':'12:10','account_label':'Test'}
        f={'loans':[{'id':'l','loan_key':'Readable loan','status':'ยังไม่ปิดยอด','type':'other','auto':False,'principal':'5000'}],
           'charges':[{'id':'c1','loan':'l','date':'2026-09-21','principal':'0','interest':'100'},
                      {'id':'c2','loan':'l','date':'2026-09-21','principal':'0','interest':'200'}]}
        p=plan(r,{'id':'b'},f,'2026-09-21')
        self.assertEqual(p['action'],'Lump Sum')
        self.assertIn('Readable loan',request_text(p,'English')[1])
        self.assertNotIn('Partner handling required',request_text(p,'English')[1])
    def test_close_and_changed_balance(self):
        r={'amount':'1300.00','date':'2026-09-21','time':'12:10','account_label':'Test'}
        b={'id':'b','name_en':'Test'}
        f={'loans':[{'id':'l','status':'ยังไม่ปิดยอด','type':'ดอกเบี้ยรายวัน','auto':True,'principal':'1000','daily':'100','date':'2026-09-18'}],
           'charges':[{'id':'c','loan':'l','date':'2026-09-21','principal':'0','interest':'300'}]}
        p=plan(r,b,f,'2026-09-21');self.assertEqual(p['action'],'Loan Close')
        self.assertIn('\nYes = you close the loan in the app yourself\n',request_text(p,'English')[1])
        r['amount']='200';self.assertEqual(plan(r,b,f,'2026-09-21')['action'],'Lump Sum')
