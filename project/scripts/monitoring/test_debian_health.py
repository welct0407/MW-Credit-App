from contextlib import contextmanager
import datetime as dt
import importlib.util
import pathlib
import sys
import unittest
from unittest.mock import Mock,patch

spec=importlib.util.spec_from_file_location('health', pathlib.Path(__file__).with_name('debian-health.py'))
health=importlib.util.module_from_spec(spec)
spec.loader.exec_module(health)

class TimerHealthTests(unittest.TestCase):
    def test_completion_timestamp_uses_monotonic_age(self):
        self.assertEqual(health.completion_epoch({'ExecMainExitTimestampMonotonic':'950000000'},1000,1800000000),1799999950)
    def test_missing_or_future_completion_is_unavailable(self):
        self.assertEqual(health.completion_epoch({},1000,1800000000),0)
        self.assertEqual(health.completion_epoch({'ExecMainExitTimestampMonotonic':'2000000000'},1000,1800000000),0)
    def test_group_cannot_hide_failed_member(self):
        self.assertEqual(health.combine([0,1]),0)
        self.assertEqual(health.combine([1,4]),4)
    def test_idle_success_is_healthy(self):
        self.assertEqual(self.check(), 1)
    def test_failed_job_is_down(self):
        self.assertEqual(self.check(Result='exit-code'), 0)
    def test_stale_success_is_degraded(self):
        self.assertEqual(self.check(ExecMainExitTimestampMonotonic='1000000'), 2)
    def test_disabled_timer_is_down(self):
        self.assertEqual(self.check(timer={'LoadState':'loaded','ActiveState':'inactive'}), 0)
    def test_running_job_not_marked_down(self):
        self.assertEqual(self.check(ActiveState='activating',ExecMainStartTimestampMonotonic='950000000'), 1)
    def test_stuck_job_is_degraded(self):
        self.assertEqual(self.check(ActiveState='activating',ExecMainStartTimestampMonotonic='1000000'), 2)
    def test_unseen_unit_is_unknown(self):
        self.assertEqual(self.check(LoadState='not-found'), 4)
    def check(self,timer=None,**kw):
        service=dict(LoadState='loaded',ActiveState='inactive',Result='success',ExecMainStatus='0',ExecMainExitTimestampMonotonic='950000000')
        service.update(kw)
        return health.timer_status(service,timer or {'LoadState':'loaded','ActiveState':'active'},1000,dt.datetime(2026,9,22,12),180,300)

class IgTokenStatusTests(unittest.TestCase):
    NOW = 1_800_000_000
    def status(self, age_days):
        return health.ig_token_status('/x', self.NOW, stat=lambda path: Mock(st_mtime=self.NOW - age_days * 86400))
    def test_renewed_within_ten_days_is_healthy(self):
        self.assertEqual(self.status(0), 1)
        self.assertEqual(self.status(10), 1)
    def test_not_renewed_pages_as_degraded(self):
        self.assertEqual(self.status(10.01), 2)
        self.assertEqual(self.status(50), 2)
    def test_near_expiry_is_down(self):
        self.assertEqual(self.status(50.01), 0)
    def test_future_time_is_unknown(self):
        self.assertEqual(self.status(-1), 4)
    def test_missing_file_raises_for_unknown(self):
        with self.assertRaises(FileNotFoundError):
            health.ig_token_status('/nonexistent/instagram-access-token.txt', self.NOW)

class PollingStatusTests(unittest.TestCase):
    """IG polling runs about every 70 s: one failed run is Degraded, Down only when polling has stopped."""
    EPOCH=1800000000
    def poll(self,last_success=None,timer=None,**kw):
        # Monotonic now 1000 s; the last run exited at 950 s (50 s ago, epoch EPOCH-50) unless overridden.
        service=dict(LoadState='loaded',ActiveState='inactive',Result='success',ExecMainStatus='0',ExecMainExitTimestampMonotonic='950000000')
        service.update(kw)
        return health.polling_status(service,timer or {'LoadState':'loaded','ActiveState':'active'},1000,self.EPOCH,last_success)
    def failed(self,last_success):
        return self.poll(last_success,ActiveState='failed',Result='exit-code',ExecMainStatus='2')
    def test_success_is_healthy_and_records_its_exit(self):
        self.assertEqual(self.poll(self.EPOCH-500),(1,self.EPOCH-50))
    def test_one_failed_run_after_a_recent_success_is_degraded(self):
        self.assertEqual(self.failed(self.EPOCH-120),(2,self.EPOCH-120))
    def test_no_success_for_ten_minutes_is_down(self):
        self.assertEqual(self.failed(self.EPOCH-601),(0,self.EPOCH-601))
        self.assertEqual(self.failed(self.EPOCH-600),(2,self.EPOCH-600))
    def test_unknown_last_success_gets_one_stall_of_grace(self):
        self.assertEqual(self.failed(None),(2,self.EPOCH))
    def test_success_exited_long_ago_means_the_timer_stopped(self):
        # No run for 15 min (exit at monotonic 100 s): stalled, even though the last run succeeded.
        self.assertEqual(self.poll(None,ExecMainExitTimestampMonotonic='100000000'),(0,self.EPOCH-900))
        self.assertEqual(self.poll(self.EPOCH-900,ExecMainExitTimestampMonotonic='100000000'),(0,self.EPOCH-900))
    def test_running_scan_keeps_the_previous_state(self):
        running=dict(ActiveState='activating',ExecMainStartTimestampMonotonic='980000000',ExecMainExitTimestampMonotonic='0')
        self.assertEqual(self.poll(self.EPOCH-100,**running),(1,self.EPOCH-100))
        self.assertEqual(self.poll(self.EPOCH-700,**running)[0],0)
    def test_future_saved_success_is_clamped_to_now(self):
        self.assertEqual(self.failed(self.EPOCH+3600),(2,self.EPOCH))
        # Clamped, so ten more minutes without a success is Down rather than hidden by the skew.
        service=dict(LoadState='loaded',ActiveState='failed',Result='exit-code',ExecMainStatus='2',ExecMainExitTimestampMonotonic='950000000')
        self.assertEqual(health.polling_status(service,{'LoadState':'loaded','ActiveState':'active'},1601,self.EPOCH+601,self.EPOCH)[0],0)
    def test_running_without_start_time_is_just_started(self):
        starting=dict(ActiveState='activating',ExecMainStartTimestampMonotonic='0',ExecMainExitTimestampMonotonic='0')
        self.assertEqual(self.poll(self.EPOCH-100,**starting),(1,self.EPOCH-100))
        self.assertEqual(self.poll(self.EPOCH-700,**starting)[0],0)  # the stall check still applies
    def test_hung_run_is_down(self):
        self.assertEqual(self.poll(self.EPOCH-60,ActiveState='activating',ExecMainStartTimestampMonotonic='300000000',ExecMainExitTimestampMonotonic='0')[0],0)
    def test_inactive_timer_or_missing_unit_is_down(self):
        self.assertEqual(self.poll(self.EPOCH-60,timer={'LoadState':'loaded','ActiveState':'inactive'}),(0,self.EPOCH-60))
        self.assertEqual(self.poll(self.EPOCH-60,LoadState='not-found')[0],0)
        self.assertEqual(self.poll(self.EPOCH-60,timer={'LoadState':'not-found','ActiveState':'inactive'})[0],0)
    def journal(self,journal_success,last_success=None,monotonic=1000,epoch=None,timer=None,**kw):
        # Defaults to a run in progress since 20 s (no idle success visible), unless overridden.
        service={'LoadState':'loaded','ActiveState':'activating','Result':'success','ExecMainStatus':'0',
                 'ExecMainStartTimestampMonotonic':str((monotonic-20)*1000000),'ExecMainExitTimestampMonotonic':'0'}
        service.update(kw)
        return health.polling_status(service,timer or {'LoadState':'loaded','ActiveState':'active'},monotonic,
                                     self.EPOCH if epoch is None else epoch,last_success,journal_success=journal_success)
    def test_phase_locked_runs_follow_the_journal(self):
        # Slow polls (run plus OnUnitInactiveSec about 125 s) phase-lock with the 126 s collector cycle: every sample
        # sees the unit running, but the journal records a success before each sample.
        last=self.EPOCH-50
        for k in range(6):
            now=self.EPOCH+126*k
            journal=now-25
            status,last=self.journal(journal,last,monotonic=1000+126*k,epoch=now,
                                     ActiveState='active' if k%2 else 'activating')
            self.assertEqual((status,last),(1,journal),k)
    def test_journal_stall_is_down_after_600_s(self):
        self.assertEqual(self.journal(self.EPOCH-601,self.EPOCH-601),(0,self.EPOCH-601))
        self.assertEqual(self.journal(self.EPOCH-600,self.EPOCH-600),(1,self.EPOCH-600))
        self.assertEqual(self.journal(self.EPOCH-601,None),(0,self.EPOCH-601))
    def test_hung_run_with_fresh_journal_is_down(self):
        self.assertEqual(self.journal(self.EPOCH-30,self.EPOCH-30,ExecMainStartTimestampMonotonic=str(399*1000000))[0],0)
        self.assertEqual(self.journal(self.EPOCH-30,self.EPOCH-30,ExecMainStartTimestampMonotonic=str(400*1000000))[0],1)
    def test_failed_idle_run_uses_the_journal_success(self):
        failed={'ActiveState':'failed','Result':'exit-code','ExecMainStatus':'2','ExecMainExitTimestampMonotonic':'950000000'}
        self.assertEqual(self.journal(self.EPOCH-120,self.EPOCH-400,**failed),(2,self.EPOCH-120))
        self.assertEqual(self.journal(self.EPOCH-601,self.EPOCH-700,**failed),(0,self.EPOCH-601))
    def test_future_journal_is_ignored_and_a_past_one_seeds_an_empty_state(self):
        self.assertEqual(self.journal(self.EPOCH+3600,self.EPOCH-100),(1,self.EPOCH-100))
        self.assertEqual(self.journal(self.EPOCH+3600,None),(1,self.EPOCH))  # seeded with now, as without a journal
        self.assertEqual(self.journal(self.EPOCH-200,None),(1,self.EPOCH-200))
    def test_future_journal_cannot_hide_a_failed_streak(self):
        # After a clock step back the journal's newest success stays in the future and is re-read every sample;
        # with no real success since, a failed streak still reaches Down after 600 s.
        failed={'ActiveState':'failed','Result':'exit-code','ExecMainStatus':'2','ExecMainExitTimestampMonotonic':'950000000'}
        last=self.EPOCH
        for elapsed,expected in ((0,2),(126,2),(300,2),(600,2),(601,0)):
            status,last=self.journal(self.EPOCH+3600,last,monotonic=1000+elapsed,epoch=self.EPOCH+elapsed,**failed)
            self.assertEqual((status,last),(expected,self.EPOCH),elapsed)
    def test_older_or_missing_journal_never_lowers_the_saved_success(self):
        self.assertEqual(self.journal(self.EPOCH-500,self.EPOCH-100),(1,self.EPOCH-100))
        self.assertEqual(self.poll(self.EPOCH-500),(1,self.EPOCH-50))
        self.assertEqual(health.polling_status({'LoadState':'loaded','ActiveState':'inactive','Result':'success','ExecMainStatus':'0',
                                                'ExecMainExitTimestampMonotonic':'950000000'},{'LoadState':'loaded','ActiveState':'active'},
                                               1000,self.EPOCH,self.EPOCH-500,journal_success=self.EPOCH-300),(1,self.EPOCH-50))
    def test_journal_success_epoch(self):
        def runner(stdout='',returncode=0,error=None):
            calls=[]
            def fake(args,timeout=None):
                calls.append((args,timeout))
                if error:
                    raise error
                return Mock(returncode=returncode,stdout=stdout)
            return fake,calls
        unit='mw-conversation-poll.service'
        entry=f'{{"__REALTIME_TIMESTAMP":"1800000000123456","MESSAGE_ID":"7ad2d189f7e94e70a38c781354912448","UNIT":"{unit}","_PID":"1"}}\n'
        fake,calls=runner(entry)
        self.assertEqual(health.journal_success_epoch(unit,runner=fake),1800000000)
        args,timeout=calls[0]
        self.assertEqual(args[0],'journalctl')
        self.assertIn(unit,args)
        self.assertIn('MESSAGE_ID=7ad2d189f7e94e70a38c781354912448',args)
        self.assertTrue({'-o','json','-n','1','-r','-q','--no-pager'}<=set(args))
        self.assertEqual(timeout,15)
        for fake,_ in (runner(''),runner('\n'),runner(entry,returncode=1),runner('not json'),runner('[]'),
                       runner(entry.replace(unit,'other.service')),runner(entry.replace('7ad2d1','000000')),
                       runner(entry.replace('"_PID":"1"','"_PID":"4242"')),runner(entry.replace(',"_PID":"1"','')),
                       runner(f'{{"MESSAGE_ID":"7ad2d189f7e94e70a38c781354912448","UNIT":"{unit}"}}'),
                       runner(error=health.subprocess.TimeoutExpired('journalctl',15)),runner(error=OSError())):
            self.assertIsNone(health.journal_success_epoch(unit,runner=fake))
    def test_shared_timer_rule_is_unchanged_for_other_jobs(self):
        # Other timers keep timer_status: a failed run there is still Down.
        service=dict(LoadState='loaded',ActiveState='failed',Result='exit-code',ExecMainStatus='2',ExecMainExitTimestampMonotonic='950000000')
        self.assertEqual(health.timer_status(service,{'LoadState':'loaded','ActiveState':'active'},1000,dt.datetime(2026,9,22,12),180,300),0)

class ReceiptSnapshotTests(unittest.TestCase):
    def setUp(self):
        self.values={k:0 for k in ('pending_images','validated_receipts','held_receipts','pending_reviews','approved_payments','completed_payments','oldest_pending_seconds','stalled_jobs','unnotified_holds','unconfirmed_postings','undelivered_reviews','overdue_reviews','failed_notifications')}
        self.values['status']=1
    def test_extra_integer_fields_such_as_ingress_review_open_are_exported(self):
        self.values['ingress_review_open']=4
        snapshot=health.receipt_snapshot({'receipt_summary_enabled':True},Mock(return_value=1),Mock(return_value=self.values))
        self.assertEqual((snapshot['status'],snapshot['ingress_review_open']),(1,4))
    def test_recent_queue_is_not_failure(self):
        self.values['pending_images']=2
        self.assertEqual(health.receipt_snapshot({'receipt_summary_enabled':True},Mock(return_value=1),Mock(return_value=self.values))['status'],1)
    def test_database_and_import_failure_are_down_not_empty(self):
        c={'receipt_summary_enabled':True};job=Mock(return_value=1)
        result=health.receipt_snapshot(c,job,Mock(side_effect=RuntimeError()))
        self.assertEqual(result,{'status':0,'inspection_failed':1})
        with patch.dict('sys.modules',{'mw_integration_agent.receipt_health':None}):
            self.assertEqual(health.receipt_snapshot(c,job),result)
    def test_paused_has_no_queue_counts_and_does_not_inspect(self):
        inspector=Mock();job=Mock()
        self.assertEqual(health.receipt_snapshot({},job,inspector),{'status':3})
        inspector.assert_not_called();job.assert_not_called()
    def test_missing_or_invalid_fields_fail_closed(self):
        for value in ({'status':1},dict(self.values,pending_images=-1),dict(self.values,status=99)):
            self.assertEqual(health.receipt_snapshot({'receipt_summary_enabled':True},Mock(return_value=1),Mock(return_value=value))['status'],0)
    def test_service_failure_cannot_be_hidden_by_healthy_queue(self):
        self.assertEqual(health.receipt_snapshot({'receipt_summary_enabled':True},Mock(return_value=0),Mock(return_value=self.values))['status'],0)

class RelaySnapshotTests(unittest.TestCase):
    def setUp(self):
        self.values={'status':1,'completed_at':990,'completed_success':1,'backlog':0,
                     'oldest_unexported_seconds':0,'missing_intents':0,'running':0,'inspection_failed':0}
    def test_running_systemd_success_cannot_hide_previous_failure(self):
        self.values.update(status=0,completed_success=0,running=1)
        result=health.relay_snapshot({},Mock(return_value=1),Mock(return_value=self.values))
        self.assertEqual(result['status'],0)
    def test_valid_completed_success_and_empty_backlog_are_healthy(self):
        self.assertEqual(health.relay_snapshot({},Mock(return_value=1),Mock(return_value=self.values))['status'],1)
    def test_backlog_degradation_survives_running_service(self):
        self.values.update(status=2,backlog=1,oldest_unexported_seconds=200,running=1)
        self.assertEqual(health.relay_snapshot({},Mock(return_value=1),Mock(return_value=self.values))['status'],2)
    def test_failed_missing_or_invalid_inspection_fails_closed(self):
        for inspector in (Mock(side_effect=RuntimeError()),Mock(return_value={}),
                          Mock(return_value=dict(self.values,backlog=-1))):
            self.assertEqual(health.relay_snapshot({},Mock(return_value=1),inspector),{'status':0,'inspection_failed':1})
    def test_disabled_timer_or_failed_properties_cannot_be_hidden(self):
        self.assertEqual(health.relay_snapshot({},Mock(return_value=0),Mock(return_value=self.values))['status'],0)
        self.assertEqual(health.relay_snapshot({},Mock(side_effect=RuntimeError()),Mock(return_value=self.values))['status'],0)

class WebhookReadinessTests(unittest.TestCase):
    def test_ready_with_code_version_is_healthy_and_reports_version(self):
        fetch=Mock(return_value='{"ready": true, "code_version": "abc", "started_at": "t", "failed": []}')
        self.assertEqual(health.readiness(fetch),(1,'abc'))
        fetch.assert_called_once_with('http://127.0.0.1:8000/ready')
    def test_not_ready_unavailable_invalid_or_unversioned_is_down(self):
        import urllib.error
        for fetch in [Mock(side_effect=urllib.error.HTTPError('http://127.0.0.1:8000/ready',503,'x',{},None)),Mock(side_effect=TimeoutError()),
                      Mock(return_value='mw-instagram-webhook'),Mock(return_value='[]'),Mock(return_value='{"ready": false, "code_version": "abc"}'),
                      Mock(return_value='{"ready": "true", "code_version": "abc"}'),Mock(return_value='{"ready": true, "code_version": ""}'),
                      Mock(return_value='{"ready": true, "code_version": null}'),Mock(return_value='{"ready": true}')]:
            with self.subTest(fetch=fetch):self.assertEqual(health.readiness(fetch),(0,None))


class ProbeConnection:
    """One fake psycopg connection: records statements, answers SELECT 1 and the uptime read."""
    def __init__(self):
        self.statements=[]
    def execute(self,sql,params=None):
        self.statements.append(sql)
        row=(1,) if sql=='SELECT 1' else ('loan_manager_prod','mw_integration_agent','on',5,dt.datetime.now(dt.UTC))
        return Mock(fetchone=Mock(return_value=row))
    @contextmanager
    def transaction(self):
        yield
    def close(self):
        pass
    def __enter__(self):
        return self
    def __exit__(self,*exc):
        self.close()


def agent_package_available():
    source=pathlib.Path(__file__).parents[3]/'integration-agent'/'src'
    if source.is_dir() and str(source) not in sys.path:
        sys.path.append(str(source))
    try:
        import psycopg  # noqa: F401
        import mw_integration_agent.state  # noqa: F401
    except ImportError:
        return False
    return True


@unittest.skipUnless(agent_package_available(),'integration-agent package and psycopg required')
class DatabaseProbeTests(unittest.TestCase):
    """ALL-ARCH-03: each login follows its auth key; under IAM the first statement is SET ROLE."""
    IAM_USER='mw-integration-agent@clever-oasis-508610-n7.iam'
    CONFIG={'state_backend':'postgres','agent_database_host':'127.0.0.1','agent_database_port':5432,'agent_database_name':'mw_agent',
            'state_generation':'11111111-1111-4111-8111-111111111111','database_host':'127.0.0.1','database_port':5432,
            'database_name':'loan_manager_prod','database_user':'mw_integration_agent'}

    def probe(self,config,load_secret,extras=None):
        from mw_integration_agent import config as agent_config, state
        connections=[]
        def connect(**kwargs):
            connections.append((kwargs,ProbeConnection()));return connections[-1][1]
        with patch('psycopg.connect',side_effect=connect),patch.object(state,'load_secret',load_secret), \
             patch.object(agent_config,'load_secret',load_secret):
            result=health.database_probe(config,extras)
        return result,connections

    def test_r089_reads_share_the_read_only_reporting_connection(self):
        extras={}
        (status,_),connections=self.probe(self.CONFIG,Mock(return_value='synthetic'),extras)
        self.assertEqual(status,1)
        business=connections[1][1].statements
        self.assertIn('SELECT * FROM monitoring.pwa_ops_health_v1()',business)
        self.assertTrue(any('monitoring.pg_stat_statements' in s for s in business))
        self.assertIn('default_transaction_read_only=on',connections[1][0]['options'])
        # The fake answers the uptime row shape, so both reads fail closed instead of exporting it.
        self.assertEqual((extras['ops_health'],extras['pg_stat']),(None,{'status':0}))
        extras={};self.probe(dict(self.CONFIG,database_name='loan_manager_dev'),Mock(return_value='synthetic'),extras)
        self.assertEqual(extras,{})

    def test_iam_logins_set_worker_and_integration_roles_first(self):
        config=dict(self.CONFIG,agent_database_auth='iam',database_auth='iam',database_iam_user=self.IAM_USER)
        (status,sample),connections=self.probe(config,Mock(side_effect=AssertionError('no password file under IAM')))
        self.assertEqual((status,sample[0]['status']),(1,1))
        (central,central_conn),(business,business_conn)=connections
        self.assertEqual(central_conn.statements[0],'SET ROLE mw_agent_worker')
        self.assertEqual(business_conn.statements[0],'SET ROLE mw_integration_agent')
        for kwargs in (central,business):
            self.assertEqual((kwargs['user'],kwargs['port'],'password' in kwargs),(self.IAM_USER,5433,False))
            self.assertIn('default_transaction_read_only=on',kwargs['options'])

    def test_password_logins_are_the_roles_themselves(self):
        (status,sample),connections=self.probe(self.CONFIG,Mock(return_value='synthetic'))
        self.assertEqual((status,sample[0]['status']),(1,1))
        self.assertEqual([(k['user'],k['port']) for k,_ in connections],[('mw_agent_worker',5432),('mw_integration_agent',5432)])
        self.assertFalse([s for _,c in connections for s in c.statements if s.startswith('SET ROLE')])



# R089 (design section A) collector additions. Every external call is a fake; the only socket is a loopback test server.
NOW=1_800_000_000.0
ORIGINS={'pwa_api_reader_prod':'https://mw-credit-app-read-prod-737787224638.asia-southeast1.run.app',
         'pwa_api_command_prod':'https://mw-credit-app-command-prod-737787224638.asia-southeast1.run.app',
         'pwa_api_reader_dev':'https://mw-credit-app-read-dev-737787224638.asia-southeast1.run.app',
         'pwa_api_command_dev':'https://mw-credit-app-command-dev-737787224638.asia-southeast1.run.app',
         'pwa_api_chat_prod':'https://mw-credit-app-chat-prod-737787224638.asia-southeast1.run.app',
         'pwa_api_chat_dev':'https://mw-credit-app-chat-dev-737787224638.asia-southeast1.run.app'}


def iso(seconds_ago):
    return dt.datetime.fromtimestamp(NOW-seconds_ago,dt.timezone.utc).isoformat().replace('+00:00','Z')


class PwaApiHealthTests(unittest.TestCase):
    def test_health_200_is_up_without_credentials(self):
        fetcher=Mock(return_value=(200,'{"ok":true}'))
        for component in health.PWA_API_COMPONENTS:
            self.assertEqual(health.pwa_api_status(component,ORIGINS,fetcher),1)
        self.assertEqual([c.args for c in fetcher.call_args_list],[(ORIGINS[c]+'/health',) for c in health.PWA_API_COMPONENTS])
    def test_any_other_answer_or_failure_is_down(self):
        for fetcher in (Mock(return_value=(503,'')),Mock(return_value=(302,'')),Mock(side_effect=TimeoutError()),Mock(side_effect=OSError())):
            self.assertEqual(health.pwa_api_status('pwa_api_reader_prod',ORIGINS,fetcher),0)
    def test_missing_file_or_unreviewed_origin_is_unknown_and_never_fetched(self):
        for origins in (None,{},dict(ORIGINS,pwa_api_reader_prod='https://example.invalid'),
                        dict(ORIGINS,pwa_api_reader_prod=ORIGINS['pwa_api_reader_dev']),dict(ORIGINS,pwa_api_command_prod=ORIGINS['pwa_api_reader_prod'])):
            fetcher=Mock()
            self.assertIn(health.pwa_api_status('pwa_api_reader_prod',origins,fetcher) if origins is None or origins.get('pwa_api_reader_prod')!=ORIGINS['pwa_api_reader_prod']
                          else health.pwa_api_status('pwa_api_command_prod',origins,fetcher),(4,))
            fetcher.assert_not_called()
        with self.assertRaises(ValueError):health.pwa_api_status('pwa_api_other_prod',ORIGINS,Mock())
    def test_six_components_including_chat(self):
        # R093: reader, command and chat per environment; chat origins must name the chat service of the same environment.
        self.assertEqual(sorted(health.PWA_API_COMPONENTS),sorted(ORIGINS))
        self.assertEqual(len(health.PWA_API_COMPONENTS),6)
        fetcher=Mock(return_value=(200,''))
        self.assertEqual(health.pwa_api_status('pwa_api_chat_prod',ORIGINS,fetcher),1)
        fetcher.assert_called_once_with(ORIGINS['pwa_api_chat_prod']+'/health')
        for wrong in (ORIGINS['pwa_api_chat_dev'],ORIGINS['pwa_api_reader_prod'],ORIGINS['pwa_api_command_prod'],
                      'https://mw-credit-app-chat-prod-pvrgvyg3oq-as.a.run.app','https://mw-credit-app-chat-prod-737787224638.asia-southeast1.run.app/x',
                      'http://mw-credit-app-chat-prod-737787224638.asia-southeast1.run.app',None,7):
            fetcher=Mock()
            self.assertEqual(health.pwa_api_status('pwa_api_chat_prod',dict(ORIGINS,pwa_api_chat_prod=wrong),fetcher),4)
            fetcher.assert_not_called()
        origins=dict(ORIGINS);del origins['pwa_api_chat_dev']
        fetcher=Mock()
        self.assertEqual(health.pwa_api_status('pwa_api_chat_dev',origins,fetcher),4)
        fetcher.assert_not_called()
        self.assertEqual(health.pwa_api_status('pwa_api_reader_dev',origins,Mock(return_value=(200,''))),1)
    def test_origins_file(self):
        import tempfile,json
        with tempfile.TemporaryDirectory() as d:
            path=pathlib.Path(d)/'origins.json'
            self.assertIsNone(health.load_origins(path))
            path.write_text('not json');self.assertIsNone(health.load_origins(path))
            path.write_text('[]');self.assertIsNone(health.load_origins(path))
            path.write_text(json.dumps(ORIGINS));self.assertEqual(health.load_origins(path),ORIGINS)


class BoundedFetchTests(unittest.TestCase):
    """Loopback server only: no redirect is followed and the whole call ends at the deadline."""
    def serve(self,handler):
        import http.server,threading
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        self.addCleanup(server.server_close);self.addCleanup(server.shutdown)
        return 'http://127.0.0.1:%d'%server.server_address[1]
    def test_status_body_redirect_and_deadline(self):
        import http.server
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self,*a):pass
            def do_GET(self):
                if self.path=='/redirect':
                    self.send_response(302);self.send_header('Location','/ok');self.end_headers();return
                body=b'{"status":"ok","enabled":true}'
                self.send_response(200);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
        base=self.serve(Handler)
        self.assertEqual(health.bounded_fetch(base+'/ok'),(200,'{"status":"ok","enabled":true}'))
        self.assertEqual(health.bounded_fetch(base+'/redirect')[0],302)
        ticks=iter([0,0,100])
        with self.assertRaises(TimeoutError):health.bounded_fetch(base+'/ok',clock=lambda:next(ticks))
        with self.assertRaises(ValueError):health.bounded_fetch(base+'/ok',limit=4)


class RecognizerTests(unittest.TestCase):
    CONFIG={'receipt_recognition_listen_host':'10.148.0.2','receipt_recognition_listen_port':8790,'receipt_recognition_provider':'gemini'}
    def test_healthz_states(self):
        for answer,expected in [((200,'{"status":"ok","enabled":true}'),1),((200,'{"status":"ok","enabled":false}'),3),
                                ((200,'{"status":"ok"}'),0),((200,'{"status":"busy","enabled":true}'),0),((503,''),0),((200,'not json'),0)]:
            fetcher=Mock(return_value=answer)
            self.assertEqual(health.recognizer_health(self.CONFIG,fetcher),expected)
            fetcher.assert_called_once_with('http://10.148.0.2:8790/healthz')
        self.assertEqual(health.recognizer_health(self.CONFIG,Mock(side_effect=TimeoutError())),0)
    def test_unconfigured_listener_is_unknown(self):
        fetcher=Mock()
        self.assertEqual(health.recognizer_health({},fetcher),4);fetcher.assert_not_called()
    def test_provider_and_restart_age(self):
        unit={'ActiveState':'active','ActiveEnterTimestampMonotonic':'400000000'}
        self.assertEqual(health.recognizer_timing(self.CONFIG,unit,1000,{'extractions_24h':3}),{'provider':1,'restart_age_seconds':600,'extractions_24h':3})
        self.assertEqual(health.recognizer_timing(dict(self.CONFIG,receipt_recognition_provider='codex'),{'ActiveState':'failed'},1000,{}),{'provider':2,'restart_age_seconds':None})
    def test_model_is_a_field_label(self):
        unit={'ActiveState':'active','ActiveEnterTimestampMonotonic':'400000000'}
        fields=health.recognizer_timing(dict(self.CONFIG,gemini_model='gemini-3.5-flash-lite'),unit,1000,{})
        self.assertEqual(fields,{'provider':1,'restart_age_seconds':600,'model:gemini-3.5-flash-lite':1})
        series=health.timing_series('recognizer',fields,{},'t')
        self.assertIn('model:gemini-3.5-flash-lite',[s['metric']['labels']['field'] for s in series])
        self.assertTrue(all(s['valueType']=='INT64' for s in series))
        # Not a plain lower-case id (or too long, or not a string): omitted, the numeric provider stays.
        for bad in ('Gemini 3.5','gemini/3.5','a'*65,'',None,35):
            self.assertEqual(health.recognizer_timing(dict(self.CONFIG,gemini_model=bad),unit,1000,{}),{'provider':1,'restart_age_seconds':600},bad)
        # Codex: the model of <codex_home>/config.toml; unreadable or absent gives no model field.
        codex=dict(self.CONFIG,receipt_recognition_provider='codex',codex_home='/home/agent/.codex')
        read=Mock(return_value='model = "gpt-5.5-codex"\nmodel_reasoning_effort = "high"\n')
        self.assertEqual(health.recognizer_timing(codex,unit,1000,{},read=read)['model:gpt-5.5-codex'],1)
        self.assertEqual(str(read.call_args[0][0]),'/home/agent/.codex/config.toml')
        self.assertNotIn('model:',''.join(health.recognizer_timing(codex,unit,1000,{},read=Mock(side_effect=PermissionError()))))
        self.assertNotIn('model:',''.join(health.recognizer_timing(codex,unit,1000,{},read=Mock(return_value='x = 1'))))
        self.assertNotIn('model:',''.join(health.recognizer_timing(codex,unit,1000,{},read=Mock(return_value='not toml ['))))

    def test_r142_reports_the_prod_callers_route(self):
        unit={'ActiveState':'active','ActiveEnterTimestampMonotonic':'400000000'}
        dev={'email':'mw-credit-app-command-dev@clever-oasis-508610-n7.iam.gserviceaccount.com','subject':'1'*21,'provider':'gemini'}
        prod={'email':health.PROD_CALLER,'subject':'2'*21,'provider':'claude','fallback':'gemini','qr_reference':True}
        config=dict(self.CONFIG,gemini_model='gemini-3.5-flash-lite',receipt_claude_model='claude-opus-5-5',receipt_recognition_callers=[dev,prod])
        self.assertEqual(health.recognizer_timing(config,unit,1000,{}),
                         {'provider':3,'fallback':1,'model:claude-opus-5-5':1,'restart_age_seconds':600})
        # No route keys on the PROD caller (or no PROD caller): the global provider, no fallback field.
        for callers in ([dev,{'email':health.PROD_CALLER,'subject':'2'*21}],[dev],None,'bad'):
            self.assertEqual(health.recognizer_timing(dict(config,receipt_recognition_callers=callers),unit,1000,{}),
                             {'provider':1,'model:gemini-3.5-flash-lite':1,'restart_age_seconds':600},callers)
        # A similar but different caller email is not the PROD caller.
        other=dict(prod,email='x-'+health.PROD_CALLER)
        self.assertEqual(health.recognizer_timing(dict(config,receipt_recognition_callers=[other]),unit,1000,{})['provider'],1)
        # A malformed Claude model is omitted; the numeric provider stays.
        for bad in ('Claude Opus','claude/opus','a'*65,'',None,5):
            self.assertEqual(health.recognizer_timing(dict(config,receipt_claude_model=bad),unit,1000,{}),
                             {'provider':3,'fallback':1,'restart_age_seconds':600},bad)
        series=health.timing_series('recognizer',health.recognizer_timing(config,unit,1000,{}),{},'t')
        self.assertEqual(sorted(s['metric']['labels']['field'] for s in series),['fallback','model:claude-opus-5-5','provider','restart_age_seconds'])
    def test_r142_receipt_cycle_route(self):
        config={'gemini_model':'gemini-3.5-flash-lite','receipt_claude_model':'claude-opus-5-5'}
        self.assertEqual(health.receipt_cycle_timing(dict(config,receipt_extraction_provider='claude',receipt_cycle_fallback='gemini')),
                         {'provider':3,'fallback':1,'model:claude-opus-5-5':1})
        self.assertEqual(health.receipt_cycle_timing(dict(config,receipt_extraction_provider='gemini')),{'provider':1,'model:gemini-3.5-flash-lite':1})
        self.assertEqual(health.receipt_cycle_timing({},read=Mock(side_effect=PermissionError())),{'provider':2})  # codex default


class GoogleApiTests(unittest.TestCase):
    def fetcher(self,answers,timeouts=None):
        calls=[]
        def fetch(url,headers=None,timeout=None):
            calls.append((url,headers))
            if timeouts is not None:timeouts.append(timeout)
            return answers[len(calls)-1]
        return fetch,calls
    def test_cloud_sql_backup_age_status_type_retention(self):
        import json
        runs={'items':[{'status':'SUCCESSFUL','type':'AUTOMATED','windowStartTime':iso(90000),'endTime':iso(86400)},
                       {'status':'FAILED','type':'AUTOMATED','windowStartTime':iso(3600)}]}
        instance={'settings':{'backupConfiguration':{'transactionLogRetentionDays':7}}}
        fetch,calls=self.fetcher([(200,json.dumps(runs)),(200,json.dumps(instance))])
        self.assertEqual(health.cloud_sql_backup('synthetic-token',NOW,fetch),{'status':0,'age_seconds':86400,'type':1,'log_retention_days':7})
        self.assertEqual(calls[0],('https://sqladmin.googleapis.com/v1/projects/clever-oasis-508610-n7/instances/mw-credit-pg-20261017/backupRuns?maxResults=5',{'Authorization':'Bearer synthetic-token'}))
        fetch,_=self.fetcher([(200,json.dumps({'items':[{'status':'RUNNING','windowStartTime':iso(60)}]+runs['items']})),(200,'{}')])
        self.assertEqual(health.cloud_sql_backup('t',NOW,fetch),{'status':2,'age_seconds':86400,'type':1})
        fetch,_=self.fetcher([(200,'{}'),(200,'{}')])
        self.assertEqual(health.cloud_sql_backup('t',NOW,fetch),{})
        fetch,_=self.fetcher([(403,'')])
        with self.assertRaises(RuntimeError):health.cloud_sql_backup('t',NOW,fetch)
    def test_debian_snapshot_newest_ready(self):
        import json
        items={'items':[{'status':'READY','creationTimestamp':iso(72000)},{'status':'READY','creationTimestamp':iso(160000)},{'status':'CREATING','creationTimestamp':iso(60)}]}
        fetch,calls=self.fetcher([(200,json.dumps(items))])
        self.assertEqual(health.debian_snapshot('t',NOW,fetch),{'age_seconds':72000})
        self.assertIn('filter=sourceDisk%20eq%20.%2Avm-mw-credit-agent',calls[0][0])
        # The Compute API answers 400 to filter plus orderBy; the newest is picked locally.
        self.assertNotIn('orderBy',calls[0][0]);self.assertNotIn('pageToken',calls[0][0])
        self.assertEqual(calls[0][1],{'Authorization':'Bearer t'})
        fetch,_=self.fetcher([(200,'{}')]);self.assertEqual(health.debian_snapshot('t',NOW,fetch),{})
    def test_debian_snapshot_newest_ready_across_pages(self):
        import json
        pages=[{'items':[{'status':'READY','creationTimestamp':iso(160000)},{'status':'CREATING','creationTimestamp':iso(10)}],'nextPageToken':'p/2+'},
               {'items':[{'status':'READY','creationTimestamp':iso(7200)},{'status':'FAILED','creationTimestamp':iso(60)}],'nextPageToken':'p3'},
               {'items':[{'status':'READY','creationTimestamp':iso(90000)}]}]
        timeouts=[];clock=iter([0,0,3,7]).__next__
        fetch,calls=self.fetcher([(200,json.dumps(p)) for p in pages],timeouts)
        self.assertEqual(health.debian_snapshot('t',NOW,fetch,clock=clock),{'age_seconds':7200})
        self.assertEqual(len(calls),3)
        self.assertTrue(all('orderBy' not in url for url,_ in calls))
        self.assertIn('&pageToken=p%2F2%2B',calls[1][0]);self.assertIn('&pageToken=p3',calls[2][0])
        self.assertEqual(timeouts,[10,7,3])  # one shared 10 s deadline across pages
    def test_debian_snapshot_errors_are_visible_not_exported(self):
        import json
        fetch,calls=self.fetcher([(400,'')])
        out=health.debian_snapshot('t',NOW,fetch);self.assertEqual(out,{'error':'http_400'});self.assertEqual(len(calls),1)
        self.assertEqual(health.timing_series('debian_snapshot',out,{},'t'),[])
        self.assertEqual(health.debian_snapshot('t',NOW,Mock(side_effect=TimeoutError())),{'error':'TimeoutError'})
        fetch,_=self.fetcher([(200,'not json')]);self.assertEqual(health.debian_snapshot('t',NOW,fetch),{'error':'JSONDecodeError'})
        fetch,calls=self.fetcher([(200,json.dumps({'items':[],'nextPageToken':'x'}))]*health.SNAPSHOT_PAGES)
        self.assertEqual(health.debian_snapshot('t',NOW,fetch),{'error':'too_many_pages'});self.assertEqual(len(calls),health.SNAPSHOT_PAGES)
        fetch,calls=self.fetcher([(200,json.dumps({'items':[],'nextPageToken':'x'}))]*2)
        self.assertEqual(health.debian_snapshot('t',NOW,fetch,clock=iter([0,0,10]).__next__),{'error':'TimeoutError'});self.assertEqual(len(calls),1)


class AgentUnitTests(unittest.TestCase):
    def test_audit_retention_result_and_age(self):
        unit=dict(LoadState='loaded',Result='success',ExecMainStatus='0',ExecMainExitTimestampMonotonic='900000000')
        self.assertEqual(health.audit_retention(unit,1000,NOW),{'result':1,'age_seconds':100})
        self.assertEqual(health.audit_retention(dict(unit,Result='exit-code',ExecMainStatus='1'),1000,NOW)['result'],0)
        self.assertEqual(health.audit_retention({'LoadState':'not-found'},1000,NOW),{})
    def test_code_version_match(self):
        self.assertEqual(health.code_version_match({'code_version':'6ea1540'},'6ea1540'),1)
        self.assertEqual(health.code_version_match({'code_version':'7e108bc9'},'6ea1540'),0)
        self.assertIsNone(health.code_version_match({},'6ea1540'));self.assertIsNone(health.code_version_match({'code_version':'x'},None))


class FakeReportingConnection:
    def __init__(self,row=None,error=None):
        self.row,self.error,self.statements=row,error,[]
    @contextmanager
    def transaction(self):
        yield
    def execute(self,sql,params=None):
        self.statements.append(sql)
        if self.error:raise self.error
        return Mock(fetchone=Mock(return_value=self.row))


class PwaOpsTests(unittest.TestCase):
    def snapshot(self,**over):
        values=dict(pending=0,oldest_pending_seconds=None,delivered_24h=7,failed_24h=0,subscriptions=4,last_dispatch_age_seconds=60,
                    daily_completed_at=dt.datetime.fromtimestamp(NOW-38000,dt.timezone.utc),daily_state='completed',
                    analytics_completed_at=dt.datetime.fromtimestamp(NOW-2460,dt.timezone.utc),analytics_state='completed')
        values.update(over);return values
    def test_function_call_in_a_savepoint(self):
        conn=FakeReportingConnection(row=tuple(self.snapshot().values()))
        self.assertEqual(health.ops_health_snapshot(conn),self.snapshot())
        self.assertEqual(conn.statements,['SELECT * FROM monitoring.pwa_ops_health_v1()'])
        self.assertIsNone(health.ops_health_snapshot(FakeReportingConnection(error=RuntimeError('permission denied'))))
        self.assertIsNone(health.ops_health_snapshot(FakeReportingConnection(row=(1,2))))
    def test_fields_on_time_overdue_and_unreadable(self):
        notify,jobs=health.pwa_ops_fields(self.snapshot(),NOW)
        self.assertEqual(notify,{'pending':0,'delivered_24h':7,'failed_24h':0,'subscriptions':4,'oldest_pending_seconds':0,'last_dispatch_age_seconds':60})
        self.assertEqual(jobs,{'daily_charges_age_seconds':38000,'daily_charges_state':1,'recent_analytics_age_seconds':2460,'recent_analytics_state':1,'status':1})
        notify,jobs=health.pwa_ops_fields(self.snapshot(pending=2,oldest_pending_seconds=950,analytics_completed_at=dt.datetime.fromtimestamp(NOW-4600,dt.timezone.utc)),NOW)
        self.assertEqual((notify['oldest_pending_seconds'],jobs['recent_analytics_state'],jobs['status']),(950,2,2))
        _,jobs=health.pwa_ops_fields(self.snapshot(daily_completed_at=None),NOW)
        self.assertEqual((jobs['daily_charges_age_seconds'],jobs['daily_charges_state'],jobs['status']),(None,2,2))
        self.assertEqual(health.pwa_ops_fields(None,NOW),({},{'status':4}))
    def test_pg_stat_share_rate_and_not_granted(self):
        conn=FakeReportingConnection(row=('42',1200,600.0,1500.0))
        snap=health.pg_stat_snapshot(conn)
        self.assertEqual(snap,{'status':1,'queryid':'42','calls':1200,'share':40.0})
        self.assertNotIn('query',conn.statements[0].replace('queryid',''))
        fields,state=health.pg_stat_fields(snap,{'queryid':'42','calls':1080,'at':NOW-120},NOW)
        self.assertEqual(fields,{'status':1,'top1_share_percent':40,'top1_calls_per_min':60})
        self.assertEqual(state,{'queryid':'42','calls':1200,'at':NOW})
        fields,_=health.pg_stat_fields(snap,{'queryid':'7','calls':1,'at':NOW-120},NOW)
        self.assertNotIn('top1_calls_per_min',fields)
        denied=health.pg_stat_snapshot(FakeReportingConnection(error=RuntimeError('permission denied')))
        self.assertEqual(health.pg_stat_fields(denied,None,NOW),({'status':0},None))


class AgentSnapshotTests(unittest.TestCase):
    def rows(self):
        t=lambda s:dt.datetime.fromtimestamp(NOW-s,dt.timezone.utc)
        return {'recognizer':[(11,9,1,1)],'recognizer_call':[(t(30),12.6)]}
    def test_counts_and_points(self):
        out=health.agent_snapshot({},{},lambda config,since:self.rows())
        self.assertEqual(out['recognizer'],{'extractions_24h':11,'valid_24h':9,'timeouts_24h':1,'unreadable_24h':1})
        self.assertEqual(out['recognizer_call'][1],{'seconds':13})
        self.assertEqual(set(out),{'recognizer','recognizer_call','group_chat','group_chat_call','review_app'})
        self.assertEqual(out['review_app'],dict.fromkeys(health.REVIEW_APP_SECTIONS))
        self.assertEqual(out['group_chat'],dict.fromkeys(health.GROUP_CHAT_SECTIONS))  # not read here: no report
    def test_since_is_the_last_sent_point(self):
        reader=Mock(return_value=self.rows())
        health.agent_snapshot({},{'recognizer_call':'2026-10-22T03:00:00+00:00'},reader)
        self.assertEqual(reader.call_args.args[1]['recognizer_call'],dt.datetime(2026,10,22,3,tzinfo=dt.timezone.utc))
    def test_unreadable_agent_database_exports_nothing(self):
        self.assertEqual(health.agent_snapshot({},{},Mock(side_effect=RuntimeError())),health.empty_agent_snapshot())
        self.assertEqual(health.empty_agent_snapshot(),{'recognizer':{},'recognizer_call':None,'group_chat':dict.fromkeys(health.GROUP_CHAT_SECTIONS),'group_chat_call':None,
                                                      'review_app':dict.fromkeys(health.REVIEW_APP_SECTIONS)})
    def test_decommissioned_components_are_not_checked(self):
        # R091: no conversations health, no native-API probes (oltp/olap) and no conversation timing.
        import inspect
        source=inspect.getsource(health)
        for gone in ("'conversations'","'oltp'","'olap'",'native_api_status','conversation_loop','mw-partner-conversation','mw-conversation-wake'):
            self.assertNotIn(gone,source)
    def test_only_recognizer_and_group_chat_queries_remain(self):
        # R091: the Instagram conversation is decommissioned; no conversation table or event is read.
        # R166: the group chat summary reads counts and times only (never a conversation id, text or key).
        self.assertEqual(set(health.AGENT_QUERIES),{'recognizer','recognizer_call','group_chat_heartbeat','group_chat_state','group_chat_runs','group_chat_error','group_chat_call',
                                                    'review_app_runs','review_app_instagram'})  # R204: counts and seconds only
        self.assertNotIn('conversation',' '.join(health.AGENT_QUERIES.values()))


class ExportTests(unittest.TestCase):
    RESOURCE={'type':'gce_instance','labels':{}}
    def test_missing_values_are_not_exported(self):
        series=health.timing_series('pwa_notify',{'pending':0,'oldest_pending_seconds':None,'failed_24h':2},self.RESOURCE,'t')
        self.assertEqual([(s['metric']['labels']['field'],s['points'][0]['value']['int64Value']) for s in series],[('pending','0'),('failed_24h','2')])
        self.assertTrue(all(s['metric']['type']==health.WORKER_METRIC and s['valueType']=='INT64' for s in series))
    def test_points_state_round_trip(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            path=pathlib.Path(d)/'last-points.json'
            self.assertEqual(health.load_points(path),{})
            health.save_points({'recognizer_call':'x'},path)
            self.assertEqual(health.load_points(path),{'recognizer_call':'x'})
            path.write_text('[]');self.assertEqual(health.load_points(path),{})


class CollectR089Tests(unittest.TestCase):
    """The whole addition with every external call faked."""
    def test_one_run(self):
        import json
        asked=[]
        def fetcher(url,headers=None,timeout=None):
            asked.append(url)
            if url.endswith('/health'):return (200,'{"ok":true}') if 'prod' in url else (503,'')
            if url.endswith('/healthz'):return (200,'{"status":"ok","enabled":true}')
            if 'backupRuns' in url:return (200,json.dumps({'items':[{'status':'SUCCESSFUL','type':'AUTOMATED','windowStartTime':iso(30000),'endTime':iso(25200)}]}))
            if 'sqladmin' in url:return (200,json.dumps({'settings':{'backupConfiguration':{'transactionLogRetentionDays':7}}}))
            if 'snapshots' in url:return (200,json.dumps({'items':[{'status':'READY','creationTimestamp':iso(72000)}]}))
            raise AssertionError('unexpected call '+url)
        units={'mw-receipt-recognition.service':{'ActiveState':'active','ActiveEnterTimestampMonotonic':'400000000'},
               'mw-audit-retention.service':dict(LoadState='loaded',Result='success',ExecMainStatus='0',ExecMainExitTimestampMonotonic='900000000')}
        extras={'ops_health':PwaOpsTests().snapshot(),'pg_stat':{'status':1,'queryid':'1','calls':5,'share':12.4}}
        out=health.collect_r089({'receipt_recognition_listen_host':'10.148.0.2','code_version':'abc'},'token',1000,NOW,{'polling':1},
            {'last_completion':int(NOW)-40},extras,'abc',{},lambda:{'metabase_platform':{'status':1}},fetcher=fetcher,
            props=lambda name:units[name],origins_loader=lambda:ORIGINS,reader=lambda c,s:AgentSnapshotTests().rows())
        self.assertEqual(asked.count(health.KEEP_AWAKE_URL),1)  # called, and in no result below
        self.assertEqual(out['metabase'],{'metabase_platform':{'status':1}})
        self.assertEqual(out['health'],{'pwa_api_reader_prod':1,'pwa_api_command_prod':1,'pwa_api_reader_dev':0,'pwa_api_command_dev':0,'pwa_api_chat_prod':1,'pwa_api_chat_dev':0,'recognizer':1,
                                        'group_chat_summary':3,  # R166: switch off in this config: Paused
                                        'review_app':3,'review_app_watch':3})  # R204: likewise
        self.assertEqual(timing_of(out)['review_app'],{'last_push_age_seconds':-1,'oldest_wait_seconds':-1})  # no agent rows, no readable file
        timing={c:(f,t) for c,f,t in out['timing']}
        self.assertEqual(timing['cloud_sql_backup'][0],{'status':1,'age_seconds':25200,'type':1,'log_retention_days':7})
        self.assertEqual(timing['debian_snapshot'][0],{'age_seconds':72000})
        self.assertEqual(timing['audit_retention'][0],{'result':1,'age_seconds':100})
        self.assertEqual(timing['webhook_local'][0],{'code_version_match':1})
        self.assertEqual(timing['receipt_cycle'][0],{'provider':2})  # codex default; no readable codex model here
        self.assertEqual(timing['pg_stat'][0],{'status':1,'top1_share_percent':12})
        self.assertEqual((timing['pwa_jobs'][0]['status'],timing['recognizer'][0]['restart_age_seconds']),(1,600))
        self.assertIsNotNone(timing['recognizer_call'][1])
        self.assertNotIn('conversation',timing);self.assertNotIn('conversation_turn',timing)
        self.assertEqual(set(out['points']),{'pg_stat','recognizer_call'})
        self.assertNotIn('local',out)
    def test_failing_sources_degrade_to_no_report(self):
        out=health.collect_r089({},'token',1000,NOW,{},{'last_completion':0},None,None,{},Mock(side_effect=RuntimeError()),
            fetcher=Mock(side_effect=TimeoutError()),props=Mock(side_effect=RuntimeError()),origins_loader=lambda:None,reader=Mock(side_effect=RuntimeError()))
        self.assertEqual(out['metabase'],{})
        self.assertEqual(out['health'],{'pwa_api_reader_prod':4,'pwa_api_command_prod':4,'pwa_api_reader_dev':4,'pwa_api_command_dev':4,'pwa_api_chat_prod':4,'pwa_api_chat_dev':4,'recognizer':4,
                                        'group_chat_summary':3,'review_app':3,'review_app_watch':3})
        timing={c:f for c,f,_ in out['timing']}
        self.assertEqual((timing['pwa_jobs'],timing['pwa_notify'],timing['cloud_sql_backup'],timing['debian_snapshot']),({'status':4},{},{},{'error':'TimeoutError'}))
        self.assertNotIn('conversation_turn',timing)

    def test_keep_awake_never_fails_a_run(self):
        fetcher=Mock(side_effect=TimeoutError())
        self.assertIsNone(health.keep_awake(fetcher))
        fetcher.assert_called_once_with(health.KEEP_AWAKE_URL)

def timing_of(out):return {c:f for c,f,_ in out['timing']}


class ReviewAppTests(unittest.TestCase):
    """R204: the Review app lanes and worker_timing{component=review_app}."""
    ON={'review_app_enabled':True,'review_app_answers_enabled':True,'review_app_watch_enabled':True,'state_directory':'/state'}
    HOUR=int(NOW//3600)

    def files(self,status=...,watch=...):
        return {'status':{'at':NOW-30,'open':3,'waiting':0,'oldest':None} if status is ... else status,
                'watch':{'at':NOW-200,'waiting':0,'oldest':None,'hours':{str(self.HOUR):[40,2],str(self.HOUR-24):[5,1],str(self.HOUR-25):[900,90]}} if watch is ... else watch}

    def sections(self,**change):
        return {'review_app_runs':[(4,1,6,31)],'review_app_instagram':[(2,)],**change}

    def at(self,config=None,sections=None,**files):
        return health.review_app_fields(self.ON if config is None else config,self.sections() if sections is None else sections,self.files(**files),NOW)

    def test_fields(self):
        status,fields=self.at()
        self.assertEqual(status,1)
        self.assertEqual(fields,{'last_push_age_seconds':30,'items_open':3,'waiting':0,'oldest_wait_seconds':-1,'accepted_24h':4,'refused_24h':1,
                                 'pickup_median_seconds':6,'pickup_max_seconds':31,'instagram_24h':2,'watch_checks_24h':45,'watch_wakes_24h':3})
        self.assertEqual(len(fields),11)
        # Nothing to report: counts 0, durations -1.
        _,quiet=self.at(sections={'review_app_runs':[(0,0,None,None)],'review_app_instagram':[(0,)]},watch=None,status={'at':NOW-30,'open':0,'waiting':0,'oldest':None})
        self.assertEqual(quiet,{'last_push_age_seconds':30,'items_open':0,'waiting':0,'oldest_wait_seconds':-1,'accepted_24h':0,'refused_24h':0,
                                'pickup_median_seconds':-1,'pickup_max_seconds':-1,'instagram_24h':0,'watch_checks_24h':0,'watch_wakes_24h':0})
        self.assertEqual(self.at(sections={'review_app_runs':[],'review_app_instagram':[]})[1]['instagram_24h'],0)

    def test_health_states_in_order(self):
        state=lambda **c:self.at(**c)[0]
        waiting=lambda seconds,age=30:{'at':NOW-age,'open':1,'waiting':1,'oldest':NOW-seconds}
        self.assertEqual(state(config={}),3);self.assertEqual(state(config=dict(self.ON,review_app_enabled='true')),3)
        self.assertEqual(state(config={},status=None),3,'Paused comes before Unknown')
        for missing in (None,False,{},{'at':'x','open':1},{'at':NOW,'open':-1},{'at':NOW,'open':True},{'open':1}):
            with self.subTest(status=missing):self.assertEqual(state(status=missing),4,'a missing or malformed file reads Unknown and does not page')
        self.assertEqual(state(status=waiting(5000,601)),0,'Down outranks the waiting answer')
        self.assertEqual(state(status={'at':NOW-600,'open':0,'waiting':0,'oldest':None}),2)
        self.assertEqual(state(status={'at':NOW-121,'open':0,'waiting':0,'oldest':None}),2)
        self.assertEqual(state(status={'at':NOW-120,'open':0,'waiting':0,'oldest':None}),1)
        self.assertEqual(state(status=waiting(61)),2);self.assertEqual(state(status=waiting(60)),1)
        self.assertEqual(state(status={'at':NOW+5,'open':0,'waiting':0,'oldest':None}),1,'a clock a little ahead is age 0')

    def test_paused_values(self):
        status,fields=self.at(config={'state_directory':'/state'},status={'at':NOW-30,'open':2,'waiting':1,'oldest':NOW-500})
        self.assertEqual((status,fields['last_push_age_seconds'],fields['oldest_wait_seconds'],fields['items_open']),(3,-1,-1,2))
        self.assertEqual(health.review_app_fields({},{},{},NOW),(3,{'last_push_age_seconds':-1,'oldest_wait_seconds':-1,'watch_checks_24h':0,'watch_wakes_24h':0}))

    def test_missing_file_exports_no_push_age_so_the_stale_rule_stays_quiet(self):
        for status in (None,False):
            code,fields=self.at(status=status)
            self.assertEqual(code,4);self.assertNotIn('last_push_age_seconds',fields);self.assertNotIn('items_open',fields)
            self.assertNotIn('waiting',fields);self.assertNotIn('oldest_wait_seconds',fields)  # the watcher's snapshot here is 200 s old
            self.assertEqual((fields['accepted_24h'],fields['watch_checks_24h']),(4,45))

    def test_the_newer_fresh_snapshot_gives_the_waiting_answers(self):
        fields=lambda **c:self.at(**c)[1]
        watch=lambda age,waiting,oldest:{'at':NOW-age,'waiting':waiting,'oldest':oldest,'hours':{}}
        cycle=lambda age,waiting,oldest:{'at':NOW-age,'open':1,'waiting':waiting,'oldest':oldest}
        pick=lambda f:(f.get('waiting'),f.get('oldest_wait_seconds'))
        # The watcher saw an answer after the cycle's last pass: its snapshot keeps the number alive during a long cycle.
        self.assertEqual(pick(fields(status=cycle(100,0,None),watch=watch(5,2,NOW-70.4))),(2,70))
        # The cycle finished after the watcher's check: the answer it applied is not shown as waiting.
        self.assertEqual(pick(fields(status=cycle(3,0,None),watch=watch(9,2,NOW-70))),(0,-1))
        # Older than 120 s is not a snapshot; with neither fresh the two fields are not exported.
        self.assertEqual(pick(fields(status=cycle(121,1,NOW-400),watch=watch(120,1,NOW-300))),(1,300))
        self.assertEqual(pick(fields(status=cycle(121,1,NOW-400),watch=watch(121,1,NOW-300))),(None,None))
        self.assertEqual(self.at(status=cycle(121,1,NOW-400),watch=watch(121,1,NOW-300))[0],2,'late projection; the waiting answer is unknown')
        # Malformed snapshots are ignored one by one; waiting without a time reads -1; a time ahead of the clock reads 0.
        for bad in ({'at':NOW,'waiting':'2','oldest':None},{'at':NOW,'waiting':-1,'oldest':None},{'at':NOW,'waiting':1,'oldest':'x'},{'waiting':1},[1],'x'):
            with self.subTest(watch=bad):self.assertEqual(pick(fields(status=cycle(50,0,None),watch=bad)),(0,-1))
        self.assertEqual(pick(fields(status=cycle(5,1,None))),(1,-1));self.assertEqual(pick(fields(status=cycle(5,1,NOW+3))),(1,0))

    def test_answers_switched_off_reads_paused_and_cannot_page_for_a_stranded_answer(self):
        stranded={'at':NOW-30,'open':1,'waiting':1,'oldest':NOW-400}
        self.assertEqual(self.at(status=stranded)[1]['oldest_wait_seconds'],400)
        for value in (False,None,'true'):
            status,fields=self.at(config=dict(self.ON,review_app_answers_enabled=value),status=stranded)
            self.assertEqual((status,fields['oldest_wait_seconds'],fields['waiting'],fields['last_push_age_seconds']),(1,-1,0,30),value)
        # The watcher's newer snapshot is Paused too; a stale projection is still reported.
        watch={'at':NOW-5,'waiting':2,'oldest':NOW-900,'hours':{}}
        off=dict(self.ON,review_app_answers_enabled=False)
        self.assertEqual(self.at(config=off,status=stranded,watch=watch)[1]['oldest_wait_seconds'],-1)
        status,fields=self.at(config=off,status=dict(stranded,at=NOW-700))
        self.assertEqual((status,fields['last_push_age_seconds'],fields['oldest_wait_seconds']),(0,700,-1))

    def test_a_fresh_watch_file_alone_exports_no_waiting_fields(self):
        watch={'at':NOW-5,'waiting':1,'oldest':NOW-200,'hours':{str(self.HOUR):[3,1]}}
        for status in (None,False,{'at':'x','open':1}):
            code,fields=self.at(status=status,watch=watch)
            self.assertEqual(code,4)
            for name in ('waiting','oldest_wait_seconds','last_push_age_seconds','items_open'):self.assertNotIn(name,fields,(status,name))
            self.assertEqual(fields['watch_checks_24h'],3)
            self.assertNotIn('oldest_wait_seconds',self.at(config=dict(self.ON,review_app_answers_enabled=False),status=status,watch=watch)[1])
        # With the status file readable the same watch snapshot counts.
        self.assertEqual(self.at(status={'at':NOW-100,'open':1,'waiting':0,'oldest':None},watch=watch)[1]['oldest_wait_seconds'],200)

    def test_watch_buckets_cover_the_last_24_hours(self):
        hours={str(self.HOUR+1):[7,7],str(self.HOUR):[1,1],str(self.HOUR-24):[2,0],str(self.HOUR-25):[4,4],'x':[9,9],str(self.HOUR-1):'ab',str(self.HOUR-2):[3]}
        _,fields=self.at(watch={'at':NOW,'waiting':0,'oldest':None,'hours':hours})
        self.assertEqual((fields['watch_checks_24h'],fields['watch_wakes_24h']),(3,1))
        for bad in (False,{'at':NOW},{'hours':[]}):
            _,fields=self.at(watch=bad);self.assertNotIn('watch_checks_24h',fields);self.assertNotIn('watch_wakes_24h',fields)

    def test_an_unreadable_query_leaves_only_its_fields_out(self):
        status,fields=self.at(sections={'review_app_runs':None,'review_app_instagram':[(2,)]})
        self.assertEqual(status,1);self.assertEqual(fields['instagram_24h'],2)
        for name in ('accepted_24h','refused_24h','pickup_median_seconds','pickup_max_seconds'):self.assertNotIn(name,fields)
        status,fields=self.at(sections={'review_app_runs':[(4,1,6,31)],'review_app_instagram':None})
        self.assertEqual((status,fields['accepted_24h']),(1,4));self.assertNotIn('instagram_24h',fields)
        self.assertEqual(self.at(sections={})[0],1)

    def test_files_missing_malformed_and_read(self):
        import json
        texts={'/state/review-app-status.json':json.dumps({'at':1,'open':0}),'/state/review-app-watch.json':'[1]'}
        def read(path):
            if str(path) not in texts:raise FileNotFoundError(path)
            if texts[str(path)] is None:raise PermissionError(path)
            return texts[str(path)]
        self.assertEqual(health.review_app_files(self.ON,read),{'status':{'at':1,'open':0},'watch':False})
        texts.update({'/state/review-app-status.json':'{half','/state/review-app-watch.json':None})
        self.assertEqual(health.review_app_files(self.ON,read),{'status':False,'watch':False})
        texts.clear();self.assertEqual(health.review_app_files(self.ON,read),{'status':None,'watch':None})
        self.assertEqual(health.review_app_files({},read),{'status':False,'watch':False})

    def test_watch_lane_is_paused_per_switch_else_the_timer(self):
        job=Mock(return_value=1)
        for key in ('review_app_enabled','review_app_answers_enabled','review_app_watch_enabled'):
            for value in (False,None,'true'):
                self.assertEqual(health.review_app_watch_health(dict(self.ON,**{key:value}),job),3)
        job.assert_not_called()
        for code in (0,1,2):
            job.return_value=code;self.assertEqual(health.review_app_watch_health(self.ON,job),code)
        job.assert_called_with('mw-review-app-watch',60,30)

    def test_collect_exports_both_lanes_and_the_timing(self):
        rows={'review_app_runs':[(4,1,6,31)],'review_app_instagram':[(2,)]}
        run=lambda **extra:health.collect_r089(self.ON,'token',1000,NOW,{},{'last_completion':0},None,None,{},lambda:{},fetcher=Mock(side_effect=TimeoutError()),
            props=Mock(side_effect=RuntimeError()),origins_loader=lambda:None,reader=lambda c,s:rows,**extra)
        out=run(job=lambda name,idle,duration:2,files=lambda config:self.files())
        self.assertEqual((out['health']['review_app'],out['health']['review_app_watch']),(1,2))
        self.assertEqual(timing_of(out)['review_app']['accepted_24h'],4);self.assertEqual(len(timing_of(out)['review_app']),11)
        # No job helper, a failing one or failing files: Unknown, never an exception.
        out=run(files=Mock(side_effect=RuntimeError()))
        self.assertEqual((out['health']['review_app'],out['health']['review_app_watch']),(4,4))
        self.assertEqual(run(job=Mock(side_effect=RuntimeError()),files=lambda config:self.files())['health']['review_app_watch'],4)

    def test_queries_and_the_alert_file(self):
        runs,instagram=health.AGENT_QUERIES['review_app_runs'],health.AGENT_QUERIES['review_app_instagram']
        self.assertIn("service_name='receipt-cycle'",runs);self.assertIn("summary#>'{effect,review_app}'",runs);self.assertIn("e#>'{pickups}'",runs)
        self.assertIn("NOT LIKE 'app:%'",instagram);self.assertNotIn('%%',instagram);self.assertNotIn('%s',runs+instagram)
        for name in ('review_app_runs','review_app_instagram'):self.assertNotIn(name,health.CURSOR_QUERIES)
        # The Instagram outcomes are the agent's two accepted sets.
        sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[3]/'integration-agent'/'src'))
        from mw_integration_agent import hold_reply,partner_review
        self.assertEqual(set(health.REVIEW_APP_OUTCOMES),set(partner_review.APP_ACCEPTED)|set(hold_reply.APP_ACCEPTED))
        for outcome in health.REVIEW_APP_OUTCOMES:self.assertIn(repr(outcome),instagram)
        alert=pathlib.Path(__file__).with_name('debian-alert.jq').read_text()
        self.assertNotIn('review_app',alert)


class GroupChatTests(unittest.TestCase):
    """R166: the group chat summary lane, its worker_timing fields and the slowest-call point."""
    ON={'group_chat_summary_enabled':True,'group_chat_summary_model':'claude-opus-5-5'}
    def sections(self,**changes):
        t=dt.datetime.fromtimestamp(NOW-3600,dt.timezone.utc)
        value={'group_chat_heartbeat':[(70,12)],'group_chat_state':[(3,700,1)],
               'group_chat_runs':[(5,7,1,2,1,640,1300,4,95,410,1,1)],'group_chat_error':[(t,{'MODEL_TIMEOUT':2,'GROUP_NOT_FOUND':1})]}
        value.update(changes);return value
    def test_a_busy_day_exports_every_field(self):
        status,fields=health.group_chat_fields(self.ON,self.sections(),NOW)
        self.assertEqual(status,1)
        self.assertEqual(fields,{'provider':3,'model:claude-opus-5-5':1,'last_run_age_seconds':70,'last_run_seconds':12,'waiting':3,'oldest_wait_seconds':700,
            'backoff_groups':1,'stored_24h':5,'unchanged_24h':7,'cleared_24h':1,'deferred_24h':2,'failed_24h':1,'wait_median_seconds':640,
            'wait_max_seconds':1300,'refresh_taps_24h':4,'refresh_median_seconds':95,'refresh_max_seconds':410,'refresh_late_24h':1,
            'refresh_failed_24h':1,'last_error_at':int(NOW-3600),'last_error:MODEL_TIMEOUT':1,'last_error:GROUP_NOT_FOUND':2})  # value = rank, 1 most frequent
    def test_a_quiet_day_is_explicit_counts_zero_and_durations_minus_one(self):
        quiet=self.sections(group_chat_state=[(0,None,0)],group_chat_runs=[(0,0,0,0,0,None,None,0,None,None,0,0)],group_chat_error=[])
        status,fields=health.group_chat_fields(self.ON,quiet,NOW)
        self.assertEqual(status,1)
        self.assertEqual({k:v for k,v in fields.items() if k not in ('provider','model:claude-opus-5-5','last_run_age_seconds','last_run_seconds')},
            {'waiting':0,'oldest_wait_seconds':-1,'backoff_groups':0,'stored_24h':0,'unchanged_24h':0,'cleared_24h':0,'deferred_24h':0,'failed_24h':0,
             'wait_median_seconds':-1,'wait_max_seconds':-1,'refresh_taps_24h':0,'refresh_median_seconds':-1,'refresh_max_seconds':-1,
             'refresh_late_24h':0,'refresh_failed_24h':0,'last_error_at':0})
        # Empty result sets (no heartbeat row yet, no runs row) are explicit too; never a missing field.
        status,fields=health.group_chat_fields(self.ON,dict.fromkeys(health.GROUP_CHAT_SECTIONS,[]),NOW)
        self.assertEqual((status,fields['last_run_age_seconds'],fields['last_run_seconds'],fields['waiting'],fields['stored_24h'],fields['refresh_max_seconds']),(0,-1,-1,0,0,-1))
    def test_thresholds(self):
        at=lambda **c:health.group_chat_fields(self.ON,self.sections(**c),NOW)[0]
        self.assertEqual(at(group_chat_heartbeat=[(600,5)]),1)
        self.assertEqual(at(group_chat_heartbeat=[(601,5)]),0,'no run for over 10 minutes')
        self.assertEqual(at(group_chat_heartbeat=[(None,None)]),0,'never finished')
        self.assertEqual(at(group_chat_state=[(1,1200,0)]),1)
        self.assertEqual(at(group_chat_state=[(1,1201,0)]),2,'backlog over 20 minutes')
        self.assertEqual(at(group_chat_heartbeat=[(700,5)],group_chat_state=[(1,5000,0)]),0,'a stopped service outranks the backlog')
        self.assertEqual(at(group_chat_heartbeat=None),4,'unreadable');self.assertEqual(at(group_chat_state=None),4)
        self.assertEqual((health.GROUP_CHAT_STALE_SECONDS,health.GROUP_CHAT_BACKLOG_SECONDS,health.GROUP_CHAT_REFRESH_LATE_SECONDS),(600,1200,360))
    def test_switch_off_is_paused_with_no_wait(self):
        status,fields=health.group_chat_fields({'group_chat_summary_enabled':False},self.sections(),NOW)
        self.assertEqual((status,fields['oldest_wait_seconds'],fields['waiting']),(3,-1,3))  # UX-CSMON-12: Paused reads None
        self.assertNotIn('model:claude-opus-5-5',fields)
        self.assertEqual(health.group_chat_fields({},dict.fromkeys(health.GROUP_CHAT_SECTIONS),NOW),(3,{'provider':3,'oldest_wait_seconds':-1}))
    def test_an_unreadable_source_leaves_its_fields_out(self):
        status,fields=health.group_chat_fields(self.ON,self.sections(group_chat_runs=None,group_chat_error=None),NOW)
        self.assertEqual(status,1)
        for name in ('stored_24h','wait_median_seconds','refresh_taps_24h','last_error_at'):self.assertNotIn(name,fields)
    def test_error_codes_are_validated_and_capped(self):
        t=dt.datetime.fromtimestamp(NOW-60,dt.timezone.utc)
        codes={'MODEL_TIMEOUT':1,'POST_REFUSED':5,'GROUP_NOT_FOUND':2,'RECEIPT_API_OUTCOME_UNCERTAIN':3,'lower':9,'BAD CODE':9,'X'*70:9,'NEG':0,'TEXT':'9'}
        _,fields=health.group_chat_fields(self.ON,self.sections(group_chat_error=[(t,codes)]),NOW)
        self.assertEqual({k:v for k,v in fields.items() if k.startswith('last_error:')},{'last_error:POST_REFUSED':1,'last_error:RECEIPT_API_OUTCOME_UNCERTAIN':2,'last_error:GROUP_NOT_FOUND':3})
        self.assertEqual(health.GROUP_CHAT_ERROR_CODES,3)
        _,fields=health.group_chat_fields(self.ON,self.sections(group_chat_error=[(t,'not an object')]),NOW)
        self.assertEqual(fields['last_error_at'],0)
    def test_the_slowest_call_point_never_repeats(self):
        t=lambda s:dt.datetime.fromtimestamp(NOW-s,dt.timezone.utc)
        rows={'group_chat_call':[(t(300),31.6,t(60))]}
        out=health.agent_snapshot(self.ON,{'group_chat_summary_call':t(900).isoformat()},lambda c,since:(self.assertEqual(since['group_chat_call'],t(900)),rows)[1])
        self.assertEqual(out['group_chat_call'],(t(300),{'seconds':32},t(60)))
        result=health.collect_r089(self.ON,'token',1000,NOW,{},{'last_completion':0},None,None,{},lambda:{},fetcher=Mock(side_effect=TimeoutError()),
            props=Mock(side_effect=RuntimeError()),origins_loader=lambda:None,reader=lambda c,s:rows)
        timing={c:(f,e) for c,f,e in result['timing']}
        self.assertEqual(timing['group_chat_summary_call'],({'seconds':32},t(300).isoformat()))
        self.assertEqual(result['points']['group_chat_summary_call'],t(60).isoformat(),'the cursor is the newest end seen')
        # Nothing ended after the cursor: no point (the query's aggregate row is all NULL).
        out=health.agent_snapshot(self.ON,{},lambda c,s:{'group_chat_call':[(None,None,None)]})
        self.assertIsNone(out['group_chat_call'])
        self.assertIn("ended_at>%s",health.AGENT_QUERIES['group_chat_call']);self.assertIn('group_chat_call',health.CURSOR_QUERIES)
    def test_a_failed_query_does_not_blank_the_recognizer(self):
        rows=dict(AgentSnapshotTests().rows(),group_chat_heartbeat=None,group_chat_state=None,group_chat_runs=None,group_chat_error=None,group_chat_call=None)
        out=health.agent_snapshot(self.ON,{},lambda c,s:rows)
        self.assertEqual(out['recognizer'],{'extractions_24h':11,'valid_24h':9,'timeouts_24h':1,'unreadable_24h':1})
        self.assertEqual(health.group_chat_fields(self.ON,out['group_chat'],NOW)[0],4)
        # And the reader isolates each query in its own savepoint: one raising query gives None for its name only.
        class Conn:
            def __init__(self):self.calls=[]
            def execute(self,sql,params=None):
                self.calls.append(sql)
                if 'group_chat_summary_state' in sql:raise RuntimeError('relation missing')
                return Mock(fetchall=Mock(return_value=[(1,2,3,4)] if 'receipt_recognition_api' in sql and 'count(*)' in sql else []))
            @contextmanager
            def transaction(self):yield
        conn=Conn()
        @contextmanager
        def transaction(config,readonly=False):
            self.assertTrue(readonly);yield conn
        with patch.dict(sys.modules,{'mw_integration_agent.state':Mock(transaction=transaction)}):
            out=health.agent_reader({},{})
        self.assertIsNone(out['group_chat_state'])
        self.assertEqual(out['recognizer'],[(1,2,3,4)])
        self.assertEqual(conn.calls[0],"SET LOCAL statement_timeout='8s'")
    def test_queries_read_counts_and_times_only(self):
        text=' '.join(health.AGENT_QUERIES[n] for n in ('group_chat_heartbeat','group_chat_state','group_chat_runs','group_chat_error','group_chat_call'))
        for gone in ('conversation_id','last_error ','headline','points','subjects_sha256','member_borrower_ids'):self.assertNotIn(gone,text)
        self.assertIn("service_name='group-chat-summary'",health.AGENT_QUERIES['group_chat_runs'])
        self.assertIn("service_name='group_chat_summary_model'",health.AGENT_QUERIES['group_chat_call'])
        self.assertIn('x>360',health.AGENT_QUERIES['group_chat_runs'])
    def test_the_lane_is_not_in_the_paging_alert(self):
        alert=pathlib.Path(__file__).with_name('debian-alert.jq').read_text()
        self.assertNotIn('group_chat',alert)

if __name__=='__main__': unittest.main()
