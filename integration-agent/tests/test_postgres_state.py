"""Integration tests require an explicitly named private disposable lab manifest."""
import contextlib
import contextvars
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
import uuid
from unittest.mock import Mock, patch

import psycopg
from mw_integration_agent import audit, state
from mw_integration_agent.config import ConfigurationError
from mw_integration_agent.journal import IngressJournal
from mw_integration_agent.receipt_journal import ReceiptJournal
from mw_integration_agent.partner_notice import NoticeJournal
from mw_integration_agent.partner_review import ReviewStore
from mw_integration_agent.statement_delivery import DeliveryJournal


class DialectTests(unittest.TestCase):
    def test_notice_stream_and_percent_literal(self):
        sql=state.dialect("SELECT * FROM partner_notices WHERE message_id=? AND event_key LIKE 'review:%'",
                          state.TABLES['partner-notices.db'],'receipt')
        self.assertIn("WHERE stream='receipt' AND",sql)
        self.assertIn("'review:%%'",sql)
        self.assertEqual(sql.count('%s'),1)

    def test_the_receipt_cycles_one_read_lookups_stay_in_their_stream(self):
        # R239: the stream filter is put before the condition, so an OR must stay inside its own parentheses.
        for query in ("SELECT DISTINCT event_key FROM partner_notices WHERE event_key LIKE 'review-result:%'",
                      "SELECT message_id,event_key FROM partner_notices WHERE (event_key LIKE 'review:%' OR event_key LIKE 'receipt-held:%')"):
            with self.subTest(query=query):
                sql=state.dialect(query,state.TABLES['partner-notices.db'],'receipt')
                self.assertRegex(sql,r"WHERE stream='receipt' AND (\([^()]* OR [^()]*\)|[^()]*)$")

    def test_no_model_or_ddl_sql(self):
        for query in ('DELETE FROM receipt_jobs','CREATE TABLE x(y int)','SELECT * FROM audit.events','SELECT * FROM secret'):
            with self.subTest(query=query),self.assertRaises(ConfigurationError):
                state.dialect(query,state.TABLES['receipt-processing.db'])

    def test_literals_not_rewritten(self):
        sql=state.dialect("UPDATE receipt_jobs SET detail='messages ?' WHERE id=?",state.TABLES['receipt-processing.db'])
        self.assertIn("'messages ?'",sql)
        self.assertIn('runtime.receipt_jobs',sql)


class FakeCursor:
    def __init__(self, rowcount):
        self.rowcount, self.description = rowcount, None

    def fetchall(self):
        return []


class AdapterUnitTests(unittest.TestCase):
    """No server: audit skipping, read-only journals, session limits and IAM parameters (AGT-STATE-01/02/04, ALL-ARCH-03)."""
    CONFIG = {'state_backend': 'postgres', 'agent_database_host': '127.0.0.1', 'agent_database_port': 5432,
              'agent_database_name': 'mw_agent', 'state_generation': '11111111-1111-4111-8111-111111111111'}

    def fake_transaction(self, rowcount, executed):
        from contextlib import contextmanager
        @contextmanager
        def transaction(config, role='worker', readonly=False):
            class Conn:
                def execute(self, sql, params=()):
                    executed.append((sql, params, readonly)); return FakeCursor(rowcount)
            yield Conn()
        return transaction

    def test_group_chat_summary_state_sqlite_fallback_matches_v12(self):
        # R146: the SQLite fallback has the columns of agent V12 (and, R152, V13's member_borrower_ids), in order, and
        # the poll journal maps the table.
        import re
        import sqlite3
        ddl = (Path(__file__).parents[1] / 'database/migrations/V12__group_chat_summary_state.sql').read_text(encoding='utf-8')
        body = ddl[ddl.index('CREATE TABLE runtime.group_chat_summary_state (') :]
        body = body[body.index('(') + 1 : body.index('\n);')]
        expected = [re.match(r'\s*(\w+)', line)[1] for line in body.splitlines() if line.strip()]
        v13 = (Path(__file__).parents[1] / 'database/migrations/V13__group_chat_summary_members.sql').read_text(encoding='utf-8')
        expected += re.findall(r'ADD COLUMN (\w+) text NOT NULL DEFAULT \'\[\]\'', v13)
        self.assertEqual(expected[-1], 'member_borrower_ids')
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.executescript(state.GROUP_CHAT_SUMMARY_STATE_SQLITE)
        db.executescript(state.GROUP_CHAT_SUMMARY_STATE_SQLITE)  # idempotent
        self.assertEqual([r[1] for r in db.execute('PRAGMA table_info(group_chat_summary_state)')], expected)
        self.assertEqual(expected[0], 'conversation_id')
        db.execute("INSERT INTO group_chat_summary_state(conversation_id) VALUES ('synthetic-group')")
        self.assertEqual(tuple(db.execute('SELECT attempts,next_attempt_at,changed_at,member_borrower_ids FROM group_chat_summary_state').fetchone()), (0, 0.0, None, '[]'))
        # R152: a SQLite journal created before V13 gains the column, its rows '[]'; a second call changes nothing.
        old = sqlite3.connect(':memory:')
        self.addCleanup(old.close)
        old.executescript(state.GROUP_CHAT_SUMMARY_STATE_SQLITE.replace(", member_borrower_ids TEXT NOT NULL DEFAULT '[]'", ''))
        old.execute("INSERT INTO group_chat_summary_state(conversation_id,last_error) VALUES ('synthetic-old','MODEL_TIMEOUT')")
        self.assertEqual(len(list(old.execute('PRAGMA table_info(group_chat_summary_state)'))), len(expected) - 1)
        state.ensure_group_chat_summary_state(old)
        state.ensure_group_chat_summary_state(old)
        self.assertEqual([r[1] for r in old.execute('PRAGMA table_info(group_chat_summary_state)')], expected)
        self.assertEqual(tuple(old.execute('SELECT conversation_id,last_error,member_borrower_ids FROM group_chat_summary_state').fetchone()), ('synthetic-old', 'MODEL_TIMEOUT', '[]'))
        state.ensure_group_chat_summary_state(db)
        self.assertEqual([r[1] for r in db.execute('PRAGMA table_info(group_chat_summary_state)')], expected)
        sql = state.dialect('UPDATE group_chat_summary_state SET changed_at=coalesce(changed_at,?),last_text_at=? WHERE conversation_id=?',
                            state.TABLES['receipt-processing.db'])
        self.assertEqual(sql, 'UPDATE runtime.group_chat_summary_state SET changed_at=coalesce(changed_at,%s),last_text_at=%s WHERE conversation_id=%s')
        with self.assertRaisesRegex(ConfigurationError, 'STATE_TABLE_NOT_ALLOWED'):
            state.dialect('SELECT * FROM group_chat_summary_state', state.TABLES['partner-notices.db'])

    def test_noop_statement_writes_no_audit_rows(self):
        journal = state.PostgresJournal(self.CONFIG, 'receipt-processing.db')
        for rowcount, calls in ((0, 0), (1, 1)):
            executed = []
            with self.subTest(rowcount=rowcount), patch.object(state, 'transaction', self.fake_transaction(rowcount, executed)), \
                 patch('mw_integration_agent.audit.state_change') as state_change:
                journal.execute("UPDATE receipt_jobs SET status='EXPIRED' WHERE id=?", ('absent',))
                self.assertEqual(state_change.call_count, calls)
                journal.execute('SELECT * FROM receipt_jobs WHERE id=?', ('absent',))
                self.assertEqual(state_change.call_count, calls)
            self.assertEqual(len(executed), 2)

    def test_readonly_journal_refuses_writes_before_any_connection(self):
        journal = state.connect('/var/lib/agent/instagram-ingress.db', self.CONFIG, readonly=True)
        self.assertTrue(journal.readonly)
        with patch.object(state, 'transaction', side_effect=AssertionError('connected for a refused write')):
            with self.assertRaisesRegex(ConfigurationError, 'STATE_READONLY_JOURNAL'):
                journal.execute("UPDATE messages SET text='' WHERE message_id=?", ('m',))
        executed = []
        with patch.object(state, 'transaction', self.fake_transaction(0, executed)):
            journal.execute('SELECT * FROM messages WHERE message_id=?', ('m',))
        self.assertEqual(executed[0][2], True)  # the SELECT ran inside a read-only transaction
        self.assertFalse(state.connect('/var/lib/agent/instagram-ingress.db', self.CONFIG).readonly)

    def test_connection_timeouts_match_documented_values(self):
        with patch.object(state, 'load_secret', return_value='synthetic'):
            options = state.parameters(self.CONFIG)['options']
        self.assertEqual(options, '-c statement_timeout=15000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=30000')
        self.assertEqual((state.STATEMENT_TIMEOUT_MS, state.LOCK_TIMEOUT_MS, state.IDLE_IN_TRANSACTION_TIMEOUT_MS), (15000, 3000, 30000))

    def test_iam_parameters_have_no_password_and_set_role(self):
        config = dict(self.CONFIG, agent_database_auth='iam', database_iam_user='mw-integration-agent@clever-oasis-508610-n7.iam')
        with patch.object(state, 'load_secret', side_effect=AssertionError('no password file in IAM mode')):
            value = state.parameters(config, 'relay')
        self.assertEqual((value['user'], value['port'], value['dbname'], 'password' in value),
                         ('mw-integration-agent@clever-oasis-508610-n7.iam', 5433, 'mw_agent', False))
        self.assertEqual(state.session_role(config, 'relay'), 'mw_agent_relay')
        self.assertIsNone(state.session_role(self.CONFIG, 'relay'))
        with patch.object(state, 'load_secret', return_value='synthetic'):
            self.assertEqual((state.parameters(self.CONFIG)['user'], state.parameters(self.CONFIG)['port']), ('mw_agent_worker', 5432))
        class Conn:
            closed = broken = False
            statements = []
            def execute(self, sql): self.statements.append(sql)
        pool = state.Pool(config, 'worker')
        with patch('psycopg.connect', return_value=Conn()) as connect:
            with pool.connection() as conn:
                self.assertEqual(conn.statements, ['SET ROLE mw_agent_worker'])
            self.assertEqual(connect.call_args.kwargs['user'], 'mw-integration-agent@clever-oasis-508610-n7.iam')
            with pool.connection() as conn:
                pass
            self.assertEqual((len(conn.statements), connect.call_count), (1, 1))  # the pooled connection keeps its role
        with self.assertRaisesRegex(ConfigurationError, 'UNAPPROVED_AGENT_DATABASE'):
            state.parameters(dict(config, agent_database_port=5433))

    def test_assume_role_accepts_only_agent_roles_and_failed_set_role_closes(self):
        class Conn:
            closed = False
            def __init__(self): self.statements = []
            def execute(self, sql): self.statements.append(sql)
            def close(self): self.closed = True
        conn = Conn()
        self.assertIs(state.assume_role(conn, None), conn)
        state.assume_role(conn, 'mw_integration_agent')
        self.assertEqual(conn.statements, ['SET ROLE mw_integration_agent'])
        # ALL-ARCH-03 part 2b: the business write roles reached from the IAM login.
        for role in ('mw_reviewer_dml', 'mw_reviewer_dml_dev', 'mw_receipt_projector'):
            state.assume_role(conn, role)
        self.assertEqual(conn.statements[1:], ['SET ROLE mw_reviewer_dml', 'SET ROLE mw_reviewer_dml_dev', 'SET ROLE mw_receipt_projector'])
        for role in ('postgres', 'mw_agent_owner', 'mw_agent_worker; RESET ROLE', 'mw_ledger_owner_prod', 'mw_app_prod'):
            with self.subTest(role=role), self.assertRaisesRegex(ConfigurationError, 'UNAPPROVED_SESSION_ROLE'):
                state.assume_role(conn, role)
        refused = Conn()
        refused.execute = lambda sql: (_ for _ in ()).throw(psycopg.errors.InsufficientPrivilege('no membership'))
        config = dict(self.CONFIG, agent_database_auth='iam', database_iam_user='mw-integration-agent@clever-oasis-508610-n7.iam')
        with patch('psycopg.connect', return_value=refused), self.assertRaises(psycopg.errors.InsufficientPrivilege):
            state.open_connection(config, 'relay', options='-c statement_timeout=5000')
        self.assertTrue(refused.closed)


@unittest.skipUnless(os.environ.get('MW_AGENT_LAB_MANIFEST'),'isolated PostgreSQL 18 lab required')
class PostgreSQLStateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lab=json.loads(Path(os.environ['MW_AGENT_LAB_MANIFEST']).read_text(encoding='utf-8-sig'))
        if cls.lab['host']!='127.0.0.1' or cls.lab['port']==5432 or 'agent-state-lab-' not in cls.lab['root']:
            raise RuntimeError('Refusing a non-laboratory target')
        cls.admin=dict(host=cls.lab['host'],port=cls.lab['port'],dbname='mw_agent',user='postgres')
        cls.generation=str(uuid.uuid4())
        cls.config={'state_backend':'postgres','state_generation':cls.generation,'state_cutover_at':'2026-01-01T00:00:00+00:00',
                    'agent_database_host':'127.0.0.1','agent_database_port':cls.lab['port'],'agent_database_name':'mw_agent',
                    'audit_environment':'test','code_version':'synthetic-tests'}
        with psycopg.connect(**cls.admin) as c:
            c.execute('''INSERT INTO runtime.service_control(service_name,backend,active_generation,processing_enabled)
                VALUES ('agent','postgres',%s,true) ON CONFLICT(service_name) DO UPDATE SET active_generation=EXCLUDED.active_generation,processing_enabled=true''',(cls.generation,))
        cls.patch=patch.object(state,'parameters',side_effect=lambda config,role='worker':
            dict(cls.admin,user='mw_agent_'+role,autocommit=True))
        cls.patch.start()

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()

    def setUp(self):
        self.key='test-'+uuid.uuid4().hex

    def test_atomic_ingress_duplicate_and_changed_message(self):
        ingress=IngressJournal('instagram-ingress.db',self.config)
        event={'message_id':self.key,'sender_id':'synthetic','timestamp':time.time(),'text':'ทดสอบ','attachments':[]}
        self.assertEqual(ingress.capture(self.key,[event]),(True,1))
        self.assertEqual(ingress.capture(self.key,[event]),(False,0))
        # A changed retry no longer fails the delivery: the pending work is quarantined,
        # the other message in the same POST commits, and the mismatch is counted.
        other=dict(event,message_id=self.key+'-other')
        self.assertEqual(ingress.capture(self.key+'-changed',[dict(event,text='different'),other]),(True,1))
        with psycopg.connect(**self.admin) as c:
            self.assertEqual(c.execute('SELECT state FROM runtime.ingress_work WHERE message_id=%s',(self.key,)).fetchone()[0],'REVIEW')
            self.assertEqual(c.execute('SELECT text FROM runtime.ingress_messages WHERE message_id=%s',(self.key,)).fetchone()[0],'ทดสอบ')
            self.assertEqual(c.execute('SELECT state FROM runtime.ingress_work WHERE message_id=%s',(other['message_id'],)).fetchone()[0],'PENDING')
            self.assertIsNotNone(c.execute('SELECT 1 FROM runtime.ingress_receipts WHERE payload_sha256=%s',(self.key+'-changed',)).fetchone())
            payload=c.execute("SELECT e.payload FROM audit.events e JOIN audit.operations o ON o.operation_id=e.operation_id WHERE o.idempotency_key=%s AND e.event_kind='ingress_accepted'",(self.key+'-changed',)).fetchone()[0]
            self.assertEqual((payload['inserted'],payload['content_mismatch']),(1,1))
        # A mismatch against already-consumed work leaves that state alone.
        with psycopg.connect(**self.admin) as c:
            c.execute("UPDATE runtime.ingress_work SET state='DONE' WHERE message_id=%s",(self.key,))
        ingress.capture(self.key+'-changed-again',[dict(event,text='different again')])
        with psycopg.connect(**self.admin) as c:
            self.assertEqual(c.execute('SELECT state FROM runtime.ingress_work WHERE message_id=%s',(self.key,)).fetchone()[0],'DONE')

    def test_late_and_future_messages_are_quarantined_with_counts(self):
        ingress=IngressJournal('instagram-ingress.db',self.config)
        now=time.time()
        messages=[{'message_id':self.key,'sender_id':'synthetic','timestamp':now,'text':'','attachments':[],'quarantine':''},
                  {'message_id':self.key+'-late','sender_id':'synthetic','timestamp':now-90000,'text':'late','attachments':[],'quarantine':'LATE'},
                  {'message_id':self.key+'-future','sender_id':'synthetic','timestamp':now+60,'text':'future','attachments':[],'quarantine':'FUTURE'}]
        self.assertEqual(ingress.capture(self.key,messages,stats={'deleted':1,'late':1,'future':1}),(True,3))
        with psycopg.connect(**self.admin) as c:
            states=dict(c.execute('SELECT message_id,state FROM runtime.ingress_work WHERE message_id=ANY(%s)',([m['message_id'] for m in messages],)).fetchall())
            self.assertEqual(states,{self.key:'PENDING',self.key+'-late':'REVIEW',self.key+'-future':'REVIEW'})
            payload=c.execute("SELECT e.payload FROM audit.events e JOIN audit.operations o ON o.operation_id=e.operation_id WHERE o.idempotency_key=%s AND e.event_kind='ingress_accepted'",(self.key,)).fetchone()[0]
            self.assertEqual({k:payload[k] for k in ('inserted','quarantined','content_mismatch','deleted','late','future')},
                             {'inserted':3,'quarantined':2,'content_mismatch':0,'deleted':1,'late':1,'future':1})

    def test_health_counts_open_review_ingress_rows_since_cutover(self):
        from mw_integration_agent.receipt_health import inspect
        config=dict(self.config,state_directory='/nonexistent/state',receipt_summary_enabled=True)
        before=inspect(config)['ingress_review_open']
        ingress=IngressJournal('instagram-ingress.db',self.config)
        now=time.time()
        ingress.capture(self.key,[{'message_id':self.key,'sender_id':'synthetic','timestamp':now,'text':'','attachments':[]},
                                  {'message_id':self.key+'-late','sender_id':'synthetic','timestamp':now-90000,'text':'','attachments':[],'quarantine':'LATE'},
                                  {'message_id':self.key+'-pre','sender_id':'synthetic','timestamp':1,'text':'','attachments':[]}])
        health=inspect(config)
        # The late message counts; the pre-cutover quarantine and the pending message do not.
        self.assertEqual(health['ingress_review_open'],before+1)
        self.assertIn(health['status'],(1,2))

    def test_pending_queue_and_delayed_quarantine(self):
        ingress=IngressJournal('instagram-ingress.db',self.config)
        ingress.capture(self.key,[{'message_id':self.key,'sender_id':'synthetic','timestamp':time.time(),'text':'','attachments':[{'url':'https://example.invalid/synthetic'}]}])
        ingress.capture(self.key+'-old',[{'message_id':self.key+'-old','sender_id':'synthetic','timestamp':1,'text':'old'}])
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        receipt.ingest(ingress.db,1)
        with psycopg.connect(**self.admin) as c:
            self.assertEqual(c.execute('SELECT count(*) FROM runtime.receipt_jobs WHERE message_id=%s',(self.key,)).fetchone()[0],1)
            self.assertEqual(c.execute('SELECT state FROM runtime.ingress_work WHERE message_id=%s',(self.key+'-old',)).fetchone()[0],'REVIEW')

    def test_conversation_notice_stream_is_retired(self):
        # R091 (agent V11): only the receipt stream remains; the journal and the table refuse the conversation stream.
        with self.assertRaisesRegex(ConfigurationError,'UNKNOWN_STATE_JOURNAL'):
            NoticeJournal('conversation-notices.db',self.config)
        with psycopg.connect(**self.admin) as c:
            with self.assertRaises(psycopg.errors.CheckViolation):
                c.execute("INSERT INTO runtime.partner_notices(id,stream,event_key,partner_id,partner,subject,body) VALUES (%s,'conversation','e','p','{}','s','b')",(self.key,))

    def test_notice_deferral_preserves_payload_and_outcome(self):
        first=NoticeJournal('partner-notices.db',self.config)
        self.addCleanup(first.close)
        partner={'id':self.key}
        key=first.reserve(self.key,partner,'synthetic','immutable body')
        with first.db:
            # R058: only PENDING/WINDOW_EXPIRED Instagram outcomes stay in the email retry queue.
            first.db.execute("UPDATE partner_notices SET ig_status='WINDOW_EXPIRED',email_status='REJECTED',attempts=1,detail='synthetic failure' WHERE id=?",(key,))
        before=dict(first.db.execute('SELECT * FROM partner_notices WHERE id=?',(key,)).fetchone())
        first.defer(key)
        after=dict(first.db.execute('SELECT * FROM partner_notices WHERE id=?',(key,)).fetchone())
        self.assertGreater(after.pop('retry_after'),time.time())
        before.pop('retry_after');self.assertEqual(after,before)
        self.assertNotIn(key,{r['id'] for r in first.due()})

    def test_v7_accepted_at_written_by_adapter_on_acceptance_only(self):
        config=dict(self.config,receipt_summary_enabled=True,instagram_account_id='100')
        notices=NoticeJournal('partner-notices.db',config)
        self.addCleanup(notices.close)
        partner={'id':self.key,'username':'synthetic_partner','language':'English','enabled':True,'email':'test@example.invalid'}
        class API:
            def request(self,path,body):return {'message_id':'synthetic-accepted'}
        accepted=notices.reserve(self.key,partner,'synthetic','accepted')
        notices.dispatch({'id':accepted},config,[partner],api=API(),resolver=lambda *_:'200')
        held=notices.reserve(self.key+'-held',partner,'synthetic','held')
        notices.dispatch({'id':held},config,[dict(partner,email='other@example.invalid')])
        with psycopg.connect(**self.admin) as c:
            self.assertEqual(c.execute("SELECT data_type FROM information_schema.columns WHERE table_schema='runtime' AND table_name='partner_notices' AND column_name='accepted_at'").fetchone()[0],'timestamp with time zone')
            self.assertIsNotNone(c.execute("SELECT 1 FROM deployment.schema_history WHERE name='V7__notice_accepted_at.sql'").fetchone())
            rows={r[0]:(r[1],r[2]) for r in c.execute("SELECT id,ig_status,coalesce(accepted_at>clock_timestamp()-interval '5 minutes',false) FROM runtime.partner_notices WHERE stream='receipt' AND id=ANY(%s)",([accepted,held],))}
        self.assertEqual(rows,{accepted:('ACCEPTED',True),held:('REVIEW',False)})

    def test_reviews_delivery_and_lazy_tables(self):
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        reviews=ReviewStore(receipt.db)
        reviews.reserve(self.key,{'synthetic':True})
        delivery=DeliveryJournal('cash-statement-delivery.db',self.config)
        self.assertEqual(delivery.reserve_email(self.key,'synthetic',{'text':'ไทย'}),(True,'EMAIL_UNKNOWN'))
        self.assertEqual(delivery.reserve_email(self.key,'synthetic',{'text':'ไทย'}),(False,'EMAIL_UNKNOWN'))
        with receipt.db:
            receipt.db.execute('INSERT OR REPLACE INTO conversation_poll_state VALUES (?,?)',(self.key,1.0))
            receipt.db.execute('INSERT OR REPLACE INTO conversation_poll_state VALUES (?,?)',(self.key,2.0))
        self.assertEqual(receipt.db.execute('SELECT checked_through FROM conversation_poll_state WHERE conversation_id=?',(self.key,)).fetchone()[0],2.0)

    def test_v12_group_chat_summary_state_through_the_poll_journal(self):
        # R146 (agent V12): the summary marker is a table of the poll's journal, so it commits with the poll's message rows.
        self.assertIn('group_chat_summary_state',state.TABLES['receipt-processing.db'])
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        digest='a'*64
        with receipt.db:
            receipt.db.execute('INSERT OR IGNORE INTO conversation_poll_messages VALUES (?,?,?,?,?)',(self.key,self.key,10.0,11.0,'IGNORED'))
            receipt.db.execute('INSERT OR IGNORE INTO group_chat_summary_state(conversation_id) VALUES (?)',(self.key,))
            receipt.db.execute('INSERT OR IGNORE INTO group_chat_summary_state(conversation_id) VALUES (?)',(self.key,))
            receipt.db.execute('UPDATE group_chat_summary_state SET changed_at=coalesce(changed_at,?),last_text_at=?,subjects_sha256=? WHERE conversation_id=?',
                               (100.0,100.0,digest,self.key))
            receipt.db.execute('UPDATE group_chat_summary_state SET changed_at=coalesce(changed_at,?),last_text_at=? WHERE conversation_id=?',(160.0,160.0,self.key))
        row=dict(receipt.db.execute('SELECT * FROM group_chat_summary_state WHERE conversation_id=?',(self.key,)).fetchone())
        self.assertEqual(row,{'conversation_id':self.key,'changed_at':100.0,'last_text_at':160.0,'subjects_sha256':digest,'summarised_source_sha256':None,
                              'summarised_at':None,'attempts':0,'next_attempt_at':0.0,'last_error':None,'member_borrower_ids':'[]'})
        due=receipt.db.execute('SELECT conversation_id FROM group_chat_summary_state WHERE changed_at IS NOT NULL AND next_attempt_at<=? AND (last_text_at<=? OR changed_at<=?) AND conversation_id=?',
                               (1000.0,1000.0-600,1000.0-3600,self.key)).fetchall()
        self.assertEqual([r[0] for r in due],[self.key])
        # A failed run backs off with an error code; a finished run clears the marker and stores the digests.
        receipt.db.execute('UPDATE group_chat_summary_state SET attempts=attempts+1,next_attempt_at=?,last_error=? WHERE conversation_id=?',(1600.0,'MODEL_TIMEOUT',self.key))
        receipt.db.execute('UPDATE group_chat_summary_state SET changed_at=NULL,summarised_source_sha256=?,summarised_at=?,attempts=0,next_attempt_at=0,last_error=NULL WHERE conversation_id=? AND last_text_at<=?',
                           ('b'*64,1700.0,self.key,160.0))
        row=dict(receipt.db.execute('SELECT changed_at,summarised_source_sha256,summarised_at,attempts,next_attempt_at,last_error FROM group_chat_summary_state WHERE conversation_id=?',(self.key,)).fetchone())
        self.assertEqual(row,{'changed_at':None,'summarised_source_sha256':'b'*64,'summarised_at':1700.0,'attempts':0,'next_attempt_at':0.0,'last_error':None})
        # The marker rolls back with the poll's rows.
        other=self.key+'-rolled-back'
        with self.assertRaises(RuntimeError):
            with receipt.db:
                receipt.db.execute('INSERT OR IGNORE INTO conversation_poll_messages VALUES (?,?,?,?,?)',(other,other,10.0,11.0,'IGNORED'))
                receipt.db.execute('INSERT OR IGNORE INTO group_chat_summary_state(conversation_id) VALUES (?)',(other,))
                raise RuntimeError('simulated crash before commit')
        self.assertIsNone(receipt.db.execute('SELECT 1 FROM group_chat_summary_state WHERE conversation_id=?',(other,)).fetchone())
        self.assertIsNone(receipt.db.execute('SELECT 1 FROM conversation_poll_messages WHERE message_id=?',(other,)).fetchone())
        # Not a text store: error codes and digests only; the adapter and the worker's grants refuse a delete.
        for column,value in (('last_error','free text is refused'),('subjects_sha256','not-a-digest'),('summarised_source_sha256','A'*64),('attempts',-1),
                             ('member_borrower_ids','{}'),('member_borrower_ids','"B-A"')):
            with self.subTest(column=column),self.assertRaisesRegex(Exception,'STATE_CONSTRAINT_23514'):
                receipt.db.execute('UPDATE group_chat_summary_state SET '+column+'=? WHERE conversation_id=?',(value,self.key))
        with self.assertRaisesRegex(ConfigurationError,'STATE_SQL_NOT_ALLOWED'):
            receipt.db.execute('DELETE FROM group_chat_summary_state WHERE conversation_id=?',(self.key,))
        worker=dict(self.admin,user='mw_agent_worker');auditor=dict(self.admin,user='mw_agent_auditor')
        with psycopg.connect(**worker,autocommit=True) as c:
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                c.execute('DELETE FROM runtime.group_chat_summary_state WHERE conversation_id=%s',(self.key,))
        with psycopg.connect(**auditor,autocommit=True) as c:
            self.assertEqual(c.execute('SELECT last_text_at FROM runtime.group_chat_summary_state WHERE conversation_id=%s',(self.key,)).fetchone()[0],160.0)
            c.execute('SET default_transaction_read_only=off')  # the auditor's sessions are read-only; the grant must refuse too
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                c.execute('UPDATE runtime.group_chat_summary_state SET attempts=1 WHERE conversation_id=%s',(self.key,))
        with psycopg.connect(**dict(self.admin,user='mw_agent_relay'),autocommit=True) as c:
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                c.execute('SELECT 1 FROM runtime.group_chat_summary_state')
        with psycopg.connect(**self.admin) as c:
            self.assertIsNotNone(c.execute("SELECT 1 FROM deployment.schema_history WHERE name='V12__group_chat_summary_state.sql'").fetchone())
            self.assertIsNotNone(c.execute("SELECT 1 FROM deployment.schema_history WHERE name='V13__group_chat_summary_members.sql'").fetchone())

    def test_group_chat_summary_marker_and_cycle_statements_run_on_postgres(self):
        # R146: the poll's marker and the summariser's select, finish and backoff statements through the adapter (invented ids).
        from mw_integration_agent import group_chat_summary as summary
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        cid,now=self.key,1_800_000_000.0
        context={'known':{},'cutoff':0,'partners':set()}
        resolution={'digest':'c'*64}
        with receipt.db:
            summary.mark_text(receipt.db,context,{'id':cid},resolution,now-700,now-650)
            summary.mark_text(receipt.db,context,{'id':cid},resolution,now-800,now-600)   # an older text never moves last_text_at back
        self.assertEqual(context['known'],{cid:'c'*64})
        row=receipt.db.execute('SELECT changed_at,last_text_at,subjects_sha256 FROM group_chat_summary_state WHERE conversation_id=?',(cid,)).fetchone()
        self.assertEqual(tuple(row.values()),(now-650,now-700,'c'*64))
        self.assertIn(cid,summary.poll_context(dict(self.config,group_chat_summary_enabled=True,group_chat_summary_cutoff='2026-01-01T00:00:00+00:00'),{'partners':[]},receipt.db)['known'])
        self.assertIn((cid,0),[row[:2] for row in summary.due(receipt.db,now)])
        with receipt.db:
            summary.fail(receipt.db,cid,'MODEL_HTTP_529',now)
        self.assertNotIn(cid,[row[0] for row in summary.due(receipt.db,now+599)])
        self.assertIn((cid,1),[row[:2] for row in summary.due(receipt.db,now+600)])
        # R246: a new message brings a long wait forward to one backoff after it and starts the doubling over.
        wait=lambda:tuple(receipt.db.execute('SELECT attempts,next_attempt_at FROM group_chat_summary_state WHERE conversation_id=?',(cid,)).fetchone().values())  # noqa: E731
        for expected in ((2,now+1200),(3,now+2400)):
            with receipt.db:summary.fail(receipt.db,cid,'MODEL_HTTP_529',now)
            self.assertEqual(wait(),expected)
        with receipt.db:summary.mark_text(receipt.db,context,{'id':cid},resolution,now-690,now+60)
        self.assertEqual(wait(),(0,now+660))
        with receipt.db:
            summary.finish(receipt.db,cid,'d'*64,'e'*64,now)
        row=receipt.db.execute('SELECT changed_at,summarised_source_sha256,summarised_at,subjects_sha256,attempts,next_attempt_at,last_error FROM group_chat_summary_state WHERE conversation_id=?',(cid,)).fetchone()
        self.assertEqual(tuple(row.values()),(None,'d'*64,now,'e'*64,0,0.0,None))
        # R152 (agent V13): the remembered borrower ids are written by finish and read by the poll context and the cycle.
        members=lambda:receipt.db.execute('SELECT member_borrower_ids FROM group_chat_summary_state WHERE conversation_id=?',(cid,)).fetchone()[0]  # noqa: E731
        self.assertEqual(members(),'[]')
        with receipt.db:
            summary.finish(receipt.db,cid,'d'*64,'e'*64,now,['B-X','B-A','B-A'])
        self.assertEqual(members(),'["B-A","B-X"]')
        with receipt.db:
            summary.finish(receipt.db,cid,'d'*64,'e'*64,now)        # None keeps the stored value
        self.assertEqual(members(),'["B-A","B-X"]')
        polled=summary.poll_context(dict(self.config,group_chat_summary_enabled=True,group_chat_summary_cutoff='2026-01-01T00:00:00+00:00'),{'partners':[]},receipt.db)
        self.assertEqual(polled['members'][cid],['B-A','B-X'])
        # Text newer than the run's read keeps the marker (a new wait starts at the read time).
        with receipt.db:
            summary.mark_text(receipt.db,context,{'id':cid},resolution,now+30,now+31)
            summary.finish(receipt.db,cid,'d'*64,'e'*64,now)
        self.assertEqual(receipt.db.execute('SELECT changed_at FROM group_chat_summary_state WHERE conversation_id=?',(cid,)).fetchone()[0],now)
        # R246: so does a message sent before the run that its read did not hold; a second run without it clears the marker.
        for run_at,changed in ((now+40,now+40),(now+300,None)):
            with receipt.db:summary.finish(receipt.db,cid,'d'*64,'e'*64,run_at,covered=now-500)
            self.assertEqual(receipt.db.execute('SELECT changed_at FROM group_chat_summary_state WHERE conversation_id=?',(cid,)).fetchone()[0],changed)
        with psycopg.connect(**self.admin) as c:
            statements=[r[0] for r in c.execute("""SELECT plan->>'statement' FROM audit.operations WHERE service_name='journal'
                AND plan->>'statement' LIKE '%group_chat_summary_state%' ORDER BY created_at DESC LIMIT 20""")]
        self.assertTrue(statements)  # journal audit rows carry the statement and a parameter digest, never values

    def test_group_alerts_from_the_poll_to_the_reader_on_postgres(self):
        # Agent V18: a group without a summary, marked by the poll, checked by the cycle, stored once, read by a dashboard login.
        from datetime import datetime,UTC
        from mw_integration_agent import group_alerts as alerts,group_chat_summary as summary
        from mw_integration_agent.conversation_poll import scan
        self.assertIn('group_chat_alerts',state.TABLES['receipt-processing.db'])
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        cid,now=self.key,float(int(time.time()))
        iso=lambda ago:datetime.fromtimestamp(now-ago,UTC).isoformat()  # noqa: E731
        config=dict(self.config,instagram_account_id='999',conversation_poll_cutoff=iso(3600),group_chat_summary_enabled=True,group_chat_summary_cutoff=iso(3600),
                    group_chat_summary_model='claude-opus-5-5',group_chat_alerts_enabled=True,group_chat_alerts_cutoff=iso(3600))
        master={'borrowers':[{'id':'B-D','username':'dao_invented','name_en':'Dao Invented','enabled':False,'referrer':None}],
                'partners':[{'id':'P-1','username':'partner_invented'}],'accounts':[]}
        chat={'id':cid,'participants':{'data':[{'id':'999','username':'business_invented'},{'id':'10','username':'partner_invented'},{'id':'40','username':'dao_invented'}]},
              'messages':{'data':[{'id':cid+'-m','created_time':iso(20),'from':{'id':'40'},'message':'an invented promise'}]}}
        api=Mock(request=Mock(return_value={'data':[chat]}))
        for _ in range(2):  # the second poll finds nothing newer
            self.assertEqual(scan(config,api,master,receipt,now)['failed_conversations'],0)
        self.assertTrue(alerts.wanted(config,receipt.db,now))
        answer={'needed':True,'category':'promise','text':'borrower_1 promises 1,200 on 14 Nov.','need':'awareness','need_text':''}
        model=Mock(side_effect=lambda *a,**k:{'alert':answer});post=Mock()
        real=summary.due
        def cycle(at):
            # This group only: the lab holds other tests' markers.
            with patch.object(summary,'MAX_GROUPS',10_000),patch.object(summary,'due',lambda *a:[row for row in real(*a) if row[0]==cid]):
                return summary.cycle(config,api,lambda:master,receipt.db,at,model,post,clock=lambda:0.0)
        with patch.object(summary,'finish',side_effect=KeyboardInterrupt),self.assertRaises(KeyboardInterrupt):cycle(now)  # a crash after the store
        self.assertFalse(alerts.wanted(config,receipt.db,now+1) and cycle(now+1)['due'])  # the rate limit holds after the crash
        self.assertEqual(cycle(now+60)['alerts'],{'checked':0,'stored':0,'repeated':0,'alerts_only':1,'purged':0,'seconds':[]})
        self.assertEqual((model.call_count,post.call_count),(1,0))
        key=summary.conversation_key(cid)
        with psycopg.connect(**self.admin,autocommit=True) as c:
            c.execute('SET ROLE mw_agent_dashboard')
            sent=alerts.composed({'text':'x','need':'awareness'},['x'],now-20,now,{'usernames':{},'labels':{}},{}).split(' — ')[1].split(' Bangkok')[0]
            rows=c.execute('SELECT last_message_at,borrowers,category,alert,need FROM runtime.group_chat_alerts WHERE conversation_key=%s',(key,)).fetchall()
            self.assertEqual(rows,[(now-20,'["Dao Invented"]','promise',f'**Dao Invented** — {sent} Bangkok: Dao Invented promises 1,200 on 14 Nov. Awareness only.','awareness')])
            c.execute('RESET ROLE')
            self.assertEqual(c.execute('SELECT count(*) FROM runtime.conversation_poll_messages WHERE conversation_id=%s',(cid,)).fetchone()[0],0)
            # The audit trail carries statements and digests, never the alert.
            for table in ('audit.operations','audit.events'):
                self.assertEqual(c.execute('SELECT count(*) FROM '+table+" t WHERE t::text LIKE '%%promises 1,200%%'").fetchone()[0],0)
        # The same newest message again is refused by the key; the switch off leaves the table alone.
        run=alerts.Run(config,receipt.db,lambda:now+2)
        run.begin(cid)
        run.store(answer,[{'sender':'40','ts':now-20,'token':'borrower_1'}],summary.resolve(config,master,chat['participants']['data']),{})
        self.assertEqual((run.counts['stored'],run.counts['repeated']),(0,1))

    def test_group_chat_summary_first_page_guess_runs_on_postgres(self):
        # R170: first_page_likely's one read of the poll's records through the adapter (invented ids; a time far from
        # every other test's rows, one hour apart per run of this suite).
        from mw_integration_agent import group_chat_summary as summary
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        now=4_000_000_000.0+(uuid.UUID(self.generation).int%100_000)*7200
        ids=[f'{self.key}-{i}' for i in range(5)]
        with receipt.db:
            for index,cid in enumerate(ids[:4]):
                receipt.db.execute('INSERT OR IGNORE INTO conversation_poll_messages VALUES (?,?,?,?,?)',(cid+'-m',cid,now-100*(index+1),now,'IGNORED'))
        self.assertTrue(summary.first_page_likely(receipt.db,[ids[3]],now))          # the fourth most recent
        self.assertFalse(summary.first_page_likely(receipt.db,[ids[0],ids[4]],now))  # a wanted id without rows
        with receipt.db:
            receipt.db.execute('INSERT OR IGNORE INTO conversation_poll_messages VALUES (?,?,?,?,?)',(ids[4]+'-m',ids[4],now-10,now,'IGNORED'))
        self.assertFalse(summary.first_page_likely(receipt.db,[ids[3]],now))         # now ranked fifth
        self.assertTrue(summary.first_page_likely(receipt.db,[ids[4],ids[1]],now))
        self.assertFalse(summary.first_page_likely(receipt.db,[ids[0]],now+3600))     # its message is over an hour old

    def test_group_chat_summary_mark_all_statements_run_on_postgres(self):
        # R147: the backfill's insert-or-ignore and conditional update through the adapter (invented ids, no API text).
        from unittest.mock import Mock
        from mw_integration_agent import group_chat_summary as summary
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        config=dict(self.config,instagram_account_id='999')
        master={'borrowers':[{'id':'B-'+self.key,'username':'anan_'+self.key,'enabled':True,'referrer':None}],'partners':[{'username':'partner_invented'}]}
        members=[{'id':'999','username':'business_invented'},{'id':'10','username':'partner_invented'},{'id':'20','username':'anan_'+self.key}]
        waiting,fresh=self.key+'-waiting',self.key+'-fresh'
        api=Mock(request=Mock(return_value={'data':[{'id':waiting,'participants':{'data':members}},{'id':fresh,'participants':{'data':members}},
                                                    {'id':self.key+'-small','participants':{'data':members[:2]}}]}))
        now=1_800_000_000.0
        with receipt.db:
            receipt.db.execute('INSERT OR IGNORE INTO group_chat_summary_state(conversation_id,subjects_sha256) VALUES (?,?)',(waiting,'c'*64))
            receipt.db.execute('UPDATE group_chat_summary_state SET changed_at=?,last_text_at=?,attempts=2,next_attempt_at=?,last_error=? WHERE conversation_id=?',
                               (now-50,now-40,now+1200,'MODEL_TIMEOUT',waiting))
        result=summary.mark_all(config,api,master,receipt.db,now)
        self.assertEqual(result,{'conversations':3,'small':1,'ambiguous':0,'incomplete':0,'groups':2,'marked':1,'already_due':1})
        read=lambda cid:tuple(receipt.db.execute('SELECT changed_at,last_text_at,subjects_sha256,attempts,next_attempt_at,last_error FROM group_chat_summary_state WHERE conversation_id=?',(cid,)).fetchone().values())  # noqa: E731
        self.assertEqual(read(waiting),(now-50,now-40,'c'*64,2,now+1200,'MODEL_TIMEOUT'))
        self.assertEqual(read(fresh),(now,None,summary.resolve(config,master,members)['digest'],0,0.0,None))
        self.assertIsNone(receipt.db.execute('SELECT 1 FROM group_chat_summary_state WHERE conversation_id=?',(self.key+'-small',)).fetchone())
        self.assertIn((fresh,0),[row[:2] for row in summary.due(receipt.db,now)])
        self.assertEqual(summary.mark_all(config,api,master,receipt.db,now+60),{'conversations':3,'small':1,'ambiguous':0,'incomplete':0,'groups':2,'marked':0,'already_due':2})
        self.assertEqual(read(fresh)[0],now)
        with psycopg.connect(**self.admin) as c:
            # The run is audited by name with a counts-free plan; a no-op statement writes no journal audit row.
            self.assertIsNotNone(c.execute("SELECT 1 FROM audit.operations WHERE service_name='group_chat_summary_mark_all' AND plan=%s::jsonb",('{"fields":"id,participants"}',)).fetchone())

    def test_rollback_includes_audit(self):
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        with self.assertRaises(RuntimeError):
            with receipt.db:
                receipt.db.execute('INSERT OR REPLACE INTO conversation_poll_state VALUES (?,?)',(self.key,1.0))
                raise RuntimeError('simulated crash before commit')
        self.assertIsNone(receipt.db.execute('SELECT checked_through FROM conversation_poll_state WHERE conversation_id=?',(self.key,)).fetchone())

    def test_r173_the_same_plan_after_a_superseded_review_reserves_a_new_review(self):
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        try:
            review=ReviewStore(receipt.db);proposal={'action':'Pay forward options','synthetic':True}
            first=review.reserve(self.key,proposal);self.assertEqual(review.reserve(self.key,proposal),first)
            with receipt.db:
                receipt.db.execute("UPDATE partner_reviews SET state='SUPERSEDED',job_id=job_id||':superseded:'||id WHERE id=?",(first,))
            second=review.reserve(self.key,proposal)
            self.assertNotEqual(second,first);self.assertEqual(review.reserve(self.key,proposal),second)
            row=receipt.db.execute('SELECT job_id,state FROM partner_reviews WHERE id=?',(second,)).fetchone()
            self.assertEqual((row['job_id'],row['state']),(self.key,'PENDING'))
        finally:receipt.close()

    def test_r175_plain_re_ask_and_acknowledgements_are_idempotent(self):
        # R175 (Archie E-APR-01, E-X-02): an unclear reply to a plain request decides nothing and replays the same outcome;
        # a closed-request acknowledgement and a bare-answer marker are written once.
        from mw_integration_agent.review_cycle import acknowledgement_key,closed_answer
        receipt=ReceiptJournal('receipt-processing.db',self.config);notices=NoticeJournal('partner-notices.db',self.config)
        try:
            review=ReviewStore(receipt.db)
            proposal={'action':'Lump Sum','borrower':{'id':'b','name_en':'Synthetic'},'facts':{},'loan_id':None,
                      'receipt':{'amount':'800.50','date':'2026-11-18','time':'18:16','account_label':'Synthetic account'}}
            key=review.reserve(self.key,proposal)
            partner={'id':'p-'+self.key,'username':'synthetic_reviewer','enabled':True,'language':'English','email':'synthetic@example.invalid'}
            notice={'ig_status':'ACCEPTED','event_key':'review:'+key,'message_id':'out-'+self.key,'recipient_id':'1','partner_id':partner['id'],
                    'partner':json.dumps(partner)}
            now=time.time()
            event={'reply_to':notice['message_id'],'sender_id':'1','message_id':'m-'+self.key,'event_timestamp':now,'text':'ok'}
            decide=lambda e:review.decide(e,notice,[partner],{'id':'1','username':'synthetic_reviewer'},now+1,reviewer_ids=[partner['id']])
            self.assertEqual(decide(event),'OPTIONS_REQUIRED');self.assertEqual(decide(event),'OPTIONS_REQUIRED')
            self.assertEqual(receipt.db.execute('SELECT state FROM partner_reviews WHERE id=?',(key,)).fetchone()['state'],'PENDING')
            self.assertEqual(decide(dict(event,message_id='y-'+self.key,text='Yes')),'APPROVED')
            late=dict(event,message_id='late-'+self.key,text='yes')
            self.assertEqual(decide(late),'ALREADY_DECIDED')
            for _ in range(2):closed_answer(receipt.db,notices,late,notice,{'partners':[partner]})
            rows=notices.db.execute('SELECT subject,body FROM partner_notices WHERE event_key=?',(acknowledgement_key(late['message_id']),)).fetchall()
            self.assertEqual([r['subject'] for r in rows],['Request already closed'])
            self.assertTrue(rows[0]['body'].startswith('Synthetic ฿800.50 (18 Nov 18:16)\n'))
            for _ in range(2):
                with receipt.db:
                    receipt.db.execute('INSERT OR IGNORE INTO partner_review_replies VALUES (?,?,?)',('bare-'+self.key,'reply-ack:'+self.key,'REPLY_REQUIRED'))
            self.assertEqual(receipt.db.execute('SELECT count(*) AS n FROM partner_review_replies WHERE message_id=?',('bare-'+self.key,)).fetchone()['n'],1)
        finally:notices.close();receipt.close()

    def test_r174_requeue_never_supersedes_a_review_decided_after_the_check(self):
        from mw_integration_agent.receipt_reconsider import requeue
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        try:
            review=ReviewStore(receipt.db);proposal={'action':'Pay forward options','synthetic':True}
            with receipt.db:
                receipt.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,status,attempts,detail,result,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                                   (self.key,self.key,'synthetic','','REVIEW_REQUESTED',1,'SOMETHING',json.dumps({'receipt':{'amount':'1'}}),time.time()))
            key=review.reserve(self.key,proposal)
            job=receipt.db.execute('SELECT * FROM receipt_jobs WHERE id=?',(self.key,)).fetchone()
            pending=receipt.db.execute('SELECT * FROM partner_reviews WHERE id=?',(key,)).fetchone()
            with receipt.db:receipt.db.execute("UPDATE partner_reviews SET state='APPROVED' WHERE id=?",(key,))
            count=lambda:receipt.db.execute('SELECT count(*) FROM receipt_reconsiderations WHERE job_id=?',(self.key,)).fetchone()[0]
            with self.assertRaisesRegex(ConfigurationError,'DECIDED_REVIEW_CANNOT_BE_REOPENED'):
                requeue(receipt.db,job,'OWNER_REQUESTED_RECONSIDERATION',pending)
            row=receipt.db.execute('SELECT job_id,state FROM partner_reviews WHERE id=?',(key,)).fetchone()
            self.assertEqual((row['job_id'],row['state']),(self.key,'APPROVED'))
            self.assertEqual(receipt.db.execute('SELECT status FROM receipt_jobs WHERE id=?',(self.key,)).fetchone()['status'],'REVIEW_REQUESTED')
            self.assertEqual(count(),0)
            # Undecided again: the same call supersedes it and requeues the job in one transaction.
            with receipt.db:receipt.db.execute("UPDATE partner_reviews SET state='PENDING' WHERE id=?",(key,))
            self.assertEqual(requeue(receipt.db,job,'OWNER_REQUESTED_RECONSIDERATION',pending),'VALIDATED')
            row=receipt.db.execute('SELECT job_id,state FROM partner_reviews WHERE id=?',(key,)).fetchone()
            self.assertEqual((row['job_id'],row['state']),(self.key+':superseded:'+key,'SUPERSEDED'))
            self.assertEqual(count(),1)
        finally:receipt.close()

    def test_r179_hold_designation_transaction_and_guards_on_postgres(self):
        # R179: hold_reply.decide's designation (REVIEW -> PENDING + receipt_reconsiderations + reply row, one transaction),
        # its R174-style guards, idempotency and a real concurrent Reject, on PostgreSQL (the unit suite runs SQLite).
        import hashlib
        from datetime import datetime
        from mw_integration_agent.business_time import BANGKOK
        from mw_integration_agent.hold_reply import DESIGNATED,decide,designate
        from mw_integration_agent.receipt_hold import event_key
        def seed(job_id,detail='PAYER_UNRESOLVED',archived=True):
            day=datetime.fromtimestamp(time.time(),BANGKOK).date().isoformat()
            result={'extraction':{'is_payment_receipt':True,'date':day,'time':'09:14','amount':'1000.00','reference':'SYN'+job_id[-6:]},'payer_candidates':['b1']}
            with receipt.db:
                receipt.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,status,attempts,detail,result,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                                   (job_id,job_id,'synthetic','','REVIEW',1,detail,json.dumps(result),time.time()-600))
            if archived:
                with psycopg.connect(**self.admin) as c:
                    c.execute("INSERT INTO runtime.receipt_assets(receipt_id,job_id,source,archive_state,object_key,raw_sha256,generation) VALUES (%s,%s,'{}','ARCHIVED','o','r','1')",
                              (hashlib.sha256(job_id.encode()).hexdigest(),job_id))
            job=dict(receipt.db.execute('SELECT * FROM receipt_jobs WHERE id=?',(job_id,)).fetchone())
            notice={'ig_status':'ACCEPTED','event_key':event_key(job),'message_id':'out-'+job_id,'recipient_id':'1','partner_id':partner['id'],'partner':json.dumps(partner)}
            return job,notice
        def reply(job_id,notice,text,mid,db=None,now=None):
            event={'reply_to':notice['message_id'],'sender_id':'1','message_id':mid,'event_timestamp':time.time()-5,'captured_at':time.time()-4,'text':text}
            return decide(db or receipt.db,config,event,notice,[partner],{'id':'1','username':'synthetic_reviewer'},[partner['id']],now=now or time.time(),master=master)
        def state_of(job_id):
            row=receipt.db.execute('SELECT status,detail,result FROM receipt_jobs WHERE id=?',(job_id,)).fetchone()
            return row['status'],row['detail'],json.loads(row['result'])
        def counts(job_id,notice):
            return (receipt.db.execute('SELECT count(*) AS n FROM receipt_reconsiderations WHERE job_id=?',(job_id,)).fetchone()['n'],
                    receipt.db.execute('SELECT count(*) AS n FROM partner_review_replies WHERE review_id=?',(notice['event_key'],)).fetchone()['n'])
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        partner={'id':'p-'+self.key,'username':'synthetic_reviewer','enabled':True,'language':'English','email':'synthetic@example.invalid'}
        master={'borrowers':[{'id':'b1','username':'syn_b','enabled':True,'name_th':'ทดสอบ','name_en':'Synthetic One','payer':None},
                             {'id':'b2','username':'syn_c','enabled':True,'name_th':'ทดลอง','name_en':'Synthetic Two','payer':None}]}
        config=dict(self.config,receipt_hold_reply_cutoff='1970-01-01T00:01:40+00:00',receipt_hold_designation_enabled=True,
                    receipt_archive_enabled=True,receipt_archive_cutoff='1970-01-01T00:00:00+00:00')
        try:
            # 1. A name designates: one transaction, prior state kept, extraction kept, three provenance keys.
            job1,notice1=seed(self.key+'-1')
            self.assertEqual(reply(job1['id'],notice1,'Synthetic One','m1-'+self.key),DESIGNATED)
            status,detail,result=state_of(job1['id'])
            self.assertEqual((status,detail),('PENDING','REVIEWER_DESIGNATED_BORROWER'))
            self.assertEqual((result['designated_borrower_id'],result['designated_by'],result['designated_message']),('b1',partner['id'],'m1-'+self.key))
            self.assertEqual(result['extraction']['amount'],'1000.00')
            self.assertEqual(counts(job1['id'],notice1),(1,1))
            previous=json.loads(receipt.db.execute('SELECT previous FROM receipt_reconsiderations WHERE job_id=?',(job1['id'],)).fetchone()['previous'])
            self.assertEqual((previous['status'],previous['detail']),('REVIEW','PAYER_UNRESOLVED'))
            # 2. A later message (another name, a Reject) finds the hold no longer open: HOLD_NOT_ACTIVE, nothing more written.
            self.assertEqual(reply(job1['id'],notice1,'Synthetic Two','m2-'+self.key),'HOLD_NOT_ACTIVE')
            self.assertEqual(reply(job1['id'],notice1,'Reject','m3-'+self.key),'HOLD_NOT_ACTIVE')
            self.assertEqual(state_of(job1['id'])[:2],('PENDING','REVIEWER_DESIGNATED_BORROWER'))
            self.assertEqual(counts(job1["id"],notice1),(1,3))
            # 3. A live review blocks both the name and the Reject (R174): nothing changes, no reconsideration row.
            job3,notice3=seed(self.key+'-3')
            with receipt.db:
                receipt.db.execute("INSERT INTO partner_reviews(id,job_id,proposal,state,created_at,expires_at) VALUES (?,?,?,?,?,?)",
                                   ('r-'+job3['id'],job3['id'],'{}','PENDING',time.time(),time.time()+3600))
            self.assertEqual(reply(job3['id'],notice3,'Synthetic One','m4-'+self.key),'HOLD_HAS_REVIEW')
            self.assertEqual(reply(job3['id'],notice3,'Reject','m5-'+self.key),'HOLD_HAS_REVIEW')
            self.assertEqual(state_of(job3['id'])[:2],('REVIEW','PAYER_UNRESOLVED'));self.assertEqual(counts(job3['id'],notice3),(0,2))
            # 4. The write guard itself: a job changed after it was read (a live review, another status, another result) is
            #    refused by the UPDATE, and no reconsideration row survives.
            job4,notice4=seed(self.key+'-4')
            for label,change in (('review',lambda:receipt.db.execute("INSERT INTO partner_reviews(id,job_id,proposal,state,created_at,expires_at) VALUES (?,?,?,?,?,?)",
                                                                      ('r-'+job4['id'],job4['id'],'{}','APPROVED',time.time(),time.time()+3600))),
                                 ('status',lambda:receipt.db.execute("UPDATE receipt_jobs SET status='REJECTED' WHERE id=?",(job4['id'],)))):
                with self.subTest(label):
                    with receipt.db:change()
                    with receipt.db:
                        outcome=designate(receipt.db,job4,{'message_id':'g-'+label+self.key},notice4,master,'Synthetic One')
                    self.assertEqual(outcome,'HOLD_NOT_ACTIVE')
                    self.assertEqual(receipt.db.execute('SELECT count(*) AS n FROM receipt_reconsiderations WHERE job_id=?',(job4['id'],)).fetchone()['n'],0)
                    self.assertNotIn('designated_borrower_id',state_of(job4['id'])[2])
            stale,stale_notice=seed(self.key+'-4b')
            with receipt.db:receipt.db.execute("UPDATE receipt_jobs SET result=? WHERE id=?",(json.dumps({'changed':True}),stale['id']))
            with receipt.db:
                self.assertEqual(designate(receipt.db,stale,{'message_id':'g-result'+self.key},stale_notice,master,'Synthetic One'),'HOLD_NOT_ACTIVE')
            self.assertEqual(state_of(stale['id'])[:2],('REVIEW','PAYER_UNRESOLVED'))
            # 5. Not-cured cases decide nothing: unknown name, too old, no archived image, a non-identity code.
            job5,notice5=seed(self.key+'-5')
            self.assertEqual(reply(job5['id'],notice5,'Nobody Known','m6-'+self.key),'HOLD_BORROWER_UNCLEAR')
            job6,notice6=seed(self.key+'-6',archived=False)
            self.assertEqual(reply(job6['id'],notice6,'Synthetic One','m7-'+self.key),'HOLD_IMAGE_UNAVAILABLE')
            job7,notice7=seed(self.key+'-7',detail='DATE_OUTSIDE_TODAY_YESTERDAY')
            self.assertEqual(reply(job7['id'],notice7,'Synthetic One','m8-'+self.key),'HOLD_REJECT_REQUIRED')
            job8,notice8=seed(self.key+'-8')
            self.assertEqual(reply(job8['id'],notice8,'Synthetic One','m9-'+self.key,now=time.time()+3*86400),'HOLD_TOO_OLD')
            for job,notice,code in ((job5,notice5,'PAYER_UNRESOLVED'),(job6,notice6,'PAYER_UNRESOLVED'),(job7,notice7,'DATE_OUTSIDE_TODAY_YESTERDAY'),(job8,notice8,'PAYER_UNRESOLVED')):
                self.assertEqual(state_of(job['id'])[:2],('REVIEW',code));self.assertEqual(counts(job['id'],notice)[0],0)
            # 6. A real race on two connections: the designation holds the row lock, a concurrent Reject then waits, and
            #    after the commit finds the job no longer REVIEW (HOLD_NOT_ACTIVE). One winner, one reconsideration row.
            job9,notice9=seed(self.key+'-9')
            other=ReceiptJournal('receipt-processing.db',self.config);outcomes={}
            try:
                started=threading.Event()
                def reject():
                    started.set()
                    outcomes['reject']=reply(job9['id'],notice9,'Reject','m10-'+self.key,db=other.db)
                with receipt.db:
                    outcomes['name']=designate(receipt.db,job9,{'message_id':'m11-'+self.key},notice9,master,'Synthetic One')
                    thread=threading.Thread(target=reject);thread.start();started.wait(5);time.sleep(0.5)
                    self.assertTrue(thread.is_alive())          # blocked on the uncommitted row
                thread.join(10);self.assertFalse(thread.is_alive())
            finally:other.close()
            self.assertEqual((outcomes['name'],outcomes['reject']),(DESIGNATED,'HOLD_NOT_ACTIVE'))
            self.assertEqual(state_of(job9['id'])[:2],('PENDING','REVIEWER_DESIGNATED_BORROWER'))
            self.assertEqual(receipt.db.execute('SELECT count(*) AS n FROM receipt_reconsiderations WHERE job_id=?',(job9['id'],)).fetchone()['n'],1)
            # 7. The requeued job is what the worker's queue reads, and a Reject first leaves REJECTED (a later name decides nothing).
            self.assertIn(job1['id'],[r['id'] for r in receipt.db.execute("SELECT id FROM receipt_jobs WHERE status='PENDING' AND retry_after<=?",(time.time(),)).fetchall()])
            job10,notice10=seed(self.key+'-10')
            self.assertEqual(reply(job10['id'],notice10,'Reject','m12-'+self.key),'HOLD_REJECTED')
            self.assertEqual(reply(job10['id'],notice10,'Synthetic One','m13-'+self.key),'HOLD_NOT_ACTIVE')
            self.assertEqual(state_of(job10['id'])[0],'REJECTED');self.assertEqual(counts(job10['id'],notice10)[0],0)
        finally:receipt.close()

    def test_r179_designation_audit_is_idempotent_and_private_on_postgres(self):
        # R179: the cycle calls decide again for an inbound message whose acknowledgement was not queued yet (the stored
        # outcome is returned), and the worker can process a designated job again; the audit event must be written once,
        # never raise, and carry no slip reference, payer name or typed text.
        import hashlib
        from mw_integration_agent.hold_reply import audit_designation,audit_not_learned
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        try:
            job_id=self.key+'-aud';message='m-'+self.key
            result={'extraction':{'reference':'SYNSECRETREF','payer_name':'Synthetic Payer'},'designated_borrower_id':'b1','designated_by':'p1','designated_message':message}
            with receipt.db:
                receipt.db.execute("INSERT INTO receipt_jobs(id,message_id,sender_id,url,status,attempts,detail,result,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                                   (job_id,job_id,'synthetic','','PENDING',0,'REVIEWER_DESIGNATED_BORROWER',json.dumps(result),time.time()))
                receipt.db.execute('INSERT INTO receipt_reconsiderations(job_id,created_at,previous) VALUES (?,?,?)',
                                   (job_id,time.time(),json.dumps({'status':'REVIEW','detail':'PAYER_UNRESOLVED','result':'{}'})))
            event={'message_id':message,'text':'Synthetic Typed Name'};notice={'event_key':'receipt-held:'+job_id+':0123456789abcdef','partner_id':'p1'}
            config=dict(self.config,receipt_hold_designation_enabled=True)
            for _ in range(3):audit_designation(config,receipt.db,event,notice)
            for _ in range(3):audit_not_learned(config,job_id,'b1','PAYER_NAME_KNOWN')
            digest=hashlib.sha256(message.encode()).hexdigest()
            with psycopg.connect(**self.admin) as c:
                rows=c.execute("""SELECT e.event_kind,e.payload::text FROM audit.events e JOIN audit.operations o ON o.operation_id=e.operation_id
                    WHERE o.service_name='hold_borrower_designation' AND o.idempotency_key IN (%s,%s)""",
                    ('hold-borrower-designated:'+digest,'payer-name-not-learned:'+job_id+':PAYER_NAME_KNOWN')).fetchall()
            kinds=sorted(r[0] for r in rows)
            self.assertEqual(kinds.count('hold_borrower_designated'),1);self.assertEqual(kinds.count('designated_payer_name_not_learned'),1)
            text=' '.join(r[1] for r in rows)
            for secret in ('SYNSECRETREF','Synthetic Payer','Synthetic Typed Name',message):self.assertNotIn(secret,text)
            self.assertIn('PAYER_UNRESOLVED',text)
        finally:receipt.close()

    def test_forwarded_provenance_and_automatic_decision_are_durable(self):
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        review=ReviewStore(receipt.db)
        key=review.reserve(self.key,{'action':'Lump Sum','synthetic':True})
        with receipt.db:
            receipt.db.execute('INSERT OR IGNORE INTO conversation_poll_messages VALUES (?,?,?,?,?)',
                               (self.key,'synthetic-group',time.time(),time.time(),'FORWARDED'))
            receipt.db.execute("UPDATE partner_reviews SET state='APPROVED',deciding_partner=?,detail=? WHERE id=? AND state='PENDING'",
                               ('synthetic-actor','OWNER_AUTHORIZED_AUTO_PAYMENT',key))
        receipt.close()
        reopened=ReceiptJournal('receipt-processing.db',self.config)
        row=reopened.db.execute('SELECT conversation_id,outcome FROM conversation_poll_messages WHERE message_id=?',(self.key,)).fetchone()
        self.assertEqual((row['conversation_id'],row['outcome']),('synthetic-group','FORWARDED'))
        row=reopened.db.execute('SELECT state,detail,decision_message FROM partner_reviews WHERE id=?',(key,)).fetchone()
        self.assertEqual((row['state'],row['detail'],row['decision_message']),('APPROVED','OWNER_AUTHORIZED_AUTO_PAYMENT',None))
        with reopened.db:
            self.assertEqual(reopened.db.execute("UPDATE partner_reviews SET state='POSTING',payment_id=? WHERE id=? AND state='APPROVED'",('synthetic-payment',key)).rowcount,1)
            self.assertEqual(reopened.db.execute("UPDATE partner_reviews SET state='POSTING',payment_id=? WHERE id=? AND state='APPROVED'",('synthetic-payment',key)).rowcount,0)
        reopened.close()

    def test_audit_immutability_and_duplicate_hash(self):
        with state.transaction(self.config) as c:
            op=audit.begin(c,self.config,'test',self.key,plan={'value':1})
            audit.event(c,op,'requested',{'value':1},key='same')
            audit.event(c,op,'requested',{'value':1},key='same')
        with self.assertRaisesRegex(ConfigurationError,'MISMATCH'):
            with state.transaction(self.config) as c: audit.begin(c,self.config,'test',self.key,plan={'value':2})
        for sql in ('UPDATE audit.events SET event_kind=\'changed\'','DELETE FROM audit.events','TRUNCATE audit.events',
                    'CREATE TABLE runtime.not_allowed(x int)','UPDATE runtime.service_control SET processing_enabled=false'):
            with self.subTest(sql=sql),self.assertRaises(psycopg.errors.InsufficientPrivilege):
                with state.transaction(self.config) as c:c.execute(sql)

    def test_stale_generation_fails_closed(self):
        bad=dict(self.config,state_generation=str(uuid.uuid4()))
        with self.assertRaisesRegex(ConfigurationError,'GENERATION_INACTIVE'):
            ReceiptJournal('receipt-processing.db',bad).db.execute('SELECT checked_through FROM conversation_poll_state WHERE conversation_id=?',(self.key,)).fetchone()

    def test_late_commit_is_not_skipped_by_queue(self):
        ingress=IngressJournal('instagram-ingress.db',self.config)
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        now=time.time()
        with psycopg.connect(**self.admin) as slow:
            slow.execute("INSERT INTO runtime.ingress_messages(message_id,sender_id,event_timestamp,text,captured_at,status,attachments,reply_to) VALUES (%s,'synthetic',%s,'',%s,'CAPTURED_NO_PROCESSING','[]','')",(self.key+'-slow',now,now))
            slow.execute("INSERT INTO runtime.ingress_work(message_id,state,eligible_at) VALUES (%s,'PENDING',clock_timestamp())",(self.key+'-slow',))
            ingress.capture(self.key,[{'message_id':self.key,'sender_id':'synthetic','timestamp':now,'text':'','attachments':[]}])
            receipt.ingest(ingress.db,1)
            slow.commit()
        receipt.ingest(ingress.db,1)
        with psycopg.connect(**self.admin) as c:
            self.assertEqual(c.execute('SELECT count(*) FROM runtime.receipt_jobs WHERE message_id=ANY(%s)',([self.key,self.key+'-slow'],)).fetchone()[0],2)

    def test_readonly_transactions_are_enforced_by_the_server(self):
        # AGT-STATE-02: SET TRANSACTION READ ONLY makes the server refuse writes on a read-only journal.
        ingress=state.connect('/var/lib/agent/instagram-ingress.db',self.config,readonly=True)
        self.assertEqual(ingress.execute('SELECT * FROM messages WHERE message_id=?',(self.key,)).fetchall(),[])
        with self.assertRaises(psycopg.errors.ReadOnlySqlTransaction):
            with state.transaction(self.config,readonly=True) as c:
                c.execute('INSERT INTO runtime.conversation_poll_state(conversation_id,checked_through) VALUES (%s,1)',(self.key,))
        with psycopg.connect(**self.admin) as c:
            self.assertIsNone(c.execute('SELECT 1 FROM runtime.conversation_poll_state WHERE conversation_id=%s',(self.key,)).fetchone())

    def test_noop_update_leaves_no_audit_rows(self):
        # AGT-STATE-01: a statement that changes nothing writes neither an operation nor an event.
        receipt=ReceiptJournal('receipt-processing.db',self.config)
        with psycopg.connect(**self.admin) as c:
            before=c.execute('SELECT (SELECT count(*) FROM audit.operations),(SELECT count(*) FROM audit.events)').fetchone()
        with receipt.db:
            self.assertEqual(receipt.db.execute("UPDATE receipt_jobs SET status='EXPIRED' WHERE id=?",(self.key,)).rowcount,0)
        with psycopg.connect(**self.admin) as c:
            self.assertEqual(c.execute('SELECT (SELECT count(*) FROM audit.operations),(SELECT count(*) FROM audit.events)').fetchone(),before)

    def test_unavailable_audit_prevents_provider_dispatch(self):
        called=False
        with patch.object(state,'transaction',side_effect=ConfigurationError('unavailable')):
            with self.assertRaisesRegex(ConfigurationError,'unavailable'):
                with audit.activity(self.config,'synthetic-provider',effect=True):called=True
        self.assertFalse(called)

    # ------------------------------------------------------------------ V6: heartbeat-only idle jobs

    def audit_counts(self):
        with psycopg.connect(**self.admin) as c:
            return c.execute('SELECT (SELECT count(*) FROM audit.operations),(SELECT count(*) FROM audit.events),'
                             '(SELECT count(*) FROM runtime.operation_state),(SELECT count(*) FROM runtime.job_runs)').fetchone()

    def heartbeat(self,service):
        with psycopg.connect(**self.admin) as c:
            row=c.execute('SELECT * FROM runtime.service_heartbeats WHERE service_name=%s',(service,)).fetchone()
            return dict(zip([d.name for d in c.execute('SELECT * FROM runtime.service_heartbeats LIMIT 0').description],row)) if row else None

    def job_tree(self,op):
        with psycopg.connect(**self.admin) as c:
            events=c.execute('SELECT operation_seq,event_kind,payload FROM audit.events WHERE operation_id=%s ORDER BY operation_seq',(op,)).fetchall()
            run=c.execute('SELECT state,finished_at IS NOT NULL,summary FROM runtime.job_runs WHERE run_id=%s',(op,)).fetchone()
            op_row=c.execute('SELECT action,parent_operation_id,plan,created_at FROM audit.operations WHERE operation_id=%s',(op,)).fetchone()
            st=c.execute('SELECT state FROM runtime.operation_state WHERE operation_id=%s',(op,)).fetchone()
            return {'events':events,'run':run,'operation':op_row,'state':st and st[0]}

    def test_idle_job_writes_only_a_heartbeat(self):
        service='lab-idle-'+uuid.uuid4().hex[:8]
        before=self.audit_counts()
        for _cycle in range(2):
            with audit.job(self.config,service) as outcome:
                outcome['exit_code']=0
        self.assertEqual(self.audit_counts(),before)
        beat=self.heartbeat(service)
        self.assertEqual((beat['state'],beat['last_outcome'],beat['exit_code'],beat['consecutive_noop'],beat['materialised'],beat['last_effect_at']),
                         ('COMPLETED','COMPLETED',0,2,False,None))
        self.assertEqual((beat['owner']['pid'],str(beat['process_generation'])),(os.getpid(),self.generation))
        self.assertGreater(beat['last_finished_at'],beat['last_started_at'])

    def test_child_operation_materialises_the_job_first_with_reference_reads(self):
        service='lab-child-'+uuid.uuid4().hex[:8]
        before=self.audit_counts()
        @audit.audited('business_read',route='postgres',action='READ')
        def read(config):
            return {'partners':[{'id':'p'}],'accounts':[]}
        with audit.job(self.config,service) as outcome:
            job_op=audit.PARENT.get()
            self.assertEqual(audit.reference('receipt_masters',read,self.config),{'partners':[{'id':'p'}],'accounts':[]})
            self.assertEqual(self.audit_counts(),before)  # the reference read wrote nothing of its own
            with audit.activity(self.config,'synthetic-child') as child:
                pass
            audit.reference('receipt_masters',read,self.config)
            outcome['exit_code']=0
        # Exactly the eager rows: JOB operation + requested/completed, its state, its run; the child tree.
        self.assertEqual(tuple(a-b for a,b in zip(self.audit_counts(),before)),(2,4,2,1))
        tree=self.job_tree(job_op)
        self.assertEqual([e[1] for e in tree['events']],['requested','completed'])
        self.assertEqual((tree['operation'][0],tree['operation'][1],tree['operation'][2]['owner']['pid']),('JOB',None,os.getpid()))
        self.assertEqual((tree['run'][0],tree['run'][1],tree['state']),('COMPLETED',True,'COMPLETED'))
        reads=tree['events'][1][2]['reference_reads']
        self.assertEqual([r['name'] for r in reads],['receipt_masters']*2)
        self.assertEqual((reads[0]['rows'],reads[0]['result_count'],reads[0]['result_sha256']),({'partners':1,'accounts':0},2,audit.digest({'partners':[{'id':'p'}],'accounts':[]})))
        self.assertEqual(tree['run'][2]['reference_reads'],reads)
        with psycopg.connect(**self.admin) as c:
            child_row=c.execute('SELECT parent_operation_id,request_reference,created_at FROM audit.operations WHERE operation_id=%s',(child,)).fetchone()
            seqs=c.execute("SELECT min(operation_seq) FROM audit.events WHERE operation_id=%s AND event_kind='requested'",(job_op,)).fetchone()[0]
        self.assertEqual(child_row[0],job_op)
        self.assertGreater(child_row[2],tree['operation'][3])  # parent operation before the child
        self.assertEqual(seqs,1)
        # The child references the one read that preceded it; the prefix of the JOB summary verifies it.
        self.assertEqual(child_row[1],{'reference_reads':1,'reference_reads_sha256':audit.digest(reads[:1])})
        beat=self.heartbeat(service)
        self.assertEqual((beat['state'],beat['consecutive_noop'],beat['materialised']),('COMPLETED',0,True))
        self.assertIsNotNone(beat['last_effect_at'])

    def test_failed_and_crashed_jobs_are_materialised(self):
        for exit_code,crash in ((2,False),(None,True)):
            with self.subTest(exit_code=exit_code,crash=crash):
                service='lab-fail-'+uuid.uuid4().hex[:8]
                before=self.audit_counts()
                try:
                    with audit.job(self.config,service) as outcome:
                        job_op=audit.PARENT.get()
                        if crash:raise RuntimeError('synthetic crash')
                        outcome['exit_code']=exit_code
                except RuntimeError:
                    self.assertTrue(crash)
                self.assertEqual(tuple(a-b for a,b in zip(self.audit_counts(),before)),(1,2,1,1))
                tree=self.job_tree(job_op)
                self.assertEqual([e[1] for e in tree['events']],['requested','failed'])
                self.assertEqual(tree['events'][1][2]['exit_code'],exit_code)
                self.assertEqual((tree['run'][0],tree['state']),('FAILED','FAILED'))
                beat=self.heartbeat(service)
                self.assertEqual((beat['state'],beat['exit_code'],beat['consecutive_noop']),('FAILED',exit_code,0))

    def test_effect_outcome_materialises_a_childless_job(self):
        service='lab-effect-'+uuid.uuid4().hex[:8]
        before=self.audit_counts()
        with audit.job(self.config,service) as outcome:
            job_op=audit.PARENT.get()
            outcome.update(exit_code=0,effect={'exported':3})
        self.assertEqual(tuple(a-b for a,b in zip(self.audit_counts(),before)),(1,2,1,1))
        tree=self.job_tree(job_op)
        self.assertEqual(([e[1] for e in tree['events']],tree['events'][1][2]['effect'],tree['run'][0]),(['requested','completed'],{'exported':3},'COMPLETED'))

    def test_live_owner_fences_a_second_run_of_the_same_service(self):
        service='lab-fence-'+uuid.uuid4().hex[:8]
        with audit.job(self.config,service) as outer:
            with self.assertRaisesRegex(ConfigurationError,'JOB_OWNER_ACTIVE_OR_UNRESOLVED'):
                with audit.job(self.config,service):
                    pass
            # The refused start changed nothing: the heartbeat still names the live owner's run.
            beat=self.heartbeat(service)
            self.assertEqual((beat['state'],beat['operation_id']),('RUNNING',audit.PARENT.get()))
            with audit.activity(self.config,'synthetic-child'):
                pass
            with self.assertRaisesRegex(ConfigurationError,'JOB_OWNER_ACTIVE_OR_UNRESOLVED'):
                with audit.job(self.config,service):
                    pass
            outer['exit_code']=0
        # Another host's run is never retired, even with the same pid.
        with psycopg.connect(**self.admin) as c:
            c.execute('''UPDATE runtime.service_heartbeats SET state='RUNNING',owner=owner || '{"host":"other-host"}'::jsonb,operation_id=%s
                WHERE service_name=%s''',(uuid.uuid4(),service))
        with self.assertRaisesRegex(ConfigurationError,'JOB_OWNER_ACTIVE_OR_UNRESOLVED'):
            with audit.job(self.config,service):
                pass
        self.assertEqual(self.audit_counts()[3],self.audit_counts()[3])

    def test_dead_lazy_owner_is_retired_on_the_record_it_never_wrote(self):
        service='lab-retire-'+uuid.uuid4().hex[:8]
        with audit.job(self.config,service) as outcome:
            dead_op=audit.PARENT.get()
            outcome['exit_code']=0
        # Simulate the process dying mid-cycle before any effect: RUNNING heartbeat, no job run, pid gone.
        dead_owner={'host':__import__('socket').gethostname(),'pid':2**22-7,'start_token':'synthetic-dead'}
        with psycopg.connect(**self.admin) as c:
            c.execute("UPDATE runtime.service_heartbeats SET state='RUNNING',owner=%s::jsonb,last_outcome=NULL WHERE service_name=%s",(audit.canonical(dead_owner),service))
        before=self.audit_counts()
        with audit.job(self.config,service) as outcome:
            new_op=audit.PARENT.get()
            outcome['exit_code']=0
        self.assertNotEqual(new_op,dead_op)
        self.assertEqual(tuple(a-b for a,b in zip(self.audit_counts(),before)),(1,2,1,1))  # the dead run only
        tree=self.job_tree(dead_op)
        self.assertEqual(([e[1] for e in tree['events']],tree['events'][1][2],tree['run'][0],tree['state'],tree['operation'][2]['owner']),
                         (['requested','interrupted'],{'reason':'previous_local_process_terminated'},'INTERRUPTED','FAILED',dead_owner))
        beat=self.heartbeat(service)
        self.assertEqual((beat['state'],beat['operation_id'],beat['consecutive_noop']),('COMPLETED',new_op,2))  # idle, dead (not counted), idle

    def test_dead_materialised_owner_is_retired_as_before(self):
        service='lab-retire-m-'+uuid.uuid4().hex[:8]
        dead_owner={'host':__import__('socket').gethostname(),'pid':2**22-7,'start_token':'synthetic-dead'}
        key=str(uuid.uuid4());dead_op=audit.stable(service+':'+key)
        # A run that materialised (it had a child) and then died: RUNNING heartbeat and RUNNING job run.
        with psycopg.connect(**self.admin) as c:
            c.execute('''INSERT INTO runtime.service_heartbeats(service_name,operation_id,run_key,owner,process_generation,code_version,state,last_started_at)
                VALUES (%s,%s,%s,%s::jsonb,%s,'synthetic','RUNNING',clock_timestamp())''',(service,dead_op,key,audit.canonical(dead_owner),self.generation))
        with state.transaction(self.config) as c:
            from datetime import UTC,datetime
            audit.materialise(c,{'service':service,'config':self.config,'key':key,'op':dead_op,'owner':dead_owner,'started_at':datetime.now(UTC)})
        before=self.audit_counts()
        with audit.job(self.config,service) as outcome:
            outcome['exit_code']=0
        self.assertEqual(tuple(a-b for a,b in zip(self.audit_counts(),before)),(0,1,0,0))  # one interrupted event
        tree=self.job_tree(dead_op)
        self.assertEqual(([e[1] for e in tree['events']][-1],tree['run'][0]),('interrupted','INTERRUPTED'))
        self.assertEqual(self.heartbeat(service)['state'],'COMPLETED')

    def test_retired_process_cannot_materialise_a_second_running_run(self):
        service='lab-zombie-'+uuid.uuid4().hex[:8]
        with audit.job(self.config,service) as outcome:
            with psycopg.connect(**self.admin) as c:  # another process took the service over
                c.execute('UPDATE runtime.service_heartbeats SET operation_id=%s WHERE service_name=%s',(uuid.uuid4(),service))
            before=self.audit_counts()
            with self.assertRaisesRegex(ConfigurationError,'JOB_OWNERSHIP_LOST'):
                with audit.activity(self.config,'synthetic-child'):
                    pass
            self.assertEqual(self.audit_counts(),before)
            outcome['exit_code']=0
        self.assertEqual(self.audit_counts(),before)

    def test_rolled_back_child_leaves_the_job_lazy(self):
        service='lab-rollback-'+uuid.uuid4().hex[:8]
        before=self.audit_counts()
        store=ReceiptJournal('receipt-processing.db',self.config)
        with audit.job(self.config,service) as outcome:
            job_op=audit.PARENT.get()
            with self.assertRaises(RuntimeError):
                with store.db:
                    store.db.execute('INSERT OR REPLACE INTO conversation_poll_state VALUES (?,?)',(self.key,1.0))
                    store.db.execute('INSERT OR REPLACE INTO conversation_poll_state VALUES (?,?)',(self.key+'-2',1.0))
                    raise RuntimeError('simulated crash before commit')
            self.assertEqual(self.audit_counts(),before)
            outcome['exit_code']=0
        self.assertEqual(self.audit_counts(),before)
        self.assertIsNone(self.job_tree(job_op)['run'])
        with audit.job(self.config,service) as outcome:
            job_op=audit.PARENT.get()
            with store.db:
                store.db.execute('INSERT OR REPLACE INTO conversation_poll_state VALUES (?,?)',(self.key,2.0))
            outcome['exit_code']=0
        self.assertEqual(self.job_tree(job_op)['run'][0],'COMPLETED')

    # ------------------------------------------------------------------ V6 fencing: two workers of one service

    def second_worker(self,target):
        """Another worker process of the same service, simulated by a thread with its own context and
        its own pooled connection (the worker pool otherwise hands one connection to the whole process)."""
        pool=state.pool(self.config)
        limit=pool.limit
        pool.limit=max(limit,2)
        self.addCleanup(setattr,pool,'limit',limit)
        thread=threading.Thread(target=contextvars.Context().run,args=(target,),daemon=True)
        thread.start()
        return thread

    def waiting_for_service_lock(self,service):
        key=int(audit.digest(service)[:15],16)
        with psycopg.connect(**self.admin) as c:
            return bool(c.execute("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=%s AND objid=%s AND objsubid=1 AND NOT granted",
                                  (key>>32,key&0xffffffff)).fetchone())

    def wait_until(self,predicate,timeout=10):
        end=time.monotonic()+timeout
        while not predicate():
            self.assertLess(time.monotonic(),end,'condition not reached')
            time.sleep(0.02)

    def test_concurrent_start_waits_for_the_first_child_and_is_refused_while_the_owner_lives(self):
        # D1: B starts while A's first child transaction holds the uncommitted JOB rows. B must wait for
        # that commit under the service lock and then see A's RUNNING run, never take the heartbeat over.
        service='lab-race-'+uuid.uuid4().hex[:8]
        result={}
        def second_start():
            try:
                with audit.job(self.config,service) as outcome:
                    result['admitted']=audit.PARENT.get()
                    outcome['exit_code']=0
            except ConfigurationError as exc:
                result['error']=str(exc)
        with audit.job(self.config,service) as outcome:
            job_op=audit.PARENT.get()
            with state.transaction(self.config) as conn:  # A's first child: JOB operation, event and run written, uncommitted
                child=audit.begin(conn,self.config,'synthetic-child',str(uuid.uuid4()))
                other=self.second_worker(second_start)
                self.wait_until(lambda:self.waiting_for_service_lock(service))
                self.assertEqual(result,{})  # B is parked on the service lock, it has read nothing yet
                audit.event(conn,child,'completed',state='COMPLETED')
            other.join(10)
            self.assertFalse(other.is_alive())
            self.assertEqual(result,{'error':'JOB_OWNER_ACTIVE_OR_UNRESOLVED'})
            beat=self.heartbeat(service)
            self.assertEqual((beat['state'],beat['operation_id'],beat['materialised']),('RUNNING',job_op,True))
            self.assertEqual(self.job_tree(job_op)['run'][0],'RUNNING')
            with audit.activity(self.config,'synthetic-child'):  # A still owns the service after the refused start
                pass
            outcome['exit_code']=0
        tree=self.job_tree(job_op)
        self.assertEqual(([e[1] for e in tree['events']],tree['run'][0],tree['state']),(['requested','completed'],'COMPLETED','COMPLETED'))
        with psycopg.connect(**self.admin) as c:
            self.assertEqual(c.execute('SELECT count(*) FROM runtime.job_runs WHERE service_name=%s',(service,)).fetchone()[0],1)
        beat=self.heartbeat(service)
        self.assertEqual((beat['state'],beat['operation_id'],beat['owner']['pid']),('COMPLETED',job_op,os.getpid()))
        with audit.job(self.config,service) as outcome:  # the service is free again
            self.assertNotEqual(audit.PARENT.get(),job_op)
            outcome['exit_code']=0

    def test_run_retired_while_lazy_cannot_add_children_or_close_its_record(self):
        # D2: B retires lazy A as dead (A's run written INTERRUPTED by B). A's later child must fail with
        # JOB_OWNERSHIP_LOST and A's exit, clean or crashing, must leave the INTERRUPTED record and B's
        # heartbeat untouched: no completed/failed after interrupted.
        for crash,successor_finished in ((False,False),(True,True)):
            with self.subTest(crash=crash,successor_finished=successor_finished):
                service='lab-retired-'+uuid.uuid4().hex[:8]
                entered,release,result=threading.Event(),threading.Event(),{}
                def successor(service=service,entered=entered,release=release,result=result):
                    with audit.job(self.config,service) as outcome:
                        result['op']=audit.PARENT.get()
                        entered.set()
                        release.wait(10)
                        outcome['exit_code']=0
                with self.assertRaises(RuntimeError) if crash else contextlib.nullcontext():
                    with audit.job(self.config,service) as outcome:
                        job_op=audit.PARENT.get()
                        with psycopg.connect(**self.admin) as c:  # A's process is (deemed) gone while A is still lazy
                            c.execute('''UPDATE runtime.service_heartbeats SET owner=owner || '{"start_token":"synthetic-dead"}'::jsonb WHERE service_name=%s''',(service,))
                        other=self.second_worker(successor)
                        self.assertTrue(entered.wait(10))
                        if successor_finished:
                            release.set();other.join(10)
                        tree=self.job_tree(job_op)
                        self.assertEqual(([e[1] for e in tree['events']],tree['run'][0],tree['state']),(['requested','interrupted'],'INTERRUPTED','FAILED'))
                        before=self.audit_counts()
                        with self.assertRaisesRegex(ConfigurationError,'JOB_OWNERSHIP_LOST'):
                            with audit.activity(self.config,'synthetic-child'):
                                pass
                        self.assertEqual(self.audit_counts(),before)
                        if crash:
                            raise RuntimeError('synthetic crash after retirement')
                        outcome['exit_code']=0
                self.assertEqual(self.audit_counts(),before)  # A's exit appended nothing
                tree=self.job_tree(job_op)
                self.assertEqual(([e[1] for e in tree['events']],tree['run'][0],tree['state']),(['requested','interrupted'],'INTERRUPTED','FAILED'))
                beat=self.heartbeat(service)
                self.assertEqual((beat['operation_id'],beat['state']),(result['op'],'COMPLETED' if successor_finished else 'RUNNING'))
                self.assertNotEqual(result['op'],job_op)
                release.set();other.join(10)
                self.assertFalse(other.is_alive())
                self.assertEqual((self.heartbeat(service)['state'],self.audit_counts()),('COMPLETED',before))


@unittest.skipUnless(os.environ.get('MW_AGENT_LAB_MANIFEST'),'isolated PostgreSQL 18 lab required')
class IamLoginLabTests(unittest.TestCase):
    """ALL-ARCH-03 in the lab: a NOINHERIT login holding mw_agent_worker, mw_agent_relay and
    mw_integration_agent WITH INHERIT FALSE, SET TRUE (the live IAM user's shape; trust auth stands
    in for the proxy's auto-iam-authn listener). Every path must SET ROLE before its first query."""
    LOGIN='mw_iam_lab_login'

    @classmethod
    def setUpClass(cls):
        lab=json.loads(Path(os.environ['MW_AGENT_LAB_MANIFEST']).read_text(encoding='utf-8-sig'))
        if lab['host']!='127.0.0.1' or lab['port']==5432 or 'agent-state-lab-' not in lab['root']:
            raise RuntimeError('Refusing a non-laboratory target')
        cls.port=lab['port']
        cls.admin=dict(host=lab['host'],port=lab['port'],user='postgres',autocommit=True)
        with psycopg.connect(**cls.admin,dbname='postgres') as c:
            assert Path(c.execute('SHOW data_directory').fetchone()[0]).resolve()==(Path(lab['root'])/'data').resolve()
            for role,attributes in (('mw_integration_agent','NOLOGIN NOINHERIT'),(cls.LOGIN,'LOGIN NOINHERIT')):
                if not c.execute('SELECT 1 FROM pg_roles WHERE rolname=%s',(role,)).fetchone():
                    c.execute('CREATE ROLE '+role+' '+attributes)
            c.execute('GRANT mw_agent_worker,mw_agent_relay,mw_integration_agent TO '+cls.LOGIN+' WITH INHERIT FALSE, SET TRUE')
            c.execute('GRANT CONNECT ON DATABASE mw_agent,loan_manager_prod TO '+cls.LOGIN)
        generation=str(uuid.uuid4())
        with psycopg.connect(**cls.admin,dbname='mw_agent') as c:
            c.execute('''INSERT INTO runtime.service_control(service_name,backend,active_generation,processing_enabled)
                VALUES ('agent','postgres',%s,true) ON CONFLICT(service_name) DO UPDATE SET active_generation=EXCLUDED.active_generation,processing_enabled=true''',(generation,))
        cls.config={'state_backend':'postgres','state_generation':generation,'state_cutover_at':'2026-01-01T00:00:00+00:00',
                    'agent_database_auth':'iam','database_auth':'iam','database_iam_user':cls.LOGIN,
                    'agent_database_host':'127.0.0.1','agent_database_port':5432,'agent_database_name':'mw_agent',
                    'database_host':'127.0.0.1','database_port':5432,'database_name':'loan_manager_prod',
                    'database_user':'mw_integration_agent','audit_environment':'test','code_version':'synthetic-tests'}
        from mw_integration_agent import config as agent_config, outbox
        # The lab cluster stands in for the proxy's IAM listener (5433 in production).
        cls.patches=[patch.object(module,'iam_port',return_value=cls.port) for module in (state,outbox,agent_config)]
        for item in cls.patches:
            item.start()

    @classmethod
    def tearDownClass(cls):
        for item in cls.patches:
            item.stop()

    def test_bare_login_is_denied_and_set_role_grants_the_worker(self):
        with psycopg.connect(**dict(self.admin,user=self.LOGIN),dbname='mw_agent') as bare:
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                bare.execute('SELECT count(*) FROM runtime.job_runs')
        with state.open_connection(self.config) as conn:
            self.assertEqual(conn.execute('SELECT session_user,current_user').fetchone(),(self.LOGIN,'mw_agent_worker'))
            conn.execute('SELECT count(*) FROM runtime.job_runs').fetchone()

    def test_relay_health_inspects_as_worker_and_relay(self):
        from mw_integration_agent import relay_health
        snapshot=relay_health.inspect(self.config)
        self.assertEqual(snapshot['inspection_failed'],0)

    def test_notice_acknowledgement_cli_runs_as_worker(self):
        spec=importlib.util.spec_from_file_location('notice_ack_iam',Path(__file__).parents[1]/'scripts/acknowledge-receipt-notices.py')
        ack=importlib.util.module_from_spec(spec);spec.loader.exec_module(ack)
        key=audit.digest(str(uuid.uuid4()));review=audit.digest(str(uuid.uuid4()))
        with psycopg.connect(**self.admin,dbname='mw_agent') as c:
            c.execute("INSERT INTO runtime.partner_reviews(id,job_id,proposal,state,created_at,expires_at,payment_id) VALUES (%s,%s,'{}','POSTED',1,2,'synthetic-payment')",(review,key))
            c.execute("INSERT INTO runtime.partner_notices(stream,id,event_key,partner_id,partner,subject,body,ig_status,email_status,attempts,detail) VALUES ('receipt',%s,%s,'synthetic','{}','synthetic','synthetic','UNAVAILABLE','REJECTED',3,'IG_ROUTE_OR_WINDOW_UNAVAILABLE')",(key,'review-result:'+review+':POSTED'))
        with tempfile.TemporaryDirectory() as d:
            config=Path(d)/'config.json';plan=Path(d)/'plan.json'
            config.write_text(json.dumps(self.config))
            def run(*args):
                out=io.StringIO()
                with patch('sys.argv',['acknowledge-receipt-notices.py',*args,'--config',str(config)]),contextlib.redirect_stdout(out):
                    ack.main()
                return json.loads(out.getvalue())
            observed=run('inspect','--notice-id',key)
            self.assertEqual(observed[0]['notice_id'],key)
            plan.write_text(json.dumps(observed))
            result=run('acknowledge','--plan-file',str(plan),'--operator','synthetic-operator',
                       '--reason','synthetic lab test','--authorization','synthetic lab request')
        self.assertEqual(result[0]['resolution'],'ACKNOWLEDGED_UNDELIVERED')
        with psycopg.connect(**self.admin,dbname='mw_agent') as c:
            self.assertEqual(c.execute('SELECT count(*) FROM audit.events WHERE operation_id=%s',(result[0]['operation_id'],)).fetchone()[0],1)

    def test_host_monitor_probe_sets_both_roles(self):
        spec=importlib.util.spec_from_file_location('debian_health_iam',Path(__file__).parents[2]/'project/scripts/monitoring/debian-health.py')
        health=importlib.util.module_from_spec(spec);spec.loader.exec_module(health)
        status,sample=health.database_probe(self.config)
        self.assertEqual((status,sample[0]['status']),(1,1))
