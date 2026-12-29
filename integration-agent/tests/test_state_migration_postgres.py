"""Central migration history (AGT-TEST-03, DB-AGENTDB-01): idempotent, checksum-pinned, in order.

Two disposable targets, each skipped without its variable:
- MW_AGENT_LAB_MANIFEST: the lab cluster from tests/lab/setup.sh, whose mw_agent is
  already migrated (rerun and tamper checks only).
- MW_AGENT_FRESH_PG_DSN: an empty loopback server (no agent roles or database) on a
  non-default port, e.g. "host=127.0.0.1 port=15611 user=postgres dbname=postgres".
  The suite runs database/setup/bootstrap.sql there, applies V1..Vn from nothing,
  reruns, checks the tamper/out-of-order/target refusals, then drops what it created.
"""
import hashlib
import json
import os
import re
import shutil
import tempfile
import time
import unittest
from pathlib import Path

import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict
from mw_integration_agent import state_migration
from mw_integration_agent.config import ConfigurationError

AGENT = Path(__file__).resolve().parents[1]
MIGRATIONS = AGENT / 'database/migrations'
BOOTSTRAP = AGENT / 'database/setup/bootstrap.sql'
APPROVAL = '-c mw_design.execution_approved=agent-postgresql-20260922-v1'
ROLES = ('mw_agent_owner', 'mw_agent_worker', 'mw_agent_relay', 'mw_agent_auditor', 'mw_business_audit_owner', 'mw_agent_retention', 'mw_agent_dashboard')

# The reader's query as the owner's messaging tool is told to run it: taken from the document, so the two cannot differ.
GROUP_ALERT_QUERY = re.search(r'```sql\n(SELECT id,.*?runtime\.group_chat_alerts.*?);\n```', (AGENT / 'docs/CONVERSATION_POLL.md').read_text(encoding='utf-8'),
                              re.DOTALL)[1].replace(':delivered', '%(delivered)s')


def history(conn):
    return conn.execute('SELECT version,name,sha256 FROM deployment.schema_history ORDER BY version').fetchall()


def version(path):
    return int(path.name.split('__')[0][1:])


def statements(text):
    """Top-level statements of a psql-style script, dollar-quoted bodies kept whole.

    CREATE DATABASE cannot run in a multi-statement string, so each runs alone."""
    result, current, quoted = [], [], False
    for line in text.splitlines():
        if not current and (not line.strip() or line.lstrip().startswith('--')):
            continue
        current.append(line)
        if line.count('$$') % 2:
            quoted = not quoted
        if not quoted and line.rstrip().endswith(';'):
            result.append('\n'.join(current))
            current = []
    if current or quoted:
        raise ValueError('Unterminated statement in setup script')
    return result


@unittest.skipUnless(os.environ.get('MW_AGENT_LAB_MANIFEST'), 'isolated PostgreSQL 18 lab required')
class CentralMigrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lab = json.loads(Path(os.environ['MW_AGENT_LAB_MANIFEST']).read_text(encoding='utf-8-sig'))
        if cls.lab['host'] != '127.0.0.1' or cls.lab['port'] == 5432 or 'agent-state-lab-' not in cls.lab['root']:
            raise RuntimeError('Refusing a non-laboratory target')
        cls.admin = dict(host=cls.lab['host'], port=cls.lab['port'], dbname='mw_agent', user='postgres', autocommit=True)

    def test_second_run_applies_nothing_and_keeps_history(self):
        with psycopg.connect(**self.admin) as conn:
            before = history(conn)
            result = state_migration.migrate(conn, MIGRATIONS)
            self.assertEqual(result['applied'], [])
            self.assertEqual(result['versions'], len(list(MIGRATIONS.glob('V*__*.sql'))))
            self.assertEqual(history(conn), before)
            self.assertEqual(len(before), result['versions'])

    def test_changed_applied_file_is_refused_without_touching_history(self):
        with tempfile.TemporaryDirectory() as directory:
            copy = Path(directory) / 'migrations'
            shutil.copytree(MIGRATIONS, copy)
            first = sorted(copy.glob('V1__*.sql'))[0]
            first.write_text(first.read_text(encoding='utf-8') + ' ', encoding='utf-8')
            with psycopg.connect(**self.admin) as conn:
                before = history(conn)
                with self.assertRaisesRegex(ConfigurationError, 'CENTRAL_MIGRATION_CHECKSUM_MISMATCH'):
                    state_migration.migrate(conn, copy)
                self.assertEqual(history(conn), before)


@unittest.skipUnless(os.environ.get('MW_AGENT_FRESH_PG_DSN'), 'empty disposable PostgreSQL server required')
class FreshCentralMigrationTests(unittest.TestCase):
    """V1..Vn from an empty database, twice, then refusals; leaves the server empty again."""

    @classmethod
    def setUpClass(cls):
        server = conninfo_to_dict(os.environ['MW_AGENT_FRESH_PG_DSN'])
        if server.get('host') not in ('127.0.0.1', 'localhost') or int(server.get('port') or 5432) == 5432:
            raise RuntimeError('Refusing a non-disposable target: loopback host and non-default port required')
        cls.server = {**server, 'dbname': 'postgres'}
        with psycopg.connect(**cls.server, autocommit=True) as conn:
            if conn.execute("SELECT 1 FROM pg_database WHERE datname='mw_agent'").fetchone() or \
                    conn.execute('SELECT 1 FROM pg_roles WHERE rolname=ANY(%s)', (list(ROLES),)).fetchone():
                raise RuntimeError('Refusing a server that already has the agent database or roles')
        cls.addClassCleanup(cls.drop_created)
        with psycopg.connect(**cls.server, autocommit=True, options=APPROVAL) as conn:
            for statement in statements(BOOTSTRAP.read_text(encoding='utf-8')):
                conn.execute(statement)
        cls.agent = {**server, 'dbname': 'mw_agent', 'autocommit': True}
        cls.files = sorted(MIGRATIONS.glob('V*__*.sql'), key=version)
        with psycopg.connect(**cls.agent) as conn:
            cls.first = state_migration.migrate(conn, MIGRATIONS)
            cls.after_first = history(conn)
            cls.second = state_migration.migrate(conn, MIGRATIONS)
            cls.after_second = history(conn)

    @classmethod
    def drop_created(cls):
        with psycopg.connect(**cls.server, autocommit=True) as conn:
            conn.execute('DROP DATABASE IF EXISTS mw_agent WITH (FORCE)')
            for role in ROLES:
                conn.execute(sql.SQL('DROP ROLE IF EXISTS {}').format(sql.Identifier(role)))

    def test_first_run_applies_every_version_in_order_with_pinned_hashes(self):
        names = [p.name for p in self.files]
        self.assertEqual(names[:11], ['V1__audit_and_control.sql', 'V2__runtime_compatibility.sql',
                                     'V3__job_ownership.sql', 'V4__receipt_evidence.sql', 'V5__audit_retention_identity.sql',
                                     'V6__service_heartbeats.sql', 'V7__notice_accepted_at.sql', 'V8__conversation_messages.sql',
                                     'V9__recent_question_usage.sql', 'V10__recent_question_usage_match.sql',
                                     'V11__drop_conversation_journal.sql'])
        self.assertEqual(self.first, {'applied': names, 'versions': len(names)})
        expected = [(version(p), p.name, hashlib.sha256(p.read_text(encoding='utf-8').encode()).hexdigest()) for p in self.files]
        self.assertEqual([tuple(row) for row in self.after_first], expected)

    def test_second_run_applies_nothing(self):
        self.assertEqual(self.second, {'applied': [], 'versions': len(self.files)})
        self.assertEqual(self.after_second, self.after_first)

    def test_tampered_copy_is_refused_without_touching_history(self):
        with tempfile.TemporaryDirectory() as directory:
            copy = Path(directory) / 'migrations'
            shutil.copytree(MIGRATIONS, copy)
            target = copy / self.files[-1].name
            target.write_text(target.read_text(encoding='utf-8') + '\n-- synthetic tamper\n', encoding='utf-8')
            with psycopg.connect(**self.agent) as conn:
                with self.assertRaisesRegex(ConfigurationError, 'CENTRAL_MIGRATION_CHECKSUM_MISMATCH'):
                    state_migration.migrate(conn, copy)
                self.assertEqual(history(conn), self.after_first)

    def test_unapplied_lower_version_is_refused_and_not_executed(self):
        with tempfile.TemporaryDirectory() as directory:
            copy = Path(directory) / 'migrations'
            shutil.copytree(MIGRATIONS, copy)
            (copy / 'V0__synthetic_out_of_order.sql').write_text(
                'CREATE TABLE runtime.synthetic_out_of_order(id integer);\n', encoding='utf-8')
            with psycopg.connect(**self.agent) as conn:
                with self.assertRaisesRegex(ConfigurationError, 'CENTRAL_MIGRATION_OUT_OF_ORDER'):
                    state_migration.migrate(conn, copy)
                self.assertEqual(history(conn), self.after_first)
                self.assertIsNone(conn.execute("SELECT to_regclass('runtime.synthetic_out_of_order')").fetchone()[0])

    def test_wrong_database_is_refused(self):
        with psycopg.connect(**self.server, autocommit=True) as conn:
            with self.assertRaisesRegex(ConfigurationError, 'WRONG_CENTRAL_MIGRATION_TARGET'):
                state_migration.migrate(conn, MIGRATIONS)

    def test_v6_heartbeat_table_and_grants(self):
        with psycopg.connect(**self.agent) as conn:
            grants = conn.execute('''SELECT grantee,string_agg(privilege_type,',' ORDER BY privilege_type) FROM information_schema.role_table_grants
                WHERE table_schema='runtime' AND table_name='service_heartbeats' AND grantee<>'mw_agent_owner' GROUP BY grantee ORDER BY grantee''').fetchall()
            self.assertEqual(grants, [('mw_agent_auditor', 'SELECT'), ('mw_agent_retention', 'SELECT'), ('mw_agent_worker', 'INSERT,SELECT,UPDATE')])
            self.assertEqual(conn.execute("SELECT count(*) FROM pg_trigger WHERE tgrelid='runtime.service_heartbeats'::regclass AND NOT tgisinternal").fetchone()[0], 0)

    def test_v11_head_has_no_conversation_journal(self):
        with psycopg.connect(**self.agent) as conn:
            assert_conversation_journal_dropped(self, conn)

    def test_v12_group_chat_summary_state_table_and_grants(self):
        # R146: a marker and retry record beside the poll tables; worker read/insert/update, auditor read, no text columns.
        self.assertEqual([p.name for p in self.files][11], 'V12__group_chat_summary_state.sql')
        with psycopg.connect(**self.agent) as conn:
            grants = conn.execute('''SELECT grantee,string_agg(privilege_type,',' ORDER BY privilege_type) FROM information_schema.role_table_grants
                WHERE table_schema='runtime' AND table_name='group_chat_summary_state' AND grantee<>'mw_agent_owner' GROUP BY grantee ORDER BY grantee''').fetchall()
            self.assertEqual(grants, [('mw_agent_auditor', 'SELECT'), ('mw_agent_worker', 'INSERT,SELECT,UPDATE')])
            columns = conn.execute('''SELECT column_name,data_type,is_nullable FROM information_schema.columns
                WHERE table_schema='runtime' AND table_name='group_chat_summary_state' ORDER BY ordinal_position''').fetchall()
            self.assertEqual(columns, [('conversation_id', 'text', 'NO'), ('changed_at', 'double precision', 'YES'), ('last_text_at', 'double precision', 'YES'),
                                       ('subjects_sha256', 'text', 'YES'), ('summarised_source_sha256', 'text', 'YES'), ('summarised_at', 'double precision', 'YES'),
                                       ('attempts', 'integer', 'NO'), ('next_attempt_at', 'double precision', 'NO'), ('last_error', 'text', 'YES'),
                                       ('member_borrower_ids', 'text', 'NO')])  # the last one is V13 (R152)
            self.assertEqual(conn.execute("SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='runtime.group_chat_summary_state'::regclass").fetchone()[0], 'mw_agent_owner')
            self.assertEqual(conn.execute("SELECT count(*) FROM pg_trigger WHERE tgrelid='runtime.group_chat_summary_state'::regclass AND NOT tgisinternal").fetchone()[0], 0)

    def test_v13_member_borrower_ids_column(self):
        # R152: borrower ids seen in each group; a JSON array as text, '[]' by default; grants are the table's (V12).
        self.assertEqual([p.name for p in self.files][12], 'V13__group_chat_summary_members.sql')
        with psycopg.connect(**self.agent) as conn:
            column = conn.execute('''SELECT data_type,is_nullable,column_default FROM information_schema.columns
                WHERE table_schema='runtime' AND table_name='group_chat_summary_state' AND column_name='member_borrower_ids' ''').fetchone()
            self.assertEqual(column, ('text', 'NO', "'[]'::text"))
            grants = conn.execute('''SELECT grantee,string_agg(privilege_type,',' ORDER BY privilege_type) FROM information_schema.role_table_grants
                WHERE table_schema='runtime' AND table_name='group_chat_summary_state' AND grantee<>'mw_agent_owner' GROUP BY grantee ORDER BY grantee''').fetchall()
            self.assertEqual(grants, [('mw_agent_auditor', 'SELECT'), ('mw_agent_worker', 'INSERT,SELECT,UPDATE')])
            self.assertEqual(conn.execute('''SELECT count(*) FROM information_schema.column_privileges WHERE table_schema='runtime'
                AND table_name='group_chat_summary_state' AND column_name='member_borrower_ids' AND grantee NOT IN ('mw_agent_owner','mw_agent_worker','mw_agent_auditor')''').fetchone()[0], 0)

    def test_v14_audit_event_kind_index(self):
        # Owner request of 18 November 2026: the collector's acknowledged-notice lookup by event_kind uses an index.
        self.assertEqual([p.name for p in self.files][13], 'V14__audit_event_kind_index.sql')
        with psycopg.connect(**self.agent) as conn:
            self.assertEqual(conn.execute("SELECT indexdef FROM pg_indexes WHERE schemaname='audit' AND indexname='events_kind_idx'").fetchone()[0],
                             'CREATE INDEX events_kind_idx ON audit.events USING btree (event_kind)')
            self.assertEqual(conn.execute("SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='audit.events_kind_idx'::regclass").fetchone()[0], 'mw_agent_owner')
            with conn.transaction():
                conn.execute('SET LOCAL enable_seqscan=off')
                plan = '\n'.join(r[0] for r in conn.execute("EXPLAIN SELECT payload->>'notice_id' FROM audit.events WHERE event_kind='optional_notification_acknowledged'"))
            self.assertIn('events_kind_idx', plan)
            # Grants and the append-only triggers of V1 are unchanged.
            grants = conn.execute('''SELECT grantee,string_agg(privilege_type,',' ORDER BY privilege_type) FROM information_schema.role_table_grants
                WHERE table_schema='audit' AND table_name='events' AND grantee<>'mw_agent_owner' GROUP BY grantee ORDER BY grantee''').fetchall()
            self.assertIn(('mw_agent_worker', 'INSERT,SELECT'), grants)
            self.assertEqual(conn.execute("SELECT count(*) FROM pg_trigger WHERE tgrelid='audit.events'::regclass AND tgname='events_append_only'").fetchone()[0], 1)

    def test_v15_receipt_ftr_daily(self):
        # R177 D: daily first-time-right counts per Bangkok day; the dashboard role may call only the function.
        self.assertEqual([p.name for p in self.files][14], 'V15__receipt_ftr_daily.sql')
        check_receipt_ftr_daily(self, self.agent, self.server)

    def test_v16_dashboard_receipt_origin_reads(self):
        # R212: the owner's messaging tool reads slip origin through the Grafana login (a dashboard member).
        self.assertEqual([p.name for p in self.files][15], 'V16__dashboard_receipt_origin_reads.sql')
        check_dashboard_receipt_origin_reads(self, self.agent, self.server)

    def test_v17_receipt_stage_times(self):
        # R242: seconds per stage of each posted slip of the last 8 Bangkok days; the dashboard role may call only the function.
        self.assertEqual([p.name for p in self.files][16], 'V17__receipt_stage_times.sql')
        check_receipt_stage_times(self, self.agent, self.server)

    def test_v18_group_chat_alerts(self):
        # Group alerts: the worker adds, the owner's messaging tool reads through the Grafana login, 14 days are kept.
        self.assertEqual([p.name for p in self.files][17:], ['V18__group_chat_alerts.sql'])
        check_group_chat_alerts(self, self.agent, self.server)


def check_receipt_ftr_daily(case, agent, server):
    """V15: one outcome per job (first rule wins), excluded jobs and in-progress ones outside the %, NULL % on a day of
    excluded jobs only, Bangkok day boundaries, SECURITY DEFINER with EXECUTE and CONNECT for mw_agent_dashboard only."""
    from datetime import UTC, datetime
    day1 = datetime(2026, 11, 9, 17, tzinfo=UTC).timestamp()  # 10 Nov 2026 00:00 Bangkok
    auto, frozen = 'OWNER_AUTHORIZED_AUTO_PAYMENT', '781769e1c5e43ce6aadcc3e7010407c3d8835da5b4b80386104b40db53e76bcd'
    # (job id, job status, seconds after day 1 00:00 Bangkok, review state or None, review detail)
    jobs = [('ftr-auto1', 'REVIEW_REQUESTED', 600, 'POSTED', auto), ('ftr-auto2', 'REVIEW_REQUESTED', 700, 'POSTED', auto + ':FACTS_CHANGED_SAME_OUTCOME'),
            ('ftr-late', 'REVIEW_REQUESTED', 86340, 'POSTED', auto),                                    # 23:59 day 1
            ('ftr-super', 'REVIEW_REQUESTED', 800, 'POSTED', auto), ('ftr-recon', 'REVIEW_REQUESTED', 900, 'POSTED', auto),
            ('ftr-rev', 'REVIEW_REQUESTED', 1000, 'POSTED', ''),
            ('ftr-man', 'REVIEW_REQUESTED', 1100, 'MANUAL_REQUIRED', ''), ('ftr-stale', 'REVIEW_REQUESTED', 1200, 'STALE', 'PROPOSAL_FACTS_CHANGED'),
            ('ftr-exp', 'REVIEW_REQUESTED', 1300, 'EXPIRED', ''),
            ('ftr-rej', 'REVIEW_REQUESTED', 1400, 'REJECTED', ''), ('ftr-pend', 'REVIEW_REQUESTED', 1500, 'PENDING', ''),
            ('ftr-hold', 'REVIEW', 1600, None, ''), ('ftr-dismissed', 'REJECTED', 1650, None, ''),
            ('ftr-appr', 'REVIEW_REQUESTED', 1700, 'APPROVED', auto), ('ftr-new', 'PENDING', 1800, None, ''),
            ('ftr-unknown', 'REVIEW_REQUESTED', 1850, 'UNKNOWN', ''),
            ('ftr-ign', 'IGNORED', 1900, None, ''), ('ftr-dup', 'DUPLICATE', 2000, None, ''), ('ftr-out', 'IGNORED', 2050, None, ''),
            (frozen, 'REVIEW_REQUESTED', 2100, 'REJECTED', ''),                                          # a frozen outgoing slip
            ('ftr-early', 'REVIEW_REQUESTED', 86460, 'POSTED', auto),                                    # 00:01 day 2
            ('ftr-only-excluded', 'IGNORED', 2 * 86400 + 60, None, '')]                                  # day 3
    login = 'mw_dashboard_ftr_lab_login'
    with psycopg.connect(**agent) as conn:
        def cleanup():
            with psycopg.connect(**agent) as c:
                ids = [j[0] for j in jobs]
                c.execute('DELETE FROM runtime.partner_reviews WHERE job_id = ANY(%s) OR job_id = %s', (ids, 'ftr-super:superseded:r0'))
                c.execute('DELETE FROM runtime.receipt_reconsiderations WHERE job_id = ANY(%s)', (ids,))
                c.execute('DELETE FROM runtime.receipt_jobs WHERE id = ANY(%s)', (ids,))
            with psycopg.connect(**server, autocommit=True) as c:
                c.execute('DROP ROLE IF EXISTS ' + login)
        case.addCleanup(cleanup)
        for job_id, status, offset, state, detail in jobs:
            conn.execute("INSERT INTO runtime.receipt_jobs(id,message_id,sender_id,url,status,detail,created_at) VALUES (%s,%s,'s','',%s,'',%s)",
                         (job_id, 'm-' + job_id, status, day1 + offset))
            if state:
                conn.execute("INSERT INTO runtime.partner_reviews(id,job_id,proposal,state,created_at,expires_at,detail) VALUES (%s,%s,'{}',%s,0,0,%s)",
                             ('r-' + job_id, job_id, state, detail))
        conn.execute("UPDATE runtime.receipt_jobs SET detail='OUTGOING_TRANSFER' WHERE id='ftr-out'")
        conn.execute("INSERT INTO runtime.partner_reviews(id,job_id,proposal,state,created_at,expires_at) VALUES ('r0','ftr-super:superseded:r0','{}','SUPERSEDED',0,0)")
        conn.execute("INSERT INTO runtime.receipt_reconsiderations(job_id,created_at,previous) VALUES ('ftr-recon',0,'{}')")
        conn.execute('CREATE ROLE ' + login + ' LOGIN')
        conn.execute('GRANT mw_agent_dashboard TO ' + login)
        definition = conn.execute("""SELECT p.prosecdef, p.provolatile, pg_get_userbyid(p.proowner), p.proconfig FROM pg_proc p
            WHERE p.oid = 'monitoring.receipt_ftr_daily_v1()'::regprocedure""").fetchone()
        case.assertEqual(tuple(definition), (True, 's', 'mw_agent_owner', ['search_path=pg_catalog, pg_temp']))
        case.assertFalse(conn.execute("SELECT has_function_privilege('public', 'monitoring.receipt_ftr_daily_v1()', 'EXECUTE')").fetchone()[0])
        case.assertFalse(conn.execute("SELECT has_schema_privilege('public', 'monitoring', 'USAGE')").fetchone()[0])
    with psycopg.connect(**{**agent, 'user': login}) as conn:
        rows = [tuple(r) for r in conn.execute('SELECT day::text, auto_first_pass, after_review, manual_in_app, rejected_or_held, in_progress, '
                                               'genuine, ftr_percent FROM monitoring.receipt_ftr_daily_v1()')]
        from decimal import Decimal
        case.assertEqual(rows, [('2026-11-10', 3, 3, 3, 4, 3, 13, Decimal('23.1')), ('2026-11-11', 1, 0, 0, 0, 0, 1, Decimal('100.0')),
                                ('2026-11-12', 0, 0, 0, 0, 0, 0, None)])
        # The role's own mw_agent settings (bootstrap.sql); the live Grafana login gets the same two.
        settings = conn.execute("""SELECT s.setconfig FROM pg_db_role_setting s JOIN pg_roles r ON r.oid=s.setrole
            JOIN pg_database d ON d.oid=s.setdatabase WHERE r.rolname='mw_agent_dashboard' AND d.datname='mw_agent'""").fetchone()[0]
        case.assertEqual(sorted(settings), ['default_transaction_read_only=on', 'statement_timeout=10s'])
        # V16 (R212) lets the dashboard read receipt_jobs and partner_reviews (check_dashboard_receipt_origin_reads); every
        # other runtime table stays closed to it.
        for table in ('runtime.receipt_reconsiderations', 'runtime.partner_notices', 'runtime.ingress_messages'):
            with case.subTest(table=table), case.assertRaises(psycopg.errors.InsufficientPrivilege):
                conn.execute('SELECT 1 FROM ' + table + ' LIMIT 1')


def check_dashboard_receipt_origin_reads(case, agent, server):
    """V16: a login through mw_agent_dashboard (as the Grafana login mw_grafana_reader) reads the three slip-origin tables,
    joins a posted review to its poll outcome, cannot write to them and reads no other runtime table."""
    login = 'mw_v16_dashboard_probe'
    with psycopg.connect(**{**agent, 'autocommit': True}) as conn:
        def cleanup():
            with psycopg.connect(**{**agent, 'autocommit': True}) as c:
                c.execute("DELETE FROM runtime.partner_reviews WHERE id='v16-review'")
                c.execute("DELETE FROM runtime.receipt_jobs WHERE id='v16-job'")
                c.execute("DELETE FROM runtime.conversation_poll_messages WHERE message_id='v16-message'")
            with psycopg.connect(**server, autocommit=True) as c:
                c.execute('DROP ROLE IF EXISTS ' + login)
        case.addCleanup(cleanup)
        conn.execute("INSERT INTO runtime.receipt_jobs(id,message_id,sender_id,url,status,detail,created_at,source) "
                     "VALUES ('v16-job','v16-message','s','','REVIEW_REQUESTED','',0,'{\"kind\":\"poll\"}')")
        conn.execute("INSERT INTO runtime.partner_reviews(id,job_id,proposal,state,created_at,expires_at) VALUES ('v16-review','v16-job','{}','POSTED',0,0)")
        conn.execute("INSERT INTO runtime.conversation_poll_messages(message_id,conversation_id,event_time,captured_at,outcome) "
                     "VALUES ('v16-message','v16-group',0,0,'BORROWER')")
        conn.execute('CREATE ROLE ' + login + ' LOGIN')
        conn.execute('GRANT mw_agent_dashboard TO ' + login)
        grants = conn.execute("""SELECT table_name,string_agg(privilege_type,',' ORDER BY privilege_type) FROM information_schema.role_table_grants
            WHERE table_schema='runtime' AND grantee='mw_agent_dashboard' GROUP BY table_name ORDER BY table_name""").fetchall()
        case.assertEqual(grants, [('conversation_poll_messages', 'SELECT'), ('partner_reviews', 'SELECT'), ('receipt_jobs', 'SELECT')])
    with psycopg.connect(**{**agent, 'user': login, 'autocommit': False}) as conn:
        row = conn.execute("""SELECT r.state, j.source::json->>'kind', m.outcome FROM runtime.partner_reviews r
            JOIN runtime.receipt_jobs j ON j.id=r.job_id LEFT JOIN runtime.conversation_poll_messages m ON m.message_id=j.message_id
            WHERE r.id='v16-review'""").fetchone()
        case.assertEqual(tuple(row), ('POSTED', 'poll', 'BORROWER'))
        conn.rollback()
        for statement in ("UPDATE runtime.partner_reviews SET state='REJECTED' WHERE id='v16-review'",
                          "DELETE FROM runtime.receipt_jobs WHERE id='v16-job'"):
            with case.subTest(statement=statement), case.assertRaises((psycopg.errors.InsufficientPrivilege, psycopg.errors.ReadOnlySqlTransaction)):
                conn.execute(statement)
            conn.rollback()
        for table in ('runtime.receipt_reconsiderations', 'runtime.partner_notices', 'runtime.receipt_payment_links'):
            with case.subTest(table=table), case.assertRaises(psycopg.errors.InsufficientPrivilege):
                conn.execute('SELECT 1 FROM ' + table + ' LIMIT 1')
            conn.rollback()


def check_group_chat_alerts(case, agent, server):
    """V18: the worker inserts and reads but never updates or deletes; a login through mw_agent_dashboard reads every column
    but alert_key; the purge removes only rows older than 14 days and only the worker may call it; bad rows are refused."""
    login = 'mw_v18_dashboard_probe'
    row = dict(alert_key='a' * 64, conversation_key='b' * 32, created_at=time.time(), last_message_at=0.0, borrowers='["Anan Invented"]',
               category='promise', alert='**Anan Invented** — 23:24 Bangkok: Anan Invented promises ฿1,200 on 14 Nov. Awareness only.', need='awareness')
    insert = 'INSERT INTO runtime.group_chat_alerts(' + ','.join(row) + ') VALUES (' + ','.join(f'%({name})s' for name in row) + ')'

    def cleanup():
        with psycopg.connect(**{**agent, 'autocommit': True}) as c:
            c.execute('TRUNCATE runtime.group_chat_alerts')
            c.execute('DROP OWNED BY ' + login)
        with psycopg.connect(**server, autocommit=True) as c:
            c.execute('DROP ROLE IF EXISTS ' + login)
    with psycopg.connect(**{**agent, 'autocommit': True}) as conn:
        conn.execute('CREATE ROLE ' + login + ' LOGIN')
        case.addCleanup(cleanup)
        conn.execute('GRANT mw_agent_dashboard TO ' + login)
        grants = conn.execute("""SELECT grantee,string_agg(privilege_type,',' ORDER BY privilege_type) FROM information_schema.role_table_grants
            WHERE table_schema='runtime' AND table_name='group_chat_alerts' AND grantee<>'mw_agent_owner' GROUP BY grantee ORDER BY grantee""").fetchall()
        case.assertEqual(grants, [('mw_agent_auditor', 'SELECT'), ('mw_agent_worker', 'INSERT,SELECT')])
        case.assertEqual([r[0] for r in conn.execute("""SELECT r FROM unnest(ARRAY['mw_agent_worker','mw_agent_relay','mw_agent_auditor','mw_agent_dashboard']) r
            WHERE has_function_privilege(r, 'runtime.purge_group_chat_alerts()', 'EXECUTE')""")], ['mw_agent_worker'])
        conn.execute('SET ROLE mw_agent_worker')
        conn.execute(insert, row)
        for age, key in ((14 * 86400 + 60, 'c'), (14 * 86400 - 60, 'd')):
            conn.execute(insert, {**row, 'alert_key': key * 64, 'created_at': row['created_at'] - age})
        for change in ({}, {'alert_key': 'x'}, {'alert_key': 'e' * 64, 'category': 'other'}, {'alert_key': 'e' * 64, 'need': 'none'}, {'alert_key': 'e' * 64, 'alert': ' '},
                       {'alert_key': 'e' * 64, 'alert': 'two\nlines'}, {'alert_key': 'e' * 64, 'alert': 'x' * 1001}, {'alert_key': 'e' * 64, 'borrowers': '{}'},
                       {'alert_key': 'e' * 64, 'conversation_key': 'g1'}):
            with case.subTest(change=change), case.assertRaises(psycopg.IntegrityError):
                conn.execute(insert, {**row, **change})
        for statement in ("UPDATE runtime.group_chat_alerts SET alert='x'", 'DELETE FROM runtime.group_chat_alerts'):
            with case.subTest(statement=statement), case.assertRaises(psycopg.errors.InsufficientPrivilege):
                conn.execute(statement)
        case.assertEqual(conn.execute('SELECT runtime.purge_group_chat_alerts()').fetchone()[0], 1)
        case.assertEqual([r[0][0] for r in conn.execute('SELECT alert_key FROM runtime.group_chat_alerts ORDER BY id')], ['a', 'd'])
    with psycopg.connect(**{**agent, 'user': login, 'autocommit': True}) as conn:
        read = conn.execute(GROUP_ALERT_QUERY, {'delivered': 0}).fetchall()
        case.assertEqual([(r[3], r[4], r[6]) for r in read], [(['Anan Invented'], 'promise', 'awareness')] * 2)
        case.assertEqual(conn.execute(GROUP_ALERT_QUERY, {'delivered': read[-1][0]}).fetchall(), [])
        for statement in ('SELECT alert_key FROM runtime.group_chat_alerts', 'SELECT runtime.purge_group_chat_alerts()',
                          'SELECT 1 FROM runtime.group_chat_summary_state', 'DELETE FROM runtime.group_chat_alerts'):
            with case.subTest(statement=statement), case.assertRaises((psycopg.errors.InsufficientPrivilege, psycopg.errors.ReadOnlySqlTransaction)):
                conn.execute(statement)


def check_receipt_stage_times(case, agent, server):
    """V17: one row per POSTED slip of the last 8 Bangkok days; the reading by the plan's jobId, else by time; NULL for an
    end that is not known, never negative; SECURITY DEFINER with EXECUTE for mw_agent_dashboard only."""
    import uuid
    from datetime import UTC, datetime, timedelta
    from zoneinfo import ZoneInfo
    midnight = datetime.now(ZoneInfo('Asia/Bangkok')).replace(hour=0, minute=0, second=0, microsecond=0)
    today = midnight.timestamp() + 0.4                      # fractions never show: whole seconds are cut first
    auto, login, prefix = 'OWNER_AUTHORIZED_AUTO_PAYMENT', 'mw_dashboard_stage_lab_login', 'stage-'
    with psycopg.connect(**agent) as conn:
        def cleanup():
            # The audit rows stay: audit.operations and audit.events are append-only (V1).
            with psycopg.connect(**agent) as c:
                c.execute("DELETE FROM runtime.partner_reviews WHERE id LIKE 'r-stage-%'")
                c.execute("DELETE FROM runtime.receipt_jobs WHERE id LIKE 'stage-%'")
                c.execute("DELETE FROM runtime.conversation_poll_messages WHERE message_id LIKE '%stage-%'")
                c.execute("DELETE FROM runtime.ingress_messages WHERE message_id LIKE '%stage-%'")
            with psycopg.connect(**server, autocommit=True) as c:
                c.execute('DROP ROLE IF EXISTS ' + login)
        case.addCleanup(cleanup)
        run = uuid.uuid4().hex

        def slip(name, sent, created, reviewed, source='group', state='POSTED', detail=auto):
            job = prefix + name
            conn.execute("INSERT INTO runtime.receipt_jobs(id,message_id,sender_id,url,status,detail,created_at) VALUES (%s,%s,'s','','REVIEW_REQUESTED','',%s)",
                         (job, 'm-' + job, created))
            conn.execute("INSERT INTO runtime.partner_reviews(id,job_id,proposal,state,created_at,expires_at,detail) VALUES (%s,%s,'{}',%s,%s,0,%s)",
                         ('r-' + job, job, state, reviewed, detail))
            if source == 'group':
                message('m-' + job, 'g-' + name, sent, 'BORROWER')
            elif source == 'direct':
                conn.execute("INSERT INTO runtime.ingress_messages(message_id,sender_id,event_timestamp,text,captured_at,status) VALUES (%s,'s',%s,'',%s,'CAPTURED_NO_PROCESSING')",
                             ('m-' + job, sent, created))

        def message(key, group, at, outcome):
            conn.execute('INSERT INTO runtime.conversation_poll_messages(message_id,conversation_id,event_time,captured_at,outcome) VALUES (%s,%s,%s,%s,%s)',
                         (key, group, at, at, outcome))

        def operation(service, plan, events):
            op, first = uuid.uuid4(), events[0][1]
            conn.execute("""INSERT INTO audit.operations(operation_id,service_name,idempotency_key,environment,action,actor_kind,plan,plan_sha256,
                code_version,policy_version,process_generation,created_at) VALUES (%s,%s,%s,'test','PROCESS','system',%s::jsonb,%s,'t','t',%s,%s)""",
                         (op, service, 'stage:' + run + ':' + str(op), json.dumps(plan), '0' * 64, op, datetime.fromtimestamp(first, UTC)))
            for seq, (kind, at) in enumerate(events, 1):
                conn.execute("""INSERT INTO audit.events(event_id,operation_id,operation_seq,event_kind,route,occurred_at,payload_sha256)
                    VALUES (%s,%s,%s,%s,'internal',%s,%s)""", (uuid.uuid4(), op, seq, kind, datetime.fromtimestamp(at, UTC), '0' * 64))

        def reading(started, finished, job=None, end='completed'):
            operation('receipt_image_extraction', {'provider': 'claude', **({'jobId': prefix + job} if job else {})},
                      [('requested', started), (end, finished)])

        def payment(name, started, *ends):
            operation('receipt_payment', {'reviewId': 'r-' + prefix + name}, [('dispatch_started', started), *ends])

        t = today + 3600
        # Automatic group slip matched by jobId: a failed first reading and its fallback are one stretch; the other slip's
        # reading in between is not its own. Our reply 60 s after the payment; an earlier one and a borrower's do not count.
        slip('a', t, t + 20, t + 60)
        reading(t + 32, t + 40, 'a', 'failed'), reading(t + 41, t + 45, 'a'), reading(t + 22, t + 30, 'b')
        payment('a', t + 61, ('provider_accepted', t + 63), ('result_observed', t + 64))
        for key, at, outcome in (('early', t + 50, 'IGNORED'), ('theirs', t + 70, 'BORROWER'), ('ours', t + 124, 'IGNORED'), ('later', t + 200, 'IGNORED')):
            message(key + '-stage-a', 'g-a', at, outcome)
        # Direct slip a person approved; no group, so no acknowledgement.
        slip('b', t + 5, t + 21, t + 70, 'direct', detail='')
        payment('b', t + 900, ('provider_accepted', t + 902))
        # No jobId: by time, only readings without one and inside job to review; the payment confirmed by a status check; the
        # group's next message of ours is later than 30 minutes.
        u = today + 7200
        slip('c', u + 9, u + 5, u + 40)                     # the job before the message's own time: never negative
        reading(u + 10, u + 13), reading(u + 41, u + 44), reading(u + 1, u + 3)
        payment('c', u + 41, ('unknown', u + 42), ('dispatch_reconciled', u + 100))
        message('late-stage-c', 'g-c', u + 100 + 1801, 'IGNORED')
        # Nothing known but the job; 7 days ago at 00:00 Bangkok is in, the second before is out; not posted is out.
        first = (midnight - timedelta(days=7)).timestamp()
        slip('old', None, first, first + 9, None)
        slip('older', None, first - 1, first + 9, None)
        slip('pending', u, u, u + 5, state='PENDING', detail='')
        conn.execute('CREATE ROLE ' + login + ' LOGIN')
        conn.execute('GRANT mw_agent_dashboard TO ' + login)
        definition = conn.execute("""SELECT p.prosecdef, p.provolatile, pg_get_userbyid(p.proowner), p.proconfig FROM pg_proc p
            WHERE p.oid = 'monitoring.receipt_stage_times_v1()'::regprocedure""").fetchone()
        case.assertEqual(tuple(definition), (True, 's', 'mw_agent_owner', ['search_path=pg_catalog, pg_temp']))
        case.assertFalse(conn.execute("SELECT has_function_privilege('public', 'monitoring.receipt_stage_times_v1()', 'EXECUTE')").fetchone()[0])
    with psycopg.connect(**{**agent, 'user': login}) as conn:
        cursor = conn.execute('SELECT * FROM monitoring.receipt_stage_times_v1()')
        case.assertEqual([c.name for c in cursor.description], ['day', 'sent_at', 'source', 'automatic', 'noticed_seconds', 'waiting_seconds',
                                                                'reading_seconds', 'posting_seconds', 'acknowledged_seconds'])
        rows = [tuple(r) for r in cursor]
        now, week = midnight.date(), midnight.date() - timedelta(days=7)
        case.assertEqual([(r[0], *r[2:]) for r in rows],
                         [(week, 'direct', True, None, None, None, None, None),
                          (now, 'group', True, 20, 12, 13, 19, 60),
                          (now, 'direct', False, 16, 1, 8, 872, None),
                          (now, 'group', True, 0, 5, 3, 87, None)])
        case.assertEqual([r[1] and round(r[1].timestamp() - today, 3) for r in rows], [None, 3600, 3605, 7209])
        for table in ('audit.operations', 'audit.events', 'runtime.ingress_messages'):
            with case.subTest(table=table), case.assertRaises(psycopg.errors.InsufficientPrivilege):
                conn.execute('SELECT 1 FROM ' + table + ' LIMIT 1')
            conn.rollback()


@unittest.skipUnless(os.environ.get('MW_AGENT_FRESH_PG_DSN'), 'empty disposable PostgreSQL server required')
class IncrementalV13Tests(unittest.TestCase):
    """V13 on a server already at V12 (the production path): V13 (then V14 to V18) applies, existing rows get '[]', nothing else moves."""

    def test_v13_applies_on_top_of_v12_and_existing_rows_get_an_empty_list(self):
        server = {**conninfo_to_dict(os.environ['MW_AGENT_FRESH_PG_DSN']), 'dbname': 'postgres'}
        if server.get('host') not in ('127.0.0.1', 'localhost') or int(server.get('port') or 5432) == 5432:
            raise RuntimeError('Refusing a non-disposable target: loopback host and non-default port required')
        with psycopg.connect(**server, autocommit=True) as conn:
            if conn.execute("SELECT 1 FROM pg_database WHERE datname='mw_agent'").fetchone() or \
                    conn.execute('SELECT 1 FROM pg_roles WHERE rolname=ANY(%s)', (list(ROLES),)).fetchone():
                raise RuntimeError('Refusing a server that already has the agent database or roles')

        def drop_created():
            with psycopg.connect(**server, autocommit=True) as conn:
                conn.execute('DROP DATABASE IF EXISTS mw_agent WITH (FORCE)')
                for role in ROLES:
                    conn.execute(sql.SQL('DROP ROLE IF EXISTS {}').format(sql.Identifier(role)))
        self.addCleanup(drop_created)
        with psycopg.connect(**server, autocommit=True, options=APPROVAL) as conn:
            for statement in statements(BOOTSTRAP.read_text(encoding='utf-8')):
                conn.execute(statement)
        with tempfile.TemporaryDirectory(prefix='mw-agent-v12-') as directory, \
                psycopg.connect(**{**server, 'dbname': 'mw_agent'}, autocommit=True) as conn:
            for path in sorted(MIGRATIONS.glob('V*__*.sql')):
                if version(path) <= 12:
                    (Path(directory) / path.name).write_bytes(path.read_bytes())
            self.assertEqual(state_migration.migrate(conn, directory)['applied'][-1], 'V12__group_chat_summary_state.sql')
            digest = 'a' * 64
            conn.execute("INSERT INTO runtime.group_chat_summary_state(conversation_id,changed_at,last_text_at,subjects_sha256,attempts,next_attempt_at,last_error) "
                         "VALUES ('group-waiting',100,90,%s,2,700,'MODEL_TIMEOUT'),('group-idle',NULL,50,%s,0,0,NULL)", (digest, digest))
            before = conn.execute('SELECT conversation_id,changed_at,last_text_at,subjects_sha256,summarised_source_sha256,summarised_at,attempts,next_attempt_at,last_error '
                                  'FROM runtime.group_chat_summary_state ORDER BY conversation_id').fetchall()
            self.assertEqual(state_migration.migrate(conn, MIGRATIONS)['applied'], ['V13__group_chat_summary_members.sql', 'V14__audit_event_kind_index.sql', 'V15__receipt_ftr_daily.sql', 'V16__dashboard_receipt_origin_reads.sql', 'V17__receipt_stage_times.sql', 'V18__group_chat_alerts.sql'])
            self.assertEqual(state_migration.migrate(conn, MIGRATIONS)['applied'], [])
            self.assertEqual(conn.execute('SELECT conversation_id,member_borrower_ids FROM runtime.group_chat_summary_state ORDER BY conversation_id').fetchall(),
                             [('group-idle', '[]'), ('group-waiting', '[]')])
            self.assertEqual(conn.execute('SELECT conversation_id,changed_at,last_text_at,subjects_sha256,summarised_source_sha256,summarised_at,attempts,next_attempt_at,last_error '
                                          'FROM runtime.group_chat_summary_state ORDER BY conversation_id').fetchall(), before)
            conn.execute("INSERT INTO runtime.group_chat_summary_state(conversation_id) VALUES ('group-new')")
            self.assertEqual(conn.execute("SELECT member_borrower_ids FROM runtime.group_chat_summary_state WHERE conversation_id='group-new'").fetchone()[0], '[]')
            conn.execute("UPDATE runtime.group_chat_summary_state SET member_borrower_ids=%s WHERE conversation_id='group-new'", ('["B-A","B-X"]',))
            # A JSON array only: an object, a scalar, text that is not JSON and NULL are refused.
            for value in ('{}', '"B-A"', '7', 'null', 'B-A', '', ' []', None, '[' + '"x",' * 5000 + '"x"]'):
                with self.subTest(value=(value or 'NULL')[:20]), self.assertRaises((psycopg.errors.CheckViolation, psycopg.errors.InvalidTextRepresentation, psycopg.errors.NotNullViolation)):
                    conn.execute("UPDATE runtime.group_chat_summary_state SET member_borrower_ids=%s WHERE conversation_id='group-new'", (value,))
            self.assertEqual(conn.execute("SELECT member_borrower_ids FROM runtime.group_chat_summary_state WHERE conversation_id='group-new'").fetchone()[0], '["B-A","B-X"]')
            # The index of V12 and the owner are untouched.
            self.assertIsNotNone(conn.execute("SELECT to_regclass('runtime.group_chat_summary_state_due_idx')").fetchone()[0])
            self.assertEqual(conn.execute("SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='runtime.group_chat_summary_state'::regclass").fetchone()[0], 'mw_agent_owner')


@unittest.skipUnless(os.environ.get('MW_AGENT_FRESH_PG_DSN'), 'empty disposable PostgreSQL server required')
class IncrementalV6Tests(unittest.TestCase):
    """V6 on a server already at V5 (the production path): only V6 applies and the heartbeat table appears."""

    def test_v6_applies_on_top_of_v5(self):
        server = {**conninfo_to_dict(os.environ['MW_AGENT_FRESH_PG_DSN']), 'dbname': 'postgres'}
        if server.get('host') not in ('127.0.0.1', 'localhost') or int(server.get('port') or 5432) == 5432:
            raise RuntimeError('Refusing a non-disposable target: loopback host and non-default port required')
        with psycopg.connect(**server, autocommit=True) as conn:
            if conn.execute("SELECT 1 FROM pg_database WHERE datname='mw_agent'").fetchone() or \
                    conn.execute('SELECT 1 FROM pg_roles WHERE rolname=ANY(%s)', (list(ROLES),)).fetchone():
                raise RuntimeError('Refusing a server that already has the agent database or roles')

        def drop_created():
            with psycopg.connect(**server, autocommit=True) as conn:
                conn.execute('DROP DATABASE IF EXISTS mw_agent WITH (FORCE)')
                for role in ROLES:
                    conn.execute(sql.SQL('DROP ROLE IF EXISTS {}').format(sql.Identifier(role)))
        self.addCleanup(drop_created)
        with psycopg.connect(**server, autocommit=True, options=APPROVAL) as conn:
            for statement in statements(BOOTSTRAP.read_text(encoding='utf-8')):
                conn.execute(statement)
        with tempfile.TemporaryDirectory(prefix='mw-agent-v5-') as directory, \
                psycopg.connect(**{**server, 'dbname': 'mw_agent'}, autocommit=True) as conn:
            for path in sorted(MIGRATIONS.glob('V[1-5]__*.sql')):
                (Path(directory) / path.name).write_bytes(path.read_bytes())
            self.assertEqual(state_migration.migrate(conn, directory)['applied'][-1], 'V5__audit_retention_identity.sql')
            self.assertIsNone(conn.execute("SELECT to_regclass('runtime.service_heartbeats')").fetchone()[0])
            self.assertEqual(state_migration.migrate(conn, MIGRATIONS)['applied'], ['V6__service_heartbeats.sql', 'V7__notice_accepted_at.sql',
                                                                                  'V8__conversation_messages.sql', 'V9__recent_question_usage.sql', 'V10__recent_question_usage_match.sql',
                                                                                  'V11__drop_conversation_journal.sql', 'V12__group_chat_summary_state.sql', 'V13__group_chat_summary_members.sql', 'V14__audit_event_kind_index.sql', 'V15__receipt_ftr_daily.sql', 'V16__dashboard_receipt_origin_reads.sql', 'V17__receipt_stage_times.sql', 'V18__group_chat_alerts.sql'])
            self.assertIsNotNone(conn.execute("SELECT to_regclass('runtime.service_heartbeats')").fetchone()[0])
            self.assertEqual(state_migration.migrate(conn, MIGRATIONS)['applied'], [])
            self.assertEqual([row[1] for row in history(conn)][-14:], ['V5__audit_retention_identity.sql', 'V6__service_heartbeats.sql',
                                                                       'V7__notice_accepted_at.sql', 'V8__conversation_messages.sql', 'V9__recent_question_usage.sql',
                                                                       'V10__recent_question_usage_match.sql', 'V11__drop_conversation_journal.sql', 'V12__group_chat_summary_state.sql', 'V13__group_chat_summary_members.sql', 'V14__audit_event_kind_index.sql', 'V15__receipt_ftr_daily.sql', 'V16__dashboard_receipt_origin_reads.sql', 'V17__receipt_stage_times.sql', 'V18__group_chat_alerts.sql'])


def check_recent_questions(case, agent, server):
    """V9 and V10: the latest answered turns with their question text and model_rounds usage (by message_id,
    or the first id-less event of a Partner cycle within 30 minutes and before the next turn, never a synthetic
    check's); IGNORED turns are skipped; Codex turns have no usage; the dashboard role may call only the
    function and no table."""
    import json
    from datetime import UTC, datetime
    base = datetime(2026, 10, 22, tzinfo=UTC).timestamp()
    login = 'mw_dashboard_lab_login'
    with psycopg.connect(**agent) as conn:
        case.addCleanup(lambda: psycopg.connect(**server, autocommit=True).execute('DROP ROLE IF EXISTS ' + login))
        conn.execute("INSERT INTO runtime.service_control(service_name,backend,active_generation,processing_enabled) "
                     "VALUES ('agent','postgres',gen_random_uuid(),true) ON CONFLICT DO NOTHING")
        turns = [('q1', 'QUEUED', 0), ('q2', 'QUEUED', 600), ('noise', 'IGNORED', 700), ('q3', 'QUEUED', 1200), ('q4', 'QUEUED', 5000)]
        for message_id, status, offset in turns:
            conn.execute("INSERT INTO runtime.ingress_messages(message_id,sender_id,event_timestamp,text,captured_at,status) "
                         "VALUES (%s,'s',%s,%s,%s,'CAPTURED_NO_PROCESSING')", (message_id, base + offset - 5, 'question ' + message_id, base + offset))
            conn.execute("INSERT INTO runtime.conversation_turns(message_id,binding,partner,sender_id,status,created_at) "
                         "VALUES (%s,'b','p','s',%s,%s)", (message_id, status, base + offset))
        def operation(service, parent=None):
            return conn.execute("""INSERT INTO audit.operations(operation_id,service_name,idempotency_key,parent_operation_id,environment,
                action,actor_kind,plan_sha256,code_version,policy_version,process_generation) VALUES (gen_random_uuid(),%s,
                gen_random_uuid()::text,%s,'test','PROCESS','system',%s,'lab','lab',gen_random_uuid()) RETURNING operation_id""",
                (service, parent, '0' * 64)).fetchone()[0]
        cycle = operation('model_turn', operation('partner-conversation-cycle'))
        synthetic = operation('model_turn', operation('conversation_synthetic_check'))
        gemini = {'provider': 'gemini', 'model': 'gemini-4-argon', 'rounds': 2, 'prompt_tokens': 1000,
                  'cached_content_tokens': 600, 'candidates_tokens': 50, 'thoughts_tokens': 20}
        usage = [  # q1: a synthetic check's id-less event first, then its own cycle's; q2 (Codex): none; q3: tagged
                   # with its id; q4 (newest): only a cycle event 31 minutes later, outside the 30-minute window
            (synthetic, 1, base + 30, dict(gemini, prompt_tokens=7)),
            (cycle, 1, base + 60, gemini),
            (cycle, 2, base + 5000 + 1860, dict(gemini, prompt_tokens=8)),
            (cycle, 3, base + 1260, {'provider': 'claude', 'model': 'claude-opus-5-5', 'message_id': 'q3', 'rounds': 1,
                                     'input_tokens': 900, 'cache_read_input_tokens': 300, 'output_tokens': 40})]
        for op, seq, at, payload in usage:
            conn.execute("""INSERT INTO audit.events(event_id,operation_id,operation_seq,event_kind,route,occurred_at,payload,payload_sha256)
                VALUES (gen_random_uuid(),%s,%s,'model_rounds','internal',to_timestamp(%s),%s::jsonb,%s)""", (op, seq, at, json.dumps(payload), '0' * 64))
        conn.execute('CREATE ROLE ' + login + ' LOGIN')
        conn.execute('GRANT mw_agent_dashboard TO ' + login)
    dashboard = {**agent, 'user': login}
    with psycopg.connect(**dashboard) as conn:
        rows = conn.execute('SELECT question,status,provider,model,rounds,input_tokens,cached_tokens,output_tokens,thinking_tokens '
                            'FROM monitoring.recent_questions_v1(10)').fetchall()
        case.assertEqual([tuple(r) for r in rows], [
            ('question q4', 'QUEUED', None, None, None, None, None, None, None),
            ('question q3', 'QUEUED', 'claude', 'claude-opus-5-5', 1, 900, 300, 40, None),
            ('question q2', 'QUEUED', None, None, None, None, None, None, None),
            ('question q1', 'QUEUED', 'gemini', 'gemini-4-argon', 2, 1000, 600, 50, 20)])
        case.assertEqual(len(conn.execute('SELECT * FROM monitoring.recent_questions_v1(1)').fetchall()), 1)
        # Settings belong to the role; the live Grafana login gets the same two (POSTGRESQL_OPERATIONS.md).
        settings = conn.execute("""SELECT s.setconfig FROM pg_db_role_setting s JOIN pg_roles r ON r.oid=s.setrole
            JOIN pg_database d ON d.oid=s.setdatabase WHERE r.rolname='mw_agent_dashboard' AND d.datname='mw_agent'""").fetchone()[0]
        case.assertEqual(sorted(settings), ['default_transaction_read_only=on', 'statement_timeout=10s'])
        for table in ('runtime.ingress_messages', 'runtime.conversation_turns', 'audit.events'):
            with case.subTest(table=table), case.assertRaises(psycopg.errors.InsufficientPrivilege):
                conn.execute('SELECT 1 FROM ' + table + ' LIMIT 1')


def assert_conversation_messages(case, conn):
    """V8: grants, the provider/role and JSON array checks and the statement-level append-only trigger."""
    grants = conn.execute('''SELECT grantee,string_agg(privilege_type,',' ORDER BY privilege_type) FROM information_schema.role_table_grants
        WHERE table_schema='runtime' AND table_name='conversation_messages' AND grantee<>'mw_agent_owner' GROUP BY grantee ORDER BY grantee''').fetchall()
    case.assertEqual(grants, [('mw_agent_auditor', 'SELECT'), ('mw_agent_worker', 'INSERT,SELECT')])
    binding, digest = 'a' * 64, 'b' * 64
    row = (binding, 0, 0, 'event1', 'claude', 'user', '[{"type":"text","text":"x"}]', digest)
    insert = '''INSERT INTO runtime.conversation_messages(binding,epoch,seq,message_id,provider,role,content,prompt_sha256)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s)'''
    with conn.transaction():
        conn.execute('SET LOCAL ROLE mw_agent_worker')
        conn.execute(insert, row)
        stored = conn.execute('SELECT provider,content,input_tokens FROM runtime.conversation_messages WHERE binding=%s', (binding,)).fetchone()
        case.assertEqual(tuple(stored), ('claude', '[{"type":"text","text":"x"}]', None))
        # Model JSON may carry \u0000 escapes: stored verbatim (json, not jsonb, validates the array).
        nul = '[{"type":"text","text":"a\\u0000b"}]'
        conn.execute(insert, (binding, 0, 1, 'event1', 'claude', 'assistant', nul, digest))
        case.assertEqual(conn.execute('SELECT content FROM runtime.conversation_messages WHERE seq=1').fetchone()[0], nul)
        # A Gemini epoch stores user/model contents.
        parts = '[{"functionCall":{"name":"finish","args":{},"id":"call_1"},"thoughtSignature":"AY89"}]'
        conn.execute(insert, (binding, 1, 0, 'event2', 'gemini', 'user', '[{"text":"q"}]', digest))
        conn.execute(insert, (binding, 1, 1, 'event2', 'gemini', 'model', parts, digest))
    for statement in ('UPDATE runtime.conversation_messages SET role=\'assistant\'', 'DELETE FROM runtime.conversation_messages',
                      'TRUNCATE runtime.conversation_messages'):
        with case.subTest(statement=statement), case.assertRaises(psycopg.Error):
            with conn.transaction():
                conn.execute(statement)  # as the superuser: the trigger, not a grant, refuses it
    with case.assertRaises(psycopg.errors.InsufficientPrivilege), conn.transaction():
        conn.execute('SET LOCAL ROLE mw_agent_worker')
        conn.execute('UPDATE runtime.conversation_messages SET role=\'assistant\'')
    for bad in ((binding, 0, 2, 'event1', 'claude', 'user', '{"not":"an array"}', digest),
                (binding, 0, 2, 'event1', 'claude', 'user', 'not json', digest),
                (binding, 0, 2, 'event1', 'claude', 'system', '[]', digest),
                (binding, 0, 2, 'event1', 'claude', 'model', '[]', digest),
                (binding, 0, 2, 'event1', 'gemini', 'assistant', '[]', digest),
                (binding, 0, 2, 'event1', 'openai', 'user', '[]', digest),
                (binding, 0, 2, 'event1', None, 'user', '[]', digest),
                (binding, 0, 0, 'event1', 'claude', 'user', '[]', digest)):
        with case.subTest(row=bad[4:7]), case.assertRaises(psycopg.Error), conn.transaction():
            conn.execute(insert, bad)
    case.assertEqual(conn.execute('SELECT count(*) FROM runtime.conversation_messages').fetchone()[0], 4)
    case.assertEqual(conn.execute("SELECT count(*) FROM pg_trigger WHERE tgrelid='runtime.conversation_messages'::regclass AND NOT tgisinternal").fetchone()[0], 1)


@unittest.skipUnless(os.environ.get('MW_AGENT_FRESH_PG_DSN'), 'empty disposable PostgreSQL server required')
class IncrementalV8Tests(unittest.TestCase):
    """V8 on a server already at V7 (the production path): only V8 applies and history becomes append-only."""

    def test_v8_applies_on_top_of_v7(self):
        server = {**conninfo_to_dict(os.environ['MW_AGENT_FRESH_PG_DSN']), 'dbname': 'postgres'}
        if server.get('host') not in ('127.0.0.1', 'localhost') or int(server.get('port') or 5432) == 5432:
            raise RuntimeError('Refusing a non-disposable target: loopback host and non-default port required')
        with psycopg.connect(**server, autocommit=True) as conn:
            if conn.execute("SELECT 1 FROM pg_database WHERE datname='mw_agent'").fetchone() or \
                    conn.execute('SELECT 1 FROM pg_roles WHERE rolname=ANY(%s)', (list(ROLES),)).fetchone():
                raise RuntimeError('Refusing a server that already has the agent database or roles')

        def drop_created():
            with psycopg.connect(**server, autocommit=True) as conn:
                conn.execute('DROP DATABASE IF EXISTS mw_agent WITH (FORCE)')
                for role in ROLES:
                    conn.execute(sql.SQL('DROP ROLE IF EXISTS {}').format(sql.Identifier(role)))
        self.addCleanup(drop_created)
        with psycopg.connect(**server, autocommit=True, options=APPROVAL) as conn:
            for statement in statements(BOOTSTRAP.read_text(encoding='utf-8')):
                conn.execute(statement)
        with tempfile.TemporaryDirectory(prefix='mw-agent-v7-') as directory, \
                psycopg.connect(**{**server, 'dbname': 'mw_agent'}, autocommit=True) as conn:
            for path in sorted(MIGRATIONS.glob('V[1-7]__*.sql')):
                (Path(directory) / path.name).write_bytes(path.read_bytes())
            self.assertEqual(state_migration.migrate(conn, directory)['applied'][-1], 'V7__notice_accepted_at.sql')
            self.assertIsNone(conn.execute("SELECT to_regclass('runtime.conversation_messages')").fetchone()[0])
            (Path(directory) / 'V8__conversation_messages.sql').write_bytes((MIGRATIONS / 'V8__conversation_messages.sql').read_bytes())
            self.assertEqual(state_migration.migrate(conn, directory)['applied'], ['V8__conversation_messages.sql'])
            assert_conversation_messages(self, conn)  # V8 as it was, before V11 dropped the table
            self.assertEqual(state_migration.migrate(conn, MIGRATIONS)['applied'], ['V9__recent_question_usage.sql', 'V10__recent_question_usage_match.sql',
                                                                                  'V11__drop_conversation_journal.sql', 'V12__group_chat_summary_state.sql', 'V13__group_chat_summary_members.sql', 'V14__audit_event_kind_index.sql', 'V15__receipt_ftr_daily.sql', 'V16__dashboard_receipt_origin_reads.sql', 'V17__receipt_stage_times.sql', 'V18__group_chat_alerts.sql'])
            self.assertEqual(state_migration.migrate(conn, MIGRATIONS)['applied'], [])
            assert_conversation_journal_dropped(self, conn)


def assert_conversation_journal_dropped(case, conn):
    """V11: the conversation-only tables and monitoring.recent_questions_v1 are gone; the group poll, receipt notices and
    every receipt table stay; the notice stream accepts only receipts. Checked at the head, where V15 (R177) has created
    the monitoring schema again with receipt_ftr_daily_v1 only and given the dashboard back its CONNECT."""
    gone = ('conversations', 'conversation_turns', 'conversation_tool_calls', 'conversation_operations', 'conversation_dml',
            'conversation_dml_inserts', 'conversation_messages')
    for name in gone:
        with case.subTest(table=name):
            case.assertIsNone(conn.execute('SELECT to_regclass(%s)', ('runtime.' + name,)).fetchone()[0])
    case.assertEqual([r[0] for r in conn.execute("""SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='monitoring' ORDER BY 1""")], ['receipt_ftr_daily_v1', 'receipt_stage_times_v1'])
    case.assertEqual(conn.execute("""SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='monitoring'""").fetchone()[0], 0)
    case.assertTrue(conn.execute("SELECT has_database_privilege('mw_agent_dashboard','mw_agent','CONNECT')").fetchone()[0])
    for name in ('conversation_poll_state', 'conversation_poll_messages', 'partner_notices', 'ingress_messages', 'receipt_jobs',
                 'partner_reviews', 'cash_statement_sends', 'service_heartbeats'):
        with case.subTest(kept=name):
            case.assertIsNotNone(conn.execute('SELECT to_regclass(%s)', ('runtime.' + name,)).fetchone()[0])
    checks = [r[0] for r in conn.execute("""SELECT pg_get_constraintdef(oid) FROM pg_constraint
        WHERE conrelid='runtime.partner_notices'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%stream%'""")]
    case.assertEqual(checks, ["CHECK ((stream = 'receipt'::text))"])
    with case.assertRaises(psycopg.errors.CheckViolation), conn.transaction():
        conn.execute("INSERT INTO runtime.partner_notices(stream,id,event_key,partner_id,partner,subject,body) "
                     "VALUES ('conversation','v11-check','e','p','{}','s','b')")


@unittest.skipUnless(os.environ.get('MW_AGENT_FRESH_PG_DSN'), 'empty disposable PostgreSQL server required')
class IncrementalV11Tests(unittest.TestCase):
    """V11 on a server at V10 holding conversation data (the production path): V9/V10 behave as before, then V11
    deletes the conversation journal and conversation notices and keeps receipts, the group poll and audit."""

    def test_v11_deletes_the_conversation_journal_on_top_of_v10(self):
        server = {**conninfo_to_dict(os.environ['MW_AGENT_FRESH_PG_DSN']), 'dbname': 'postgres'}
        if server.get('host') not in ('127.0.0.1', 'localhost') or int(server.get('port') or 5432) == 5432:
            raise RuntimeError('Refusing a non-disposable target: loopback host and non-default port required')
        with psycopg.connect(**server, autocommit=True) as conn:
            if conn.execute("SELECT 1 FROM pg_database WHERE datname='mw_agent'").fetchone() or \
                    conn.execute('SELECT 1 FROM pg_roles WHERE rolname=ANY(%s)', (list(ROLES),)).fetchone():
                raise RuntimeError('Refusing a server that already has the agent database or roles')

        def drop_created():
            with psycopg.connect(**server, autocommit=True) as conn:
                conn.execute('DROP DATABASE IF EXISTS mw_agent WITH (FORCE)')
                for role in ROLES:
                    conn.execute(sql.SQL('DROP ROLE IF EXISTS {}').format(sql.Identifier(role)))
        self.addCleanup(drop_created)
        with psycopg.connect(**server, autocommit=True, options=APPROVAL) as conn:
            for statement in statements(BOOTSTRAP.read_text(encoding='utf-8')):
                conn.execute(statement)
        agent = {**server, 'dbname': 'mw_agent', 'autocommit': True}
        with tempfile.TemporaryDirectory(prefix='mw-agent-v10-') as directory:
            for path in sorted(MIGRATIONS.glob('V*__*.sql'), key=version):
                if version(path) <= 10:
                    (Path(directory) / path.name).write_bytes(path.read_bytes())
            with psycopg.connect(**agent) as conn:
                self.assertEqual(state_migration.migrate(conn, directory)['applied'][-1], 'V10__recent_question_usage_match.sql')
            check_recent_questions(self, agent, server)  # V9/V10 at V10, seeding turns, ingress and usage events
            with psycopg.connect(**agent) as conn:
                conn.execute("INSERT INTO runtime.conversations(binding,thread_id) VALUES ('b','t')")
                conn.execute("INSERT INTO runtime.conversation_dml(id,message_id,actor,request,state) VALUES ('d','q1','a','{}','UNKNOWN')")
                conn.execute("INSERT INTO runtime.conversation_poll_state(conversation_id,checked_through) VALUES ('group-1',1)")
                for stream in ('receipt', 'conversation'):
                    conn.execute("INSERT INTO runtime.partner_notices(stream,id,event_key,partner_id,partner,subject,body) "
                                 "VALUES (%s,'n1','e','p','{}','s','b')", (stream,))
                events = conn.execute('SELECT count(*) FROM audit.events').fetchone()[0]
                self.assertEqual(state_migration.migrate(conn, MIGRATIONS)['applied'], ['V11__drop_conversation_journal.sql', 'V12__group_chat_summary_state.sql', 'V13__group_chat_summary_members.sql', 'V14__audit_event_kind_index.sql', 'V15__receipt_ftr_daily.sql', 'V16__dashboard_receipt_origin_reads.sql', 'V17__receipt_stage_times.sql', 'V18__group_chat_alerts.sql'])
                self.assertEqual(state_migration.migrate(conn, MIGRATIONS)['applied'], [])
                assert_conversation_journal_dropped(self, conn)
                self.assertEqual([tuple(r) for r in conn.execute('SELECT stream,id FROM runtime.partner_notices')], [('receipt', 'n1')])
                self.assertEqual(conn.execute("SELECT checked_through FROM runtime.conversation_poll_state WHERE conversation_id='group-1'").fetchone()[0], 1)
                self.assertEqual(conn.execute('SELECT count(*) FROM audit.events').fetchone()[0], events)  # audit is not journal
                self.assertEqual(conn.execute("SELECT count(*) FROM runtime.ingress_messages WHERE message_id LIKE 'q%'").fetchone()[0], 4)


if __name__ == '__main__':
    unittest.main()
