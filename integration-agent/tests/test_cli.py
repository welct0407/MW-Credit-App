"""Command routing around audit.job(): monitoring/read probes run unwrapped (V6 heartbeat-only jobs)."""
import contextlib
import io
import json
import unittest
from unittest.mock import patch

from mw_integration_agent import cli


class JobWrappingTests(unittest.TestCase):
    PROBES = (['instagram-probe', '--config', 'c', '--catalogue', 'k'],
              ['messages', '--config', 'c'],
              ['group-chat-refresh-watch', '--config', 'c', '--catalogue', 'k'],
              ['review-app-watch', '--config', 'c', '--catalogue', 'k'])

    def test_probes_and_local_commands_run_without_a_job(self):
        self.assertEqual(set(cli.UNWRAPPED_COMMANDS), {'serve-webhook', 'serve-receipt-recognition', 'serve-chat-relay', 'receiver-ready', 'status', 'check',
                                                        'instagram-probe', 'messages', 'group-chat-refresh-watch', 'review-app-watch'})
        for argv in self.PROBES:
            with self.subTest(command=argv[0]), patch('sys.argv', ['mw-integration-agent', *argv]), \
                    patch('mw_integration_agent.audit.job', side_effect=AssertionError('probe wrapped in a job')), \
                    patch('mw_integration_agent.cli.load_json', side_effect=AssertionError('config read before dispatch')), \
                    patch.object(cli, 'execute', return_value=0) as execute:
                self.assertEqual(cli.main(), 0)
                self.assertEqual(execute.call_args.args[0].command, argv[0])

    def test_worker_cycles_run_inside_a_job_and_report_its_exit_code(self):
        seen = []
        @contextlib.contextmanager
        def job(config, service):
            outcome = {'exit_code': None}
            seen.append((service, outcome))
            yield outcome
        for argv, code in ((['receipt-cycle', '--config', 'c', '--catalogue', 'k'], 2),
                           (['audit-relay', '--config', 'c', '--catalogue', 'k'], 0)):
            with self.subTest(command=argv[0]), patch('sys.argv', ['mw-integration-agent', *argv]), \
                    patch('mw_integration_agent.audit.job', job), patch('mw_integration_agent.cli.load_json', return_value={}), \
                    patch.object(cli, 'execute', return_value=code):
                self.assertEqual(cli.main(), code)
        self.assertEqual([(s, o['exit_code']) for s, o in seen], [('receipt-cycle', 2), ('audit-relay', 0)])

    def test_receipt_cycle_marks_the_job_effect_only_when_it_reported_app_answers(self):
        # R204: counts and pickup seconds for the Grafana tiles; a cycle without app answers materialises nothing.
        block = {'accepted': 1, 'refused': 0, 'pickups': [4.2]}
        for answered, effect, failures, code in ((None, None, [], 0), (block, {'review_app': block}, [], 0), (block, {'review_app': block}, [{'stage': 'x'}], 2)):
            outcome = {}
            with self.subTest(answered=answered, failures=failures), patch('sys.argv', ['mw-integration-agent', 'receipt-cycle', '--config', 'c', '--catalogue', 'k']), \
                    patch('mw_integration_agent.receipt_wake.rerun', return_value={'failures': failures}), \
                    patch('mw_integration_agent.review_app.effect', return_value=answered), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(cli.execute(cli.build_parser().parse_args(), outcome), code)
                self.assertEqual(outcome.get('effect'), effect)

    def test_relay_cycle_marks_the_job_effect_only_when_it_moved_something(self):
        args = cli.build_parser().parse_args(['audit-relay', '--config', 'c', '--catalogue', 'k'])
        # R091: the reviewer-DML reconciliation is gone; the relay result is the export count alone.
        for exported, effect in ((0, None), (2, {'exported': 2})):
            with self.subTest(exported=exported):
                outcome = {'exit_code': None}
                out = io.StringIO()
                with patch('mw_integration_agent.cli.load_json', return_value={}), patch('mw_integration_agent.cli.validate_config'), \
                        patch('mw_integration_agent.cli.validate_catalogue'), patch('mw_integration_agent.outbox.relay', return_value={'exported': exported}), \
                        contextlib.redirect_stdout(out):
                    self.assertEqual(cli.execute(args, outcome), 0)
                self.assertEqual(outcome.get('effect'), effect)
                self.assertEqual(json.loads(out.getvalue()), {'relay': {'exported': exported}})
        from mw_integration_agent import outbox
        self.assertFalse(hasattr(outbox, 'reconcile'))

    def test_poll_reprocess_runs_in_a_job_prints_counts_and_marks_an_effect(self):
        # R151: counts only; the JOB record carries the effect only when something was promoted.
        self.assertNotIn('poll-reprocess', cli.UNWRAPPED_COMMANDS)
        args = cli.build_parser().parse_args(['poll-reprocess', '--config', 'c', '--catalogue', 'k', '--conversation-id', 'group',
                                              '--message-id-suffix', 'a-1111'])
        counts = {'status': 'ok', 'messages': 1, 'reclassified': 1, 'jobs': 1, 'skipped_existing': 0, 'unmatched': 0, 'still_ignored': 0}
        for result, effect, code in ((counts, {'reclassified': 1, 'jobs': 1}, 0), (dict(counts, reclassified=0, jobs=0), None, 0),
                                     ({'status': 'already_running'}, None, 2), (dict(counts, status='message_ambiguous', reclassified=0, jobs=0), None, 2)):
            with self.subTest(status=result['status'], jobs=result.get('jobs')):
                outcome = {'exit_code': None};out = io.StringIO()
                with patch('mw_integration_agent.conversation_poll.reprocess', return_value=result) as run, contextlib.redirect_stdout(out):
                    self.assertEqual(cli.execute(args, outcome), code)
                run.assert_called_once_with('c', 'k', 'group', 'a-1111')
                self.assertEqual(outcome.get('effect'), effect)
                self.assertEqual(json.loads(out.getvalue()), result)
        args = cli.build_parser().parse_args(['poll-reprocess', '--config', 'c', '--catalogue', 'k', '--conversation-id', 'group'])
        self.assertIsNone(args.message_id_suffix)

    def test_retired_conversation_commands_are_gone(self):
        for command in ('partner-conversation-cycle', 'native-api-probe'):
            with self.subTest(command=command), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                cli.build_parser().parse_args([command, '--config', 'c', '--catalogue', 'k'])
        cli.build_parser().parse_args(['conversation-poll', '--config', 'c', '--catalogue', 'k'])


if __name__ == '__main__':
    unittest.main()
