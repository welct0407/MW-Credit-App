"""R243 default recovery correction: arguments, the built transaction and the receipt states (synthetic data; the
transaction itself runs on PostgreSQL in tests/integration/default-recovery-independent.test.mjs)."""
import contextlib
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('post_default_recoveries', Path(__file__).with_name('Post-DefaultRecoveries.py'))
correction = importlib.util.module_from_spec(spec)
spec.loader.exec_module(correction)

EXPECT = ['--expect', 'loan-b', '30', '2026-11-02', '--expect', 'loan-a', '700', '2026-11-02']


class Refusal(Exception):
    sqlstate = 'P0001'


class Shutdown(Exception):
    sqlstate = '57P01'


class Connection:
    """An admin connection that answers each run in turn: an outcome to notice, or an exception to raise."""
    def __init__(self, *answers):
        self.answers, self.calls, self.handler = list(answers), [], None

    def add_notice_handler(self, handler):
        self.handler = handler

    def execute(self, sql):
        self.calls.append('dry' if sql.startswith('SET TRANSACTION READ ONLY;') else 'write')
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        self.handler(type('Diag', (), {'message_primary': correction.PREFIX + json.dumps(answer)}))

    def commit(self):
        self.calls.append('commit')

    def rollback(self):
        self.calls.append('rollback')


class CorrectionTests(unittest.TestCase):
    def call(self, connection, *args):
        @contextlib.contextmanager
        def admin():
            yield connection
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            correction.main([*args, *EXPECT, '--actor', 'synthetic'], admin=admin)
        return out.getvalue()

    def test_expected_rows_are_sorted_and_unclear_values_refused(self):
        self.assertEqual(correction.expected_rows([['b', '30', '2026-11-02'], ['a', '700', '2026-11-02']])[0], {'loan': 'a', 'amount': 700, 'date': '2026-11-02'})
        for bad in ([], [['', '1', '2026-11-02']], [['a', '0', '2026-11-02']], [['a', '-5', '2026-11-02']], [['a', '1.5', '2026-11-02']], [['a', '1', '2026-13-02']], [['a', '1', '20261102']]):
            with self.assertRaises(ValueError):
                correction.expected_rows(bad)

    def test_only_execute_can_write_and_values_are_quoted(self):
        rows = correction.expected_rows([["a'b", '700', '2026-11-02']])
        dry, write = (correction.transaction_sql('loan_manager_dev', rows, "o'wner", execute) for execute in (False, True))
        self.assertTrue(dry.startswith('SET TRANSACTION READ ONLY;'))
        for text in ('default_recovery_sync', 'refresh_daily_analytics', 'LOCK TABLE'):
            self.assertNotIn(text, dry)
            self.assertIn(text, write)
        self.assertIn("a''b", write)
        self.assertIn("'o''wner'", write)
        self.assertIn('IS DISTINCT FROM 176', write)

    def test_dry_run_never_commits_and_prints_no_loan(self):
        connection = Connection({'status': 'ready', 'toPost': 2})
        out = self.call(connection, '--env', 'prod')
        self.assertEqual(connection.calls, ['dry', 'rollback'])
        self.assertEqual((json.loads(out)['status'], json.loads(out)['total']), ('ready', 730))
        self.assertNotIn('loan-a', out)

    def test_execute_needs_its_references(self):
        with tempfile.TemporaryDirectory() as private:
            for args in ([], ['--approval-reference', 'x'], ['--approval-reference', 'x', '--private-dir', private]):
                connection = Connection()
                with self.assertRaises(SystemExit):
                    self.call(connection, '--env', 'prod', '--execute', *args)
                self.assertEqual(connection.calls, [])

    def test_receipt_states(self):
        posted, again = {'status': 'posted', 'posted': 2}, {'status': 'already_posted', 'posted': 0}
        cases = [((posted, again), 'posted', ['write', 'commit', 'dry', 'rollback']), ((again, again), 'already_posted', ['write', 'commit', 'dry', 'rollback']),
                 ((Refusal('The drift is not the expected set'),), 'rolled-back', ['write', 'rollback']), ((Shutdown('terminating'),), 'pending-reconciliation', ['write', 'rollback']),
                 ((OSError('lost'),), 'pending-reconciliation', ['write', 'rollback']), ((posted, OSError('lost')), 'committed-readback-failed', ['write', 'commit', 'dry', 'rollback'])]
        for answers, status, calls in cases:
            with self.subTest(status=status, answers=answers), tempfile.TemporaryDirectory() as private:
                connection = Connection(*answers)
                run = ['--env', 'prod', '--execute', '--private-dir', private, '--approval-reference', 'x', '--backup-reference', 'y']
                if status in ('posted', 'already_posted'):
                    self.call(connection, *run)
                else:
                    with self.assertRaises(SystemExit):
                        self.call(connection, *run)
                self.assertEqual(connection.calls, calls)
                receipts = list(Path(private).iterdir())
                self.assertEqual((len(receipts), receipts[0].stat().st_mode & 0o777), (1, 0o600))
                value = json.loads(receipts[0].read_text())
                self.assertEqual((value['status'], value['rows'][0]['loan'], value['backupReference']), (status, 'loan-a', 'y'))


if __name__ == '__main__':
    unittest.main()
