import json
import unittest
from unittest.mock import patch
import test_review_cycle as existing_cycle
from mw_integration_agent import receipt_api
from mw_integration_agent.receipt_archive import Archive


class ContractTests(unittest.TestCase):
    def test_cross_language_identity_and_default_off(self):
        self.assertEqual(receipt_api.request_id('dev', 'synthetic-review-1'), '1da49312-d7f1-4948-85a6-b3bf3e61035c')
        self.assertEqual(receipt_api.request_id('prod', 'synthetic-review-1'), 'b8ffcf33-e1ea-439b-aba5-24b6c914918b')
        receipt_api.validate({})
        with self.assertRaises(ValueError):
            receipt_api.validate({'receipt_payment_api_enabled': True})
        with patch('urllib.request.build_opener') as opener:
            with self.assertRaises(ValueError):
                receipt_api.call({}, 'GET', request='1da49312-d7f1-4948-85a6-b3bf3e61035c')
            opener.assert_not_called()


    def test_not_sent_classification(self):
        # AGT-SEND-03: token failures, 401 and 403 are definitely not sent; anything else after the POST stays uncertain.
        import io
        import urllib.error
        origin='https://mw-credit-app-command-dev-737787224638.asia-southeast1.run.app'
        config=dict(receipt_payment_api_enabled=True,receipt_environment='dev',database_name='loan_manager_dev',receipt_archive_enabled=True,
                    receipt_payment_api_cutoff='2026-01-01T00:00:00+00:00',receipt_payment_api_origin=origin,receipt_payment_api_audience=origin)
        def http_error(code):
            return urllib.error.HTTPError(origin,code,'err',{},io.BytesIO(b'{"kind":"rejected"}'))
        class Opener:
            def __init__(self,outcome):self.outcome=outcome
            def open(self,request,timeout=None):
                if isinstance(self.outcome,Exception):raise self.outcome
                return io.BytesIO(self.outcome)
        token=patch('mw_integration_agent.receipt_api.identity_token',return_value='a.b.c')
        for outcome,expected in ((http_error(401),'RECEIPT_API_NOT_SENT_401'),(http_error(403),'RECEIPT_API_NOT_SENT_403'),
                                 (http_error(500),'RECEIPT_API_OUTCOME_UNCERTAIN'),(http_error(409),'RECEIPT_API_OUTCOME_UNCERTAIN'),
                                 (http_error(429),'RECEIPT_API_OUTCOME_UNCERTAIN')):
            with self.subTest(outcome=outcome.code),token,patch('mw_integration_agent.receipt_api.http_opener',return_value=Opener(outcome)):
                with self.assertRaisesRegex(ValueError,'^'+expected+'$') as raised:
                    receipt_api.call(config,'POST',body={'command':{}})
                self.assertEqual(isinstance(raised.exception,receipt_api.NotSent),expected.startswith('RECEIPT_API_NOT_SENT'))
        with token,patch('mw_integration_agent.receipt_api.http_opener',return_value=Opener(TimeoutError())):
            with self.assertRaises(TimeoutError):  # after the POST may have left: never NotSent
                receipt_api.call(config,'POST',body={'command':{}})
        with token,patch('mw_integration_agent.receipt_api.http_opener',return_value=Opener(b'{"kind":"recorded"}')):
            self.assertEqual(receipt_api.call(config,'POST',body={'command':{}}),{'kind':'recorded'})
        for failure in (OSError('metadata unreachable'),ValueError('INVALID_WORKLOAD_TOKEN'),TimeoutError()):
            with self.subTest(failure=type(failure).__name__),patch('mw_integration_agent.receipt_api.identity_token',side_effect=failure), \
                 patch('mw_integration_agent.receipt_api.http_opener',return_value=Opener(b'{}')):
                with self.assertRaisesRegex(receipt_api.NotSent,'^RECEIPT_API_NOT_SENT_TOKEN$'):
                    receipt_api.call(config,'POST',body={'command':{}})

    def test_r214_only_the_exact_pre_commit_503_to_a_write_is_not_sent(self):
        # R214 (6 Dec 2026): the command service's 503 {"error":"receipt_unavailable"} (close_unavailable on loan-closes) is
        # answered only while no COMMIT started; every other 503, body, content type, size or method stays uncertain.
        import io
        import http.client
        import urllib.error
        origin='https://mw-credit-app-command-dev-737787224638.asia-southeast1.run.app'
        config=dict(receipt_payment_api_enabled=True,receipt_environment='dev',database_name='loan_manager_dev',receipt_archive_enabled=True,
                    receipt_payment_api_cutoff='2026-01-01T00:00:00+00:00',receipt_payment_api_origin=origin,receipt_payment_api_audience=origin)
        request='1da49312-d7f1-4948-85a6-b3bf3e61035c'
        def http_error(body,code=503,content_type='application/json'):
            headers=http.client.HTTPMessage()
            if content_type is not None:headers['Content-Type']=content_type
            return urllib.error.HTTPError(origin,code,'err',headers,io.BytesIO(body))
        class Opener:
            def __init__(self,outcome):self.outcome=outcome;self.requests=[]
            def open(self,req,timeout=None):
                self.requests.append(req);raise self.outcome
        receipt,close=b'{"error":"receipt_unavailable"}',b'{"error":"close_unavailable"}'
        not_sent=[(http_error(receipt),'POST',None,'receipt-payments'),(http_error(close),'POST',None,'loan-closes'),
                  (http_error(b' { "error" : "receipt_unavailable" }\n'),'POST',None,'receipt-payments'),
                  (http_error(receipt,content_type='application/json; charset=utf-8'),'POST',None,'receipt-payments')]
        uncertain=[(http_error(b'{"error":"receipt_outcome_unknown"}'),'POST',None,'receipt-payments'),
                   (http_error(b'{"error":"close_outcome_unknown"}'),'POST',None,'loan-closes'),
                   (http_error(b'<html><body>Service Unavailable</body></html>',content_type='text/html'),'POST',None,'receipt-payments'),
                   (http_error(b'<html>503</html>'),'POST',None,'receipt-payments'),
                   (http_error(b'upstream connect error',content_type='text/plain'),'POST',None,'receipt-payments'),
                   (http_error(receipt,content_type=None),'POST',None,'receipt-payments'),
                   (http_error(receipt,content_type='text/plain'),'POST',None,'receipt-payments'),
                   (http_error(b'{"error":"receipt_unavailable","detail":"x"}'),'POST',None,'receipt-payments'),
                   (http_error(b'{"error":"receipt_unavailable","error":"receipt_unavailable"}'),'POST',None,'receipt-payments'),
                   (http_error(b'{"error":"x","error":"receipt_unavailable"}'),'POST',None,'receipt-payments'),
                   (http_error(b'[["error","receipt_unavailable"]]'),'POST',None,'receipt-payments'),
                   (http_error(b'{"error":"receipt_unavailable"}'+b' '*1024),'POST',None,'receipt-payments'),
                   (http_error(b'{}'),'POST',None,'receipt-payments'),
                   (http_error(b''),'POST',None,'receipt-payments'),
                   (http_error(close),'POST',None,'receipt-payments'),
                   (http_error(receipt),'POST',None,'loan-closes'),
                   (http_error(receipt),'POST',None,'group-chat-summaries'),
                   (http_error(receipt),'GET',request,'receipt-payments'),
                   (http_error(close),'GET',request,'loan-closes'),
                   (http_error(receipt,code=500),'POST',None,'receipt-payments'),
                   (http_error(receipt,code=502),'POST',None,'receipt-payments'),
                   (http_error(receipt,code=504),'POST',None,'receipt-payments'),
                   (http_error(receipt,code=409),'POST',None,'receipt-payments'),
                   (http_error(receipt,code=429),'POST',None,'receipt-payments')]
        token=patch('mw_integration_agent.receipt_api.identity_token',return_value='a.b.c')
        for i,(error,method,req,route) in enumerate(not_sent+uncertain):
            expected='RECEIPT_API_NOT_SENT_503' if i<len(not_sent) else 'RECEIPT_API_OUTCOME_UNCERTAIN'
            with self.subTest(case=i,route=route,method=method,code=error.code),token,patch('mw_integration_agent.receipt_api.http_opener',return_value=Opener(error)):
                with self.assertRaisesRegex(ValueError,'^'+expected+'$') as raised:
                    receipt_api.call(config,method,request=req,body={'command':{}} if method=='POST' else None,route=route)
                self.assertEqual(isinstance(raised.exception,receipt_api.NotSent),i<len(not_sent))
        # The quote GET also answers 503 close_unavailable: it is LOAN_CLOSE_QUOTE_UNAVAILABLE, never NotSent.
        with token,patch('mw_integration_agent.receipt_api.http_opener',return_value=Opener(http_error(close))):
            with self.assertRaisesRegex(ValueError,'^LOAN_CLOSE_QUOTE_UNAVAILABLE$') as raised:
                receipt_api.close_quote(config,'L-1')
            self.assertNotIsInstance(raised.exception,receipt_api.NotSent)
        # A body that fails while being read stays uncertain.
        class Broken(io.BytesIO):
            def read(self,*_):raise TimeoutError()
        headers=http.client.HTTPMessage();headers['Content-Type']='application/json'
        with token,patch('mw_integration_agent.receipt_api.http_opener',return_value=Opener(urllib.error.HTTPError(origin,503,'err',headers,Broken()))):
            with self.assertRaisesRegex(ValueError,'^RECEIPT_API_OUTCOME_UNCERTAIN$'):
                receipt_api.call(config,'POST',body={'command':{}})

    def test_catalogue_disabled_rejects_an_enabled_valid_api_configuration(self):
        from pathlib import Path
        from mw_integration_agent.receipt_run import controls
        config=json.loads(Path('config.example.json').read_text())
        config.update(receipt_payment_api_enabled=True,receipt_environment='dev',database_name='loan_manager_dev',
            receipt_archive_enabled=True,receipt_archive_cutoff='2026-01-01T00:00:00+00:00',
            receipt_payment_api_cutoff='2026-01-01T00:00:00+00:00',
            receipt_payment_api_origin='https://mw-credit-app-command-dev-737787224638.asia-southeast1.run.app',
            receipt_payment_api_audience='https://mw-credit-app-command-dev-737787224638.asia-southeast1.run.app')
        catalogue=json.loads(Path('service-catalogue.json').read_text())
        with patch('mw_integration_agent.config.load_json',side_effect=[config,catalogue]):
            with self.assertRaisesRegex(ValueError,'SHARED_RECEIPT_PAYMENT_API_DISABLED'):
                controls('config','catalogue')


class RoutingTests(unittest.TestCase):
    setUp = existing_cycle.CycleTests.setUp
    run_cycle = existing_cycle.CycleTests.run_cycle

    def enable_api(self):
        self.payload.side_effect=existing_cycle.REAL_RECEIPT_PAYLOAD
        self.config.update(receipt_payment_api_enabled=True, receipt_environment='dev',
            database_name='loan_manager_dev', receipt_archive_enabled=True,
            receipt_archive_cutoff='2026-01-01T00:00:00+00:00',
            receipt_payment_api_cutoff='2026-01-01T00:00:00+00:00',
            receipt_bucket='mw-payment-receipts-prod-508610-n7',
            receipt_payment_api_origin='https://mw-credit-app-command-dev-737787224638.asia-southeast1.run.app',
            receipt_payment_api_audience='https://mw-credit-app-command-dev-737787224638.asia-southeast1.run.app')
        Archive(self.config, self.j, storage=object())
        self.j.db.execute('''INSERT INTO receipt_assets(receipt_id,job_id,source,archive_state,object_key,
            raw_sha256,mime_type,byte_size,generation) VALUES(?,?,?,?,?,?,?,?,?)''',
            ('a'*64,'job',json.dumps({'captured_at':1791766800.125}),'ARCHIVED',
             'receipts/dev/2026/10/12/'+'a'*64+'/'+'b'*64+'.jpg','b'*64,'image/jpeg',123,'456'))
        self.j.db.execute('UPDATE receipt_jobs SET created_at=1791766800')
        self.j.db.commit()
        return 'pwa:'+receipt_api.request_id('dev',self.key)

    def test_api_claim_precedes_network_and_posted_requires_existing_readback(self):
        key=self.enable_api()
        def submit(config,body):
            row=self.j.db.execute('SELECT state,payment_id FROM partner_reviews').fetchone()
            self.assertEqual(tuple(row),('POSTING',key))
            self.assertEqual(body['command']['transferTime'],'12:10')
            self.assertEqual(body['command']['archiveEvidence']['capturedAt'],'1791766800.125')
            return {'kind':'recorded','reviewId':self.key,'financialMatch':True,
                    'originalOutcome':{'status':'posted','paymentId':key}}
        with patch('mw_integration_agent.receipt_api.submit',side_effect=submit):
            result=self.run_cycle()
        self.assertEqual(result['failures'],[])
        self.add_payment.assert_not_called()
        self.readback.assert_called_once_with(self.config,key,self.proposal)
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'POSTED')

    def test_uncertain_api_uses_status_only_and_never_legacy_fallback(self):
        key=self.enable_api()
        with patch('mw_integration_agent.receipt_api.submit',side_effect=TimeoutError()) as submit, \
             patch('mw_integration_agent.receipt_api.status',return_value={'kind':'unresolved'}) as status:
            self.run_cycle();self.run_cycle()
            self.assertEqual(submit.call_count,1)
            self.assertEqual(status.call_count,2)
        self.add_payment.assert_not_called();self.readback.assert_not_called()
        row=self.j.db.execute('SELECT state,payment_id FROM partner_reviews').fetchone()
        self.assertEqual(tuple(row),('UNKNOWN',key))

    def test_enabling_api_does_not_reroute_old_unknown_review(self):
        self.enable_api()
        self.j.db.execute("UPDATE partner_reviews SET state='UNKNOWN',payment_id=NULL")
        self.j.db.commit()
        with patch('mw_integration_agent.receipt_api.status') as status,patch('mw_integration_agent.receipt_api.submit') as submit:
            self.run_cycle();status.assert_not_called();submit.assert_not_called()
        self.add_payment.assert_not_called()
        self.readback.assert_called_once_with(self.config,'igr:'+self.key[:48],self.proposal)

    def test_before_cutoff_unattempted_review_uses_native_after_fresh_checks(self):
        key=self.enable_api()
        self.j.db.execute('UPDATE receipt_jobs SET created_at=0')
        self.j.db.commit()
        self.run_cycle()
        self.submit.assert_called_once()
        self.add_payment.assert_not_called()
        self.assertEqual(self.j.db.execute('SELECT payment_id FROM partner_reviews').fetchone()[0],key)

    def test_disabled_native_transport_leaves_approved_review_unattempted(self):
        self.config['receipt_payment_api_enabled']=False
        self.run_cycle()
        self.submit.assert_not_called();self.add_payment.assert_not_called()
        self.assertEqual(self.j.db.execute('SELECT state,payment_id FROM partner_reviews').fetchone()[:],('APPROVED',None))

    def test_saved_identity_is_never_reselected_if_state_was_reset(self):
        self.enable_api()
        self.j.db.execute("UPDATE partner_reviews SET payment_id=?",('igr:'+self.key[:48],))
        self.j.db.commit()
        self.run_cycle()
        self.submit.assert_not_called();self.add_payment.assert_not_called()
        row=self.j.db.execute('SELECT state,payment_id FROM partner_reviews').fetchone()
        self.assertEqual(tuple(row),('UNKNOWN','igr:'+self.key[:48]))

    def test_recorded_api_rejection_becomes_manual_handling_without_readback_or_retry(self):
        self.enable_api()
        with patch('mw_integration_agent.receipt_api.submit',return_value={'kind':'recorded','reviewId':self.key,'financialMatch':None,'originalOutcome':{'status':'rejected','paymentId':None,'code':'selection_unavailable'}}) as submit:
            self.run_cycle();self.run_cycle();self.assertEqual(submit.call_count,1)
        self.add_payment.assert_not_called();self.readback.assert_not_called()
        self.assertEqual(self.j.db.execute('SELECT state FROM partner_reviews').fetchone()[0],'MANUAL_REQUIRED')
