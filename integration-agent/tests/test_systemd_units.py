"""Repository unit files: worker ordering against the Cloud SQL proxy and credential write paths."""
import json
import unittest
from pathlib import Path

UNITS = Path(__file__).resolve().parents[1] / 'systemd'
PROXY = 'cloud-sql-auth-proxy.service'
OAUTH = '/etc/mw-integration-agent/secrets/outlook-email-oauth.json'
RECEIVER = 'mw-instagram-webhook'
WORKERS = {'mw-receipt-summary', 'mw-audit-relay', 'mw-cash-statement', 'mw-cash-statement-email-retry',
           'mw-conversation-poll', 'mw-audit-retention', 'mw-receipt-recognition', 'mw-chat-relay', 'mw-group-chat-summary', RECEIVER}
# R091: the Instagram Partner conversation's units are gone from the repository (the VM deploy removes them).
RETIRED = ('mw-partner-conversation.service', 'mw-partner-conversation.timer', 'mw-conversation-wake.path')


def parse(path):
    sections, current = {}, None
    for line in path.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line or line.startswith(('#', ';')):
            continue
        if line.startswith('[') and line.endswith(']'):
            current = sections.setdefault(line[1:-1], {})
            continue
        key, _, value = line.partition('=')
        current.setdefault(key.strip(), []).append(value.strip())
    return sections


def words(section, key):
    return [w for v in section.get(key, []) for w in v.split()]


class UnitFileTests(unittest.TestCase):
    def setUp(self):
        self.units = {p.stem: parse(p) for p in sorted(UNITS.glob('*.service'))}
        self.workers = {name for name, unit in self.units.items() if PROXY in words(unit['Unit'], 'After')}

    def test_expected_worker_units_order_after_the_proxy(self):
        self.assertEqual(self.workers, WORKERS)

    def test_workers_want_but_do_not_require_the_proxy(self):
        # AGT-HOST-04: Requires= propagates a proxy restart as a stop of the running worker,
        # which can kill it between "claimed" and "sent". Wants= + After= keeps the ordering only.
        for name in sorted(self.workers):
            unit = self.units[name]['Unit']
            with self.subTest(unit=name):
                self.assertNotIn(PROXY, words(unit, 'Requires'))
                self.assertNotIn(PROXY, words(unit, 'BindsTo'))
                self.assertIn(PROXY, words(unit, 'After'))
                self.assertIn(PROXY, words(unit, 'Wants'))

    def test_credential_rotating_units_can_write_the_backup_copy(self):
        # AGT-SEND-04: graph_email writes <file>.bak next to the OAuth file before rewriting it.
        rotating = {name for name, unit in self.units.items() if OAUTH in words(unit['Service'], 'ReadWritePaths')}
        self.assertEqual(rotating, {'mw-receipt-summary', 'mw-cash-statement', 'mw-cash-statement-email-retry'})
        for name in sorted(rotating):
            with self.subTest(unit=name):
                self.assertIn('-' + OAUTH + '.bak', words(self.units[name]['Service'], 'ReadWritePaths'))

    def test_receiver_waits_for_proxy_and_readiness_without_requiring_them(self):
        # AGT-R063-03: ordered after the proxy, private umask/HOME, and a non-fatal readiness gate on start.
        unit, service = self.units[RECEIVER]['Unit'], self.units[RECEIVER]['Service']
        self.assertEqual(words(unit, 'After'), ['network-online.target', PROXY])
        self.assertEqual(words(unit, 'Wants'), ['network-online.target', PROXY])
        self.assertNotIn(PROXY, words(unit, 'Requires') + words(unit, 'BindsTo'))
        self.assertEqual(unit.get('StartLimitIntervalSec'), ['300'])
        self.assertEqual(unit.get('StartLimitBurst'), ['5'])
        self.assertEqual(service.get('UMask'), ['0077'])
        self.assertEqual(service.get('Environment'), ['HOME=/var/lib/mw-integration-agent'])
        self.assertEqual(service.get('ExecStartPost'), ['-/opt/mw-integration-agent/.venv/bin/mw-integration-agent receiver-ready '
                                                        '--config /etc/mw-integration-agent/config.json --wait 30'])
        self.assertEqual(service.get('TimeoutStartSec'), ['45s'])
        self.assertEqual(service.get('Restart'), ['on-failure'])
        self.assertEqual(service.get('RestartSec'), ['5s'])

    def test_no_duplicate_keys_and_cloudflared_restricts_address_families(self):
        # AGT-HOST-03: the parser keeps lists, so a repeated single-valued key shows as len > 1.
        for name, unit in self.units.items():
            for keys in unit.values():
                for key, values in keys.items():
                    if key not in ('ExecStart', 'Environment', 'ReadWritePaths', 'After', 'Wants', 'ExecStartPost'):
                        with self.subTest(unit=name, key=key):
                            self.assertEqual(len(values), 1)
        self.assertEqual(words(self.units['mw-cloudflared-instagram']['Service'], 'RestrictAddressFamilies'),
                         ['AF_UNIX', 'AF_INET', 'AF_INET6', 'AF_NETLINK'])

    def test_iam_listener_runs_in_its_own_proxy_process(self):
        # ALL-ARCH-03 read-route fix: one proxy process shares one certificate per instance, and any
        # auto-iam-authn listener makes it an IAM certificate for all of them (token sign-in on 5432 failed).
        # So 5432 keeps the base unit's ExecStart and 5433 is a separate unit pulled in by the drop-in.
        dropin = parse(UNITS / 'cloud-sql-auth-proxy.service.d' / 'iam-listener.conf')
        self.assertNotIn('Service', dropin)
        self.assertEqual(dropin['Unit'], {'Wants': ['cloud-sql-auth-proxy-iam.service'],
                                          'After': ['cloud-sql-auth-proxy-iam.service']})
        base = self.units['cloud-sql-auth-proxy']['Service']['ExecStart']
        self.assertEqual(len(base), 1)
        self.assertIn('--port 5432', base[0])
        self.assertNotIn('iam', base[0])
        iam = self.units['cloud-sql-auth-proxy-iam']
        self.assertEqual(len(iam['Service']['ExecStart']), 1)
        self.assertTrue(iam['Service']['ExecStart'][0].endswith('?port=5433&auto-iam-authn=true"'))
        self.assertNotIn('5432', iam['Service']['ExecStart'][0])
        self.assertEqual(words(iam['Unit'], 'PartOf'), [PROXY])
        self.assertNotIn(PROXY, words(iam['Unit'], 'After'))  # the base unit orders itself after this one
        for key in ('User', 'Group', 'NoNewPrivileges', 'ProtectSystem', 'ProtectHome', 'RestrictAddressFamilies'):
            with self.subTest(key=key):
                self.assertEqual(iam['Service'][key], self.units['cloud-sql-auth-proxy']['Service'][key])


class TriggerUnitTests(unittest.TestCase):
    def test_receipt_wake_path_starts_the_receipt_cycle_from_the_state_directory(self):
        # B1: the receiver and the poller touch <state_directory>/receipt-wake; both may write there.
        unit = parse(UNITS / 'mw-receipt-wake.path')
        state = json.loads((UNITS.parent / 'config.example.json').read_text(encoding='utf-8'))['state_directory']
        self.assertEqual(unit['Path'], {'PathChanged': [state + '/receipt-wake'], 'Unit': ['mw-receipt-summary.service']})
        self.assertEqual(unit['Install'], {'WantedBy': ['paths.target']})
        for name in ('mw-receipt-summary', RECEIVER, 'mw-conversation-poll'):
            with self.subTest(unit=name):
                paths = words(parse(UNITS / (name + '.service'))['Service'], 'ReadWritePaths')
                self.assertTrue(any(state == p or state.startswith(p.rstrip('/') + '/') for p in paths))
        # Burst wakes must not hit the default start limit (5 per 10 s) and fail the path unit.
        self.assertEqual(parse(UNITS / 'mw-receipt-summary.service')['Unit'].get('StartLimitIntervalSec'), ['0'])
        # The 20-second timer stays as the fallback for retries, expiries and a wake missed during a run.
        self.assertEqual(parse(UNITS / 'mw-receipt-summary.timer')['Timer']['OnUnitInactiveSec'], ['20s'])

    def test_retired_conversation_units_are_gone_and_the_receiver_touches_only_the_receipt_wake(self):
        for name in RETIRED:
            with self.subTest(unit=name):
                self.assertFalse((UNITS / name).exists())
        # R169: the group chat refresh wake is the only other path unit.
        self.assertEqual(sorted(p.name for p in UNITS.glob('*.path')), ['mw-group-chat-refresh-wake.path', 'mw-receipt-wake.path'])

    def test_review_app_watch_runs_every_5_seconds_and_uses_the_receipt_wake(self):
        # R203: a 5-second watcher, outside the database and the job record; it touches the receipt wake file, so there
        # is no new path unit (the *.path list above).
        state = json.loads((UNITS.parent / 'config.example.json').read_text(encoding='utf-8'))['state_directory']
        self.assertEqual(parse(UNITS / 'mw-receipt-wake.path')['Path'], {'PathChanged': [state + '/receipt-wake'], 'Unit': ['mw-receipt-summary.service']})
        timer = parse(UNITS / 'mw-review-app-watch.timer')
        self.assertEqual(timer['Timer'], {'OnBootSec': ['3min'], 'OnUnitInactiveSec': ['5s'], 'AccuracySec': ['1s'],
                                          'Unit': ['mw-review-app-watch.service']})
        self.assertEqual(timer['Install'], {'WantedBy': ['timers.target']})
        watch = parse(UNITS / 'mw-review-app-watch.service')
        refresh = parse(UNITS / 'mw-group-chat-refresh-watch.service')
        self.assertEqual(watch['Service']['ExecStart'], ['/opt/mw-integration-agent/.venv/bin/mw-integration-agent review-app-watch '
                                                         '--config /etc/mw-integration-agent/config.json --catalogue /etc/mw-integration-agent/service-catalogue.json'])
        # Everything else is the refresh watcher's: oneshot, mwagent, 30 s, notice and above, the same hardening.
        self.assertEqual({k: v for k, v in watch['Service'].items() if k != 'ExecStart'},
                         {k: v for k, v in refresh['Service'].items() if k != 'ExecStart'})
        self.assertEqual((watch['Service']['LogLevelMax'], watch['Service']['TimeoutStartSec']), (['notice'], ['30s']))
        self.assertNotIn('Install', watch)

    def test_group_chat_refresh_watch_wakes_the_summary_from_the_state_directory(self):
        # R169: a 15-second watcher, outside the database and the job record, touches a wake file the path unit watches.
        state = json.loads((UNITS.parent / 'config.example.json').read_text(encoding='utf-8'))['state_directory']
        path = parse(UNITS / 'mw-group-chat-refresh-wake.path')
        self.assertEqual(path['Path'], {'PathChanged': [state + '/group-chat-refresh-wake'], 'Unit': ['mw-group-chat-summary.service']})
        self.assertEqual(path['Install'], {'WantedBy': ['paths.target']})
        timer = parse(UNITS / 'mw-group-chat-refresh-watch.timer')
        self.assertEqual(timer['Timer'], {'OnBootSec': ['3min'], 'OnUnitInactiveSec': ['15s'], 'AccuracySec': ['1s'],
                                          'Unit': ['mw-group-chat-refresh-watch.service']})
        self.assertEqual(timer['Install'], {'WantedBy': ['timers.target']})
        watch = parse(UNITS / 'mw-group-chat-refresh-watch.service')
        poll = parse(UNITS / 'mw-conversation-poll.service')
        service = watch['Service']
        self.assertEqual(service['ExecStart'], ['/opt/mw-integration-agent/.venv/bin/mw-integration-agent group-chat-refresh-watch '
                                                '--config /etc/mw-integration-agent/config.json --catalogue /etc/mw-integration-agent/service-catalogue.json'])
        self.assertEqual((service['LogLevelMax'], service['TimeoutStartSec']), (['notice'], ['30s']))
        # The poll's hardening, without its database ordering (the watcher opens no database connection).
        for key in ('Type', 'User', 'Group', 'UMask', 'Environment', 'NoNewPrivileges', 'PrivateTmp', 'ProtectSystem', 'ProtectHome', 'ReadWritePaths'):
            with self.subTest(key=key):
                self.assertEqual(service[key], poll['Service'][key])
        self.assertNotIn(PROXY, words(watch['Unit'], 'After') + words(watch['Unit'], 'Wants'))
        self.assertTrue(any(state == p or state.startswith(p.rstrip('/') + '/') for p in words(service, 'ReadWritePaths')))

    def test_conversation_poll_runs_every_15_seconds(self):
        # R239 (owner, 23 December 2026: speed up slip to acknowledgment): one scan is one or two list reads about every
        # 25 s, far inside Meta's 2 calls per second per account. One minute before (B2, 20 October 2026).
        timer = parse(UNITS / 'mw-conversation-poll.timer')
        self.assertEqual(timer['Timer']['OnUnitInactiveSec'], ['15s'])
        self.assertEqual(timer['Timer']['AccuracySec'], ['1s'])
        self.assertEqual(timer['Timer']['Unit'], ['mw-conversation-poll.service'])
        self.assertIn('every 15 seconds', timer['Unit']['Description'][0])

    def test_every_timer_and_path_unit_targets_an_existing_service(self):
        for path in sorted(UNITS.glob('*.timer')) + sorted(UNITS.glob('*.path')):
            section = parse(path)['Timer' if path.suffix == '.timer' else 'Path']
            target = section.get('Unit', [path.stem + '.service'])[0]
            with self.subTest(unit=path.name):
                self.assertTrue((UNITS / target).is_file(), target)


if __name__ == '__main__':
    unittest.main()
