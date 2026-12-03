"""Synthetic jq fixtures for the R089 dashboard selectors (fresh, stale, missing,
truncated and provider-error cases). No provider reads; requires jq on PATH.
Run: python3 -B project/scripts/monitoring/test_dashboard_queries.py"""
import datetime as dt
import json
import pathlib
import subprocess
import time
import unittest
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent
DASHBOARDS = ROOT.parents[2] / 'infrastructure' / 'grafana' / 'dashboards'


def stamp(age=0):
    return dt.datetime.fromtimestamp(time.time() - age, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def ict(epoch):
    """HH:MM in the dashboards' Asia/Bangkok time."""
    return time.strftime('%H:%M', time.gmtime(epoch + 25200))


def stamp_s(text):
    return dt.datetime.strptime(text, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=dt.timezone.utc).timestamp()


def point(age, value, kind='int64Value'):
    return {'interval': {'endTime': stamp(age)}, 'value': {kind: value if kind == 'boolValue' else str(value)}}


def series(points, **labels):
    return {'metric': {'labels': labels}, 'points': points}


def run(code, data):
    r = subprocess.run(['jq', '-c', code], input=json.dumps(data), text=True, capture_output=True)
    if r.returncode:
        raise ValueError(r.stderr)
    return [json.loads(line) for line in r.stdout.splitlines()]


def query(file, data, **subs):
    code = (ROOT / file).read_text()
    for key, value in subs.items():
        code = code.replace('__' + key + '__', value if isinstance(value, str) else json.dumps(value))
    return run(code, data)


FAILURES = ({'nextPageToken': 'more'}, {'error': {'code': 403, 'message': 'denied'}})


class StateTimeline(unittest.TestCase):
    def q(self, data, expected=1, stale=360):
        return query('state-timeline.jq', data, EXPECTED=str(expected), STALE=str(stale))

    def test_fresh_points_keep_their_state_without_tail(self):
        rows = self.q({'timeSeries': [series([point(240, 1), point(120, 2), point(0, 0)])]})
        self.assertEqual([r['value'] for r in rows], [1, 2, 0])

    def test_stale_and_missing_end_in_null_never_healthy(self):
        self.assertEqual([r['value'] for r in self.q({'timeSeries': [series([point(400, 1)])]})], [1, None, None])
        self.assertEqual([r['value'] for r in self.q({})], [None])
        self.assertEqual([r['value'] for r in self.q({'timeSeries': []})], [None])

    def test_stale_tail_ends_at_its_freshness_bound_then_unknown_to_now(self):
        rows = self.q({'timeSeries': [series([point(1200, 1)])]})
        times = [dt.datetime.strptime(r['time'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=dt.timezone.utc).timestamp() for r in rows]
        self.assertEqual([r['value'] for r in rows], [1, None, None])
        self.assertEqual(times[1] - times[0], 360, 'state ends 360 s after the last point')
        self.assertAlmostEqual(times[2], time.time(), delta=2)
        # Aligned rows (720 s bound) likewise; a fresh newest point has no tail.
        aligned = self.q({'timeSeries': [series([point(1200, True, 'boolValue')])]}, stale=720)
        self.assertEqual(stamp_s(aligned[1]['time']) - stamp_s(aligned[0]['time']), 720)
        self.assertEqual([r['value'] for r in self.q({'timeSeries': [series([point(100, 1)])]})], [1])

    def test_gap_longer_than_stale_bound_is_broken(self):
        rows = self.q({'timeSeries': [series([point(1000, 1), point(0, 1)])]})
        self.assertEqual([r['value'] for r in rows], [1, None, 1])

    def test_aligned_bound_allows_five_minute_points(self):
        rows = self.q({'timeSeries': [series([point(600, True, 'boolValue'), point(300, False, 'boolValue')])]}, stale=720)
        self.assertEqual([r['value'] for r in rows], [1, 0])

    def test_worst_member_wins_and_missing_member_is_unknown(self):
        t = point(0, 1)['interval']
        members = [series([{'interval': t, 'value': {'int64Value': v}}]) for v in ('1', '2', '1')]
        self.assertEqual(self.q({'timeSeries': members}, expected=3)[0]['value'], 2)
        self.assertEqual(self.q({'timeSeries': members[:2]}, expected=3)[0]['value'], 4)
        down = members + [series([{'interval': t, 'value': {'int64Value': '0'}}])]
        self.assertEqual(self.q({'timeSeries': down}, expected=4)[0]['value'], 0)

    def test_invalid_and_future_samples(self):
        self.assertEqual(self.q({'timeSeries': [series([point(0, 9)])]})[0]['value'], 4)
        self.assertEqual([r['value'] for r in self.q({'timeSeries': [series([point(-600, 1)])]})], [None])

    def test_truncated_and_provider_error_fail_visibly(self):
        for data in FAILURES:
            with self.assertRaises(ValueError):
                self.q(data)


class SchedulerAttempts(unittest.TestCase):
    def q(self, data, hold=0):
        return query('scheduler-attempts.jq', data, STATUS_LABEL='status', HTTP_LABEL='http_status', PERIOD='300', HOLD=str(hold))

    def bucket(self, age, n, **labels):
        return series([point(age, n)], **labels)

    def test_successful_failed_and_blank_buckets(self):
        rows = self.q({'timeSeries': [self.bucket(600, 3, status='', http_status='200'), self.bucket(300, 1, status='', http_status='200')]})
        self.assertEqual([r['value'] for r in rows], [1, 1, None])
        self.assertEqual(self.q({'timeSeries': [self.bucket(0, 1, status='UNAVAILABLE', http_status='503'),
                                                self.bucket(0, 2, status='', http_status='200')]})[0]['value'], 0)
        self.assertEqual(self.q({'timeSeries': [self.bucket(0, 1, status='', http_status='503')]})[0]['value'], 0)
        self.assertEqual(self.q({'timeSeries': [self.bucket(0, 1, status='OK', http_status='204')]})[0]['value'], 1)

    def test_no_attempt_is_no_row_not_success(self):
        self.assertEqual(self.q({}), [])
        self.assertEqual(self.q({'timeSeries': [self.bucket(0, 0, status='', http_status='200')]}), [])

    def test_state_holds_until_the_next_expected_run(self):
        ok = dict(status='', http_status='200')
        # Hourly job (hold 3 900 s): runs an hour apart stay one continuous state, then empty 65 min after the last.
        rows = self.q({'timeSeries': [self.bucket(7500, 1, **ok), self.bucket(3900, 1, **ok)]}, hold=3900)
        self.assertEqual([r['value'] for r in rows], [1, 1, None])
        self.assertEqual(stamp_s(rows[2]['time']) - stamp_s(rows[1]['time']), 300 + 3900)
        # Still within the hold: no closing null, the state reaches now.
        self.assertEqual([r['value'] for r in self.q({'timeSeries': [self.bucket(600, 1, **ok)]}, hold=3900)], [1])
        # Every-minute job (hold 120 s): a 10-minute pause leaves an empty gap 2 minutes after the last attempt.
        rows = self.q({'timeSeries': [self.bucket(900, 1, **ok), self.bucket(0, 1, **ok)]}, hold=120)
        self.assertEqual([r['value'] for r in rows], [1, None, 1])
        self.assertEqual(stamp_s(rows[1]['time']) - stamp_s(rows[0]['time']), 300 + 120)

    def test_gap_between_buckets_is_blank(self):
        rows = self.q({'timeSeries': [self.bucket(3600, 1, status='', http_status='200'), self.bucket(0, 1, status='', http_status='200')]})
        self.assertEqual([r['value'] for r in rows], [1, None, 1, None])

    def test_truncated_and_provider_error_fail_visibly(self):
        for data in FAILURES:
            with self.assertRaises(ValueError):
                self.q(data)


class OpsHealth(unittest.TestCase):
    FIELDS = [{'key': 'pending', 'label': 'Pending'}, {'key': 'age', 'label': 'Age', 'state_key': 'state'},
              {'key': 'epoch', 'label': 'When', 'scale': 1000}]

    def q(self, data):
        return query('ops-health.jq', data, FIELDS=self.FIELDS)[0]

    def snapshot(self, sample_age, **values):
        t = point(sample_age, 0)['interval']
        return {'timeSeries': [series([{'interval': t, 'value': {'int64Value': str(v)}}], field=k) for k, v in values.items()]}

    def test_fresh_values_including_real_zero(self):
        self.assertEqual(self.q(self.snapshot(30, pending=0, age=50, state=1, epoch=10)), {'Pending': 0, 'Age': 50, 'When': 10000})

    def test_state_failed_and_overdue_become_codes(self):
        self.assertEqual(self.q(self.snapshot(0, pending=1, age=50, state=0, epoch=1))['Age'], -1)
        self.assertEqual(self.q(self.snapshot(0, pending=1, age=50, state=2, epoch=1))['Age'], -2)

    def test_missing_state_sample_makes_the_age_null(self):
        fields = [{'key': 'daily_charges_age_seconds', 'label': 'Daily charges', 'state_key': 'daily_charges_state'}]
        data = self.snapshot(0, daily_charges_age_seconds=5)
        self.assertEqual(query('ops-health.jq', data, FIELDS=fields)[0], {'Daily charges': None})
        data = self.snapshot(0, daily_charges_age_seconds=5, daily_charges_state=1)
        self.assertEqual(query('ops-health.jq', data, FIELDS=fields)[0], {'Daily charges': 5})

    def test_stale_missing_future_and_invalid_are_null(self):
        for data in (self.snapshot(400, pending=0, age=1, state=1, epoch=1), {}, self.snapshot(-300, pending=0, age=1, state=1, epoch=1)):
            with self.subTest(data=data):
                self.assertEqual(set(self.q(data).values()), {None})
        self.assertIsNone(self.q(self.snapshot(0, pending='x', age=1, state=1, epoch=1))['Pending'])
        self.assertIsNone(self.q(self.snapshot(0, pending=-1, age=1, state=1, epoch=1))['Pending'])

    def test_field_missing_from_the_newest_run_keeps_its_newest_fresh_sample(self):
        # FINAL3-1: Poll age is left out of a run while a poll is running; its sample of 2 minutes ago still shows.
        data = self.snapshot(0, pending=3)
        data['timeSeries'] += self.snapshot(120, age=40, state=1, epoch=7)['timeSeries']
        self.assertEqual(self.q(data), {'Pending': 3, 'Age': 40, 'When': 7000})
        # Older than 360 s: no report, never a stretched value.
        stale = self.snapshot(0, pending=3)
        stale['timeSeries'] += self.snapshot(400, age=40, state=1, epoch=7)['timeSeries']
        self.assertEqual(self.q(stale), {'Pending': 3, 'Age': None, 'When': None})

    def test_newest_fresh_sample_wins_and_state_comes_from_its_run(self):
        t_new, t_old = point(0, 0)['interval'], point(120, 0)['interval']
        rows = [series([{'interval': t_old, 'value': {'int64Value': '9'}}, {'interval': t_new, 'value': {'int64Value': '5'}}], field='pending'),
                series([{'interval': t_old, 'value': {'int64Value': '50'}}], field='age'),
                series([{'interval': t_new, 'value': {'int64Value': '0'}}], field='state')]
        # Pending: the newest of its own samples. Age: its run has no state sample (the state is from a newer run), so null.
        self.assertEqual(self.q({'timeSeries': rows}), {'Pending': 5, 'Age': None, 'When': None})

    def test_truncated_and_provider_error_fail_visibly(self):
        for data in FAILURES:
            with self.assertRaises(ValueError):
                self.q(data)


class GroupChatSelectors(unittest.TestCase):
    """R166: the group chat summary tiles (signed durations, the last-error text) and the backlog alert rule."""
    def snapshot(self, sample_age, **values):
        t = point(sample_age, 0)['interval']
        return {'timeSeries': [series([{'interval': t, 'value': {'int64Value': str(v)}}], field=k) for k, v in values.items()]}

    def test_signed_fields_keep_minus_one_and_others_do_not(self):
        fields = [{'key': 'wait_median_seconds', 'label': 'Median', 'signed': True}, {'key': 'waiting', 'label': 'Waiting'}]
        self.assertEqual(query('ops-health.jq', self.snapshot(0, wait_median_seconds=-1, waiting=0), FIELDS=fields)[0], {'Median': -1, 'Waiting': 0})
        self.assertEqual(query('ops-health.jq', self.snapshot(0, wait_median_seconds=640, waiting=3), FIELDS=fields)[0], {'Median': 640, 'Waiting': 3})
        self.assertEqual(query('ops-health.jq', self.snapshot(0, wait_median_seconds=-2, waiting=-1), FIELDS=fields)[0], {'Median': None, 'Waiting': None})
        self.assertEqual(query('ops-health.jq', self.snapshot(400, wait_median_seconds=-1, waiting=0), FIELDS=fields)[0], {'Median': None, 'Waiting': None})

    WORDS = {'MODEL_TIMEOUT': 'Model timeout', 'MODEL_OUTPUT_INVALID*': 'Bad summary', 'GROUP_NOT_FOUND': 'Group not found'}

    def error(self, data):
        return query('group-chat-error.jq', data, WORDS=self.WORDS)[0]['Last error']

    def test_last_error_text(self):
        self.assertEqual(self.error(self.snapshot(0, last_error_at=0)), 'None')
        at = int(time.time()) - 7300
        self.assertEqual(self.error(self.snapshot(0, last_error_at=at, **{'last_error:MODEL_TIMEOUT': 1})), 'Model timeout · 2 h')
        # UX-CSMON-10: only the most frequent code (rank 1), +N for the others, no "ago"; an unknown code is "Other error".
        three = self.snapshot(0, last_error_at=int(time.time()) - 90, **{'last_error:MODEL_OUTPUT_INVALID_POINT_AT_SIGN': 1, 'last_error:NEW_CODE': 2,
                                                                         'last_error:MODEL_TIMEOUT': 3})
        self.assertEqual(self.error(three), 'Bad summary +2 · 1 min')
        self.assertEqual(self.error(self.snapshot(0, last_error_at=int(time.time()) - 3 * 86400, **{'last_error:' + 'X' * 64: 1})), 'Other error · 3 d')
        # Every text the selector builds from the dashboard's own words fits the tile (the layout model checks the longest).
        words = __import__('re').findall(r"'([^']+)'(?=[,}])", (ROOT / 'dashboards/agent.cjs').read_text().split('const GROUP_CHAT_ERRORS = ')[1].split('};')[0])
        self.assertEqual(max(map(len, words + ['Other error'])), 15, 'at most 15 characters, the layout model\'s longest sample')
        self.assertIsNone(self.error(self.snapshot(400, last_error_at=0)), 'stale: No report')
        self.assertIsNone(self.error({'timeSeries': []}))
        for data in FAILURES:
            with self.assertRaises(ValueError):
                self.error(data)

    def test_r172_instagram_and_poll_codes_read_in_words_with_the_dashboard_map(self):
        source = (ROOT / 'dashboards/agent.cjs').read_text().split('const GROUP_CHAT_ERRORS = ')[1].split('};')[0]
        words = {(quoted or bare): text for quoted, bare, text in __import__('re').findall(r"(?:'([^']+)'|([A-Z][A-Z0-9_]*)): '([^']+)'", source)}
        at = int(time.time()) - 600
        # UX-GRAF-01: the same pattern as the model words (Model timeout / offline / error).
        for code, expected in (('INSTAGRAM_HTTP_500_2', 'IG error'), ('INSTAGRAM_HTTP_429_4', 'IG error'), ('INSTAGRAM_HTTP_503', 'IG error'),
                               ('INSTAGRAM_TIMEOUT', 'IG timeout'), ('INSTAGRAM_UNREACHABLE', 'IG offline'),
                               ('POLL_INVALID_PAGE', 'Chat read error'), ('POLL_HISTORY_PAGE_LIMIT', 'Chat read error'), ('MODEL_TIMEOUT', 'Model timeout'),
                               ('INSTAGRAM_SOMETHING_NEW', 'Other error'), ('UNKNOWN_CODE', 'Other error')):
            with self.subTest(code=code):
                text = query('group-chat-error.jq', self.snapshot(0, last_error_at=at, **{'last_error:' + code: 1}), WORDS=words)[0]['Last error']
                self.assertEqual(text, expected + ' · 10 min')
                self.assertLessEqual(len(expected), 15)

    def rule(self):
        owned = json.loads((ROOT.parents[2] / 'infrastructure/grafana/owned-services.tf.json').read_text())['resource']['grafana_rule_group']
        rules = [r for r in owned['performance']['rule'] if r['uid'] == 'mw-group-chat-backlog']
        self.assertEqual(len(rules), 1)
        return rules[0]

    def test_backlog_rule_settings(self):
        rule = self.rule()
        self.assertEqual((rule['name'], rule['for'], rule['no_data_state'], rule['exec_err_state'], rule['is_paused'], rule['condition']),
                         ('MW | Group chat summary backlog', '5m', 'KeepLast', 'KeepLast', False, 'C'))
        self.assertEqual(rule['notification_settings'], [{'contact_point': 'MW Performance IRM'}])
        self.assertEqual(rule['annotations']['summary'], 'A group chat has waited over 20 minutes for its summary')
        self.assertIn('Paused or no report does not page.', rule['annotations']['description'])
        model = json.loads(rule['data'][0]['model'])
        filter_ = urllib.parse.unquote(model['url'].split('filter=')[1].split('&')[0])
        self.assertIn('metric.labels.component = "group_chat_summary" AND metric.labels.field = "oldest_wait_seconds"', filter_)
        threshold = json.loads(rule['data'][2]['model'])
        self.assertEqual((threshold['type'], threshold['conditions'][0]['evaluator']), ('threshold', {'params': [0], 'type': 'gt'}))

    def test_backlog_rule_fires_only_over_twenty_minutes_from_a_fresh_sample(self):
        selector = json.loads(self.rule()['data'][0]['model'])['root_selector']
        value = lambda data: run(selector, data)[0]['value']
        self.assertEqual(value(self.snapshot(0, oldest_wait_seconds=1201)), 1)
        for wait in (1200, 0, -1):  # -1: nothing waits, or Paused (UX-CSMON-12)
            self.assertEqual(value(self.snapshot(0, oldest_wait_seconds=wait)), 0, wait)
        self.assertEqual(value(self.snapshot(400, oldest_wait_seconds=5000)), 0, 'stale: no page')
        self.assertEqual(value({'timeSeries': []}), 0, 'no report: no page')
        for data in FAILURES:
            with self.assertRaises(ValueError):
                run(selector, data)


class ReviewAppSelectors(unittest.TestCase):
    """R204: the Review app tiles (the collector's -1 and 0 survive the selector) and the two alert rules."""
    snapshot = GroupChatSelectors.snapshot
    RULES = {'mw-review-app-answer-waiting': ('MW | Review app answer waiting', '2m', 'oldest_wait_seconds', 180),
             'mw-review-app-projection-stale': ('MW | Review app projection stale', '4m', 'last_push_age_seconds', 600)}

    def tile(self, panel_id, data):
        panel = next(p for p in json.loads((DASHBOARDS / 'mw-agent.json').read_text())['spec']['panels'] if p['id'] == panel_id)
        target = [t for t in panel['targets'] if 'worker_timing' in urllib.parse.unquote(t['url'])][0]
        self.assertIn('metric.labels.component = "review_app"', urllib.parse.unquote(target['url']))
        return run(target['root_selector'], data)[0]

    def test_tiles_read_the_collector_fields(self):
        self.assertEqual(self.tile(37, self.snapshot(0, last_push_age_seconds=35, items_open=3)), {'Last update': 35, 'Items open': 3})
        self.assertEqual(self.tile(37, self.snapshot(0, last_push_age_seconds=-1, items_open=0)), {'Last update': -1, 'Items open': 0})  # Paused
        self.assertEqual(self.tile(38, self.snapshot(0, waiting=2, oldest_wait_seconds=70)), {'Not applied': 2, 'Oldest wait': 70})
        self.assertEqual(self.tile(38, self.snapshot(0, waiting=0, oldest_wait_seconds=-1)), {'Not applied': 0, 'Oldest wait': -1})
        self.assertEqual(self.tile(39, self.snapshot(0, accepted_24h=4, instagram_24h=2, refused_24h=1)), {'Accepted in app': 4, 'Refused in app': 1, 'On Instagram': 2})
        self.assertEqual(self.tile(40, self.snapshot(0, pickup_median_seconds=-1, pickup_max_seconds=31)), {'Median': -1, 'Longest': 31})
        self.assertEqual(self.tile(41, self.snapshot(0, watch_checks_24h=17280, watch_wakes_24h=0)), {'Checks': 17280, 'Wakes': 0})

    def test_a_missing_or_stale_field_reads_no_report(self):
        # No fresh waiting snapshot: the collector leaves the two fields out; a missing status file leaves the push age out.
        self.assertEqual(self.tile(38, self.snapshot(0, accepted_24h=1)), {'Not applied': None, 'Oldest wait': None})
        self.assertEqual(self.tile(37, self.snapshot(0, accepted_24h=1)), {'Last update': None, 'Items open': None})
        self.assertEqual(self.tile(40, self.snapshot(400, pickup_median_seconds=4, pickup_max_seconds=9)), {'Median': None, 'Longest': None})
        for data in FAILURES:
            with self.assertRaises(ValueError):
                self.tile(39, data)

    def test_watch_lane_reads_the_review_app_watch_health(self):
        panel = next(p for p in json.loads((DASHBOARDS / 'mw-agent.json').read_text())['spec']['panels'] if p['id'] == 9)
        lane = [t for t in panel['targets'] if t['columns'][1]['text'] == 'Review watch']
        self.assertEqual(len(lane), 1)
        self.assertIn('metric.labels.component = "review_app_watch"', urllib.parse.unquote(lane[0]['url']))

    def rule(self, uid):
        owned = json.loads((ROOT.parents[2] / 'infrastructure/grafana/owned-services.tf.json').read_text())['resource']['grafana_rule_group']
        rules = [r for r in owned['performance']['rule'] if r['uid'] == uid]
        self.assertEqual(len(rules), 1, uid)
        return rules[0]

    def test_rule_settings(self):
        backlog = GroupChatSelectors.rule(self)
        for uid, (name, wait, field, _) in self.RULES.items():
            with self.subTest(uid=uid):
                rule = self.rule(uid)
                self.assertEqual((rule['name'], rule['for'], rule['no_data_state'], rule['exec_err_state'], rule['is_paused'], rule['condition']),
                                 (name, wait, 'KeepLast', 'KeepLast', False, 'C'))
                self.assertEqual(rule['notification_settings'], [{'contact_point': 'MW Performance IRM'}])
                self.assertEqual(rule['labels'], backlog['labels'])
                self.assertEqual(rule['labels'].get('severity'), 'page')
                self.assertEqual(rule['annotations']['runbook_url'], 'https://monitor.mw-credit.com/d/mw-agent')
                self.assertTrue(rule['annotations']['description'].endswith('Paused or no report does not page.'))
                model = json.loads(rule['data'][0]['model'])
                filter_ = urllib.parse.unquote(model['url'].split('filter=')[1].split('&')[0])
                self.assertIn(f'metric.labels.component = "review_app" AND metric.labels.field = "{field}"', filter_)
                self.assertEqual(model['parser'], json.loads(backlog['data'][0]['model'])['parser'])
                # Reducer and threshold are the backlog rule's own.
                self.assertEqual([json.loads(d['model']).get('type') for d in rule['data'][1:]], [json.loads(d['model']).get('type') for d in backlog['data'][1:]])
                threshold = json.loads(rule['data'][2]['model'])
                self.assertEqual((threshold['type'], threshold['conditions'][0]['evaluator']), ('threshold', {'params': [0], 'type': 'gt'}))

    def test_rules_fire_only_over_the_limit_from_a_fresh_sample(self):
        for uid, (_, _, field, limit) in self.RULES.items():
            with self.subTest(uid=uid):
                selector = json.loads(self.rule(uid)['data'][0]['model'])['root_selector']
                value = lambda data: run(selector, data)[0]['value']
                self.assertEqual(value(self.snapshot(0, **{field: limit + 1})), 1)
                for seconds in (limit, 0, -1):  # -1: nothing waits, or Paused
                    self.assertEqual(value(self.snapshot(0, **{field: seconds})), 0, seconds)
                self.assertEqual(value(self.snapshot(400, **{field: limit * 10})), 0, 'stale: no page')
                self.assertEqual(value({'timeSeries': []}), 0, 'no report (a missing status file exports nothing): no page')
                for data in FAILURES:
                    with self.assertRaises(ValueError):
                        run(selector, data)


class GcpStatus(unittest.TestCase):
    def incident(self, product='Cloud Run', locations=(), end=None):
        return {'external_desc': 'Elevated errors', 'end': end, 'affected_products': [{'title': product}],
                'currently_affected_locations': [{'id': x} for x in locations],
                'most_recent_update': {'status': 'SERVICE_DISRUPTION', 'when': '2026-10-22T03:00:00+00:00'}}

    def status(self, data):
        return query('gcp-status.jq', data)[0]['status']

    def test_fresh_feed(self):
        self.assertEqual(self.status([]), 1)
        self.assertEqual(self.status([self.incident()]), 2)
        self.assertEqual(self.status([self.incident('Google Cloud SQL', ['asia-southeast1'])]), 2)
        self.assertEqual(self.status([self.incident('Vertex AI Gemini API', ['global'])]), 2)

    def test_unrelated_closed_or_elsewhere_is_no_incident(self):
        self.assertEqual(self.status([self.incident('BigQuery')]), 1)
        self.assertEqual(self.status([self.incident(end='2026-10-22T04:00:00+00:00')]), 1)
        self.assertEqual(self.status([self.incident(locations=['us-central1'])]), 1)

    def test_unreadable_feed_is_unknown(self):
        for data in ({}, {'error': 'unavailable'}, [{'affected_products': 'x'}], ['x']):
            with self.subTest(data=data):
                self.assertEqual(self.status(data), 4)


class BackupAge(unittest.TestCase):
    ROWS = [{'component': 'cloud_sql_backup', 'label': 'SQL', 'age': 'age_seconds', 'status': 'status', 'red': 108000},
            {'component': 'metabase_pitr', 'label': 'PITR', 'age': 'archive_age_seconds', 'status': 'status', 'status_is_state': True}]

    def q(self, data):
        return {r['Source']: (r['Age'], r['State']) for r in query('backup-age.jq', data, ROWS=self.ROWS)}

    def sample(self, component, age, **values):
        t = point(age, 0)['interval']
        return [series([{'interval': t, 'value': {'int64Value': str(v)}}], component=component, field=k) for k, v in values.items()]

    def test_fresh_within_and_beyond_grace(self):
        data = {'timeSeries': self.sample('cloud_sql_backup', 0, age_seconds=25200, status=1) + self.sample('metabase_pitr', 0, archive_age_seconds=720, status=2)}
        self.assertEqual(self.q(data), {'SQL': (25200, 1), 'PITR': (720, 2)})
        self.assertEqual(self.q({'timeSeries': self.sample('cloud_sql_backup', 0, age_seconds=120000, status=1)})['SQL'], (120000, 0))
        self.assertEqual(self.q({'timeSeries': self.sample('cloud_sql_backup', 0, age_seconds=100, status=0)})['SQL'], (100, 0))

    def test_stale_and_missing_are_unknown(self):
        self.assertEqual(self.q({'timeSeries': self.sample('cloud_sql_backup', 400, age_seconds=10, status=1)})['SQL'], (None, 4))
        self.assertEqual(self.q({}), {'SQL': (None, 4), 'PITR': (None, 4)})
        # A reported Unknown state (PITR status 4) or a missing status field shows no age.
        self.assertEqual(self.q({'timeSeries': self.sample('metabase_pitr', 0, archive_age_seconds=720, status=4)})['PITR'], (None, 4))
        self.assertEqual(self.q({'timeSeries': self.sample('cloud_sql_backup', 0, age_seconds=100)})['SQL'], (None, 4))

    def test_truncated_and_provider_error_fail_visibly(self):
        for data in FAILURES:
            with self.assertRaises(ValueError):
                self.q(data)


class Freshness(unittest.TestCase):
    def test_age_of_newest_point_and_missing(self):
        rows = query('freshness.jq', {'timeSeries': [series([point(400, 1), point(42, 1)])]}, LABEL='Collector')
        self.assertEqual(rows[0]['Source'], 'Collector')
        self.assertTrue(41 <= rows[0]['Age'] <= 44)
        self.assertEqual(query('freshness.jq', {}, LABEL='Collector')[0]['Age'], None)
        self.assertTrue(query('freshness.jq', {'timeSeries': [series([point(900, 1)])]}, LABEL='x')[0]['Age'] >= 900)

    def test_truncated_and_provider_error_fail_visibly(self):
        for data in FAILURES:
            with self.assertRaises(ValueError):
                query('freshness.jq', data, LABEL='x')


class Counters(unittest.TestCase):
    def test_sum_points(self):
        self.assertEqual(query('sum-points.jq', {'timeSeries': [series([point(0, 2), point(300, 3)]), series([point(0, 1)])]}), [{'value': 6}])
        self.assertEqual(query('sum-points.jq', {}), [])
        for data in FAILURES:
            with self.assertRaises(ValueError):
                query('sum-points.jq', data)

    def test_sum_by_label_uses_the_data_vocabulary(self):
        data = {'timeSeries': [series([point(0, 4)], warning='none'), series([point(0, 1), point(300, 1)], warning='non_thb'),
                               series([point(0, 1)], warning='none')]}
        self.assertEqual(query('sum-by-label.jq', data, LABEL='warning'), [{'Outcome': 'none', 'Count': 5}, {'Outcome': 'non_thb', 'Count': 2}])
        self.assertEqual(query('sum-by-label.jq', {}, LABEL='warning'), [])
        for data in FAILURES:
            with self.assertRaises(ValueError):
                query('sum-by-label.jq', data, LABEL='warning')


def dist(counts, layout, mean=None):
    """One aligned DELTA distribution point; bucketCounts as Cloud Monitoring sends them (int64 strings, trailing zeros cut)."""
    value = {'count': str(sum(counts)), 'bucketOptions': layout, 'bucketCounts': [str(c) for c in counts]}
    if mean is not None:
        value['mean'] = mean
    return {'interval': {'endTime': stamp(0)}, 'value': {'distributionValue': value}}


LATENCY = {'exponentialBuckets': {'numFiniteBuckets': 20, 'growthFactor': 1.5, 'scale': 1000}}
ROUNDS = {'linearBuckets': {'numFiniteBuckets': 17, 'width': 1, 'offset': 0}}


class ChatSelectors(unittest.TestCase):
    """R093: the in-app chat's median turn time and rounds (merged log-based distributions) and last turn age."""
    def median(self, data, mode='interpolate', scale='1000', label='Median turn'):
        return query('distribution-median.jq', data, LABEL=label, MODE=mode, SCALE=scale)

    def test_median_merges_every_point_and_interpolates_in_the_middle_bucket(self):
        # Three turns over two points (and two revisions): 9 s and 12 s in one point, 40 s in another. Buckets
        # [7.59, 11.39) s, [11.39, 17.09) s, [38.4, 57.7) s; the middle rank 1.5 falls halfway into the second.
        data = {'timeSeries': [series([dist([0, 0, 0, 0, 0, 0, 1, 1], LATENCY, 10500)]), series([dist([0] * 10 + [1], LATENCY, 40000)])]}
        self.assertAlmostEqual(self.median(data)[0]['Median turn'], (1000 * 1.5 ** 6 + 1000 * 1.5 ** 7) / 2 / 1000)

    def test_one_turn_is_its_exact_time_and_none_is_null(self):
        self.assertEqual(self.median({'timeSeries': [series([dist([0] * 7 + [1], LATENCY, 12345)])]}), [{'Median turn': 12.345}])
        self.assertEqual(self.median({}), [{'Median turn': None}])
        self.assertEqual(self.median({'timeSeries': [series([dist([], LATENCY)])]}), [{'Median turn': None}])

    def test_overflow_and_underflow_buckets(self):
        # Every turn past the last finite bucket: the median is that bucket's lower bound, never infinite.
        self.assertAlmostEqual(self.median({'timeSeries': [series([dist([0] * 21 + [2], LATENCY)])]})[0]['Median turn'], 1.5 ** 20)
        # Under one second: inside [0, 1 s).
        self.assertAlmostEqual(self.median({'timeSeries': [series([dist([2], LATENCY)])]})[0]['Median turn'], 0.5)

    def test_rounds_take_the_whole_number_of_the_middle_turn(self):
        rounds = {'timeSeries': [series([dist([0, 0, 0, 2, 0, 1], ROUNDS)])]}  # rounds 2, 2 and 4
        self.assertEqual(self.median(rounds, mode='lower', scale='1', label='Median rounds'), [{'Median rounds': 2}])
        self.assertEqual(self.median({'timeSeries': [series([dist([0, 0, 0, 0, 0, 3], ROUNDS)])]}, mode='lower', scale='1', label='Median rounds'), [{'Median rounds': 4}])

    def test_failures_fail_visibly(self):
        for data in FAILURES:
            with self.assertRaises(ValueError):
                self.median(data)
        mixed = {'timeSeries': [series([dist([1], LATENCY)]), series([dist([1], ROUNDS)])]}
        with self.assertRaises(ValueError):
            self.median(mixed)

    def test_last_turn_age_ignores_zero_points(self):
        rows = query('last-count-age.jq', {'timeSeries': [series([point(4000, 1), point(60, 0)], code='ok'), series([point(900, 2)], code='INTERNAL')]}, LABEL='Last turn')
        self.assertTrue(899 <= rows[0]['Last turn'] <= 902)
        self.assertEqual(query('last-count-age.jq', {'timeSeries': [series([point(60, 0)])]}, LABEL='Last turn'), [{'Last turn': None}])
        self.assertEqual(query('last-count-age.jq', {}, LABEL='Last turn'), [{'Last turn': None}])
        for data in FAILURES:
            with self.assertRaises(ValueError):
                query('last-count-age.jq', data, LABEL='Last turn')


class CloudRunByService(unittest.TestCase):
    def data(self):
        def s(name, pts):
            return {'resource': {'labels': {'service_name': name}}, 'points': [{'interval': {'endTime': stamp(a)}, 'value': {'doubleValue': v}} for a, v in pts]}
        return {'timeSeries': [s('mw-credit-app-read-prod', [(600, 0.2), (0, 0.4)]), s('mw-credit-app-jobs-dev', [])]}

    def test_last_sum_and_absent_services(self):
        self.assertEqual(query('cloudrun-by-service.jq', self.data(), COLUMN='CPU p95', MODE='last'), [{'Service': 'read-prod', 'CPU p95': 0.4}])
        self.assertAlmostEqual(query('cloudrun-by-service.jq', self.data(), COLUMN='Billable', MODE='sum')[0]['Billable'], 0.6)
        self.assertEqual(query('cloudrun-by-service.jq', {}, COLUMN='x', MODE='last'), [])
        for bad in FAILURES:
            with self.assertRaises(ValueError):
                query('cloudrun-by-service.jq', bad, COLUMN='x', MODE='last')


class CostQueries(unittest.TestCase):
    def test_gcp_by_service(self):
        def row(*values):
            return {'f': [{'v': v} for v in values]}
        data = {'jobComplete': True, 'rows': [row('Cloud Run', '1.5', '-0.5', 'SGD'), row('Cloud SQL', '4.0', '0', 'SGD')]}
        self.assertEqual(query('gcp-by-service.jq', data),
                         [{'Service': 'Cloud SQL', 'SGD': 4.0}, {'Service': 'Cloud Run', 'SGD': 1.5}, {'Service': 'Credits', 'SGD': -0.5}])
        self.assertEqual(query('gcp-by-service.jq', {'jobComplete': True, 'rows': [row(None, None, None, 'SGD')]}), [])
        for bad in ({'jobComplete': False}, {'jobComplete': True, 'pageToken': 'x'}, {'jobComplete': True, 'rows': [row('Cloud Run', '1', '0', 'USD')]}):
            with self.assertRaises(ValueError):
                query('gcp-by-service.jq', bad)


def budget(name='Budget-GCP', projects=None, amount=None, period='MONTH'):
    """Shape of the live list response (22 Oct 2026): no projects filter, units a string, nanos absent when 0."""
    f = {'calendarPeriod': period, 'creditTypesTreatment': 'INCLUDE_ALL_CREDITS'}
    if projects is not None:
        f['projects'] = list(projects)
    return {'name': 'billingAccounts/0125EC-78CB0F-A74AAD/budgets/026a78dc-' + name.lower(), 'displayName': name, 'budgetFilter': f,
            'amount': amount or {'specifiedAmount': {'currencyCode': 'SGD', 'units': '20'}},
            'thresholdRules': [{'spendBasis': 'CURRENT_SPEND', 'thresholdPercent': p} for p in (0.5, 0.9, 1)]}


class BudgetQuery(unittest.TestCase):
    """budget.jq on the Cloud Billing Budget API v1 list response."""
    def q(self, data):
        return query('budget.jq', data)

    def test_specified_monthly_budget(self):
        self.assertEqual(self.q({'budgets': [budget()]}), [{'Name': 'Budget-GCP', 'Kind': 'specified', 'SGD': 20, 'Scope': 'whole billing account'}])
        cents = budget(amount={'specifiedAmount': {'currencyCode': 'SGD', 'units': '20', 'nanos': 500000000}}, projects=['projects/737787224638'])
        self.assertEqual(self.q({'budgets': [cents]})[0], {'Name': 'Budget-GCP', 'Kind': 'specified', 'SGD': 20.5, 'Scope': 'projects projects/737787224638'})

    def test_two_budgets_keep_budget_gcp(self):
        other = budget('Other', amount={'specifiedAmount': {'currencyCode': 'SGD', 'units': '99'}})
        self.assertEqual(self.q({'budgets': [other, budget()]})[0]['SGD'], 20)
        with self.assertRaises(ValueError):
            self.q({'budgets': [budget(), budget()]})

    def test_none_is_no_budget_not_zero(self):
        for data in ({}, {'budgets': []}, {'budgets': [budget('Other')]}):
            self.assertEqual(self.q(data), [{'Name': None, 'Kind': 'none', 'SGD': None, 'Scope': None}])

    def test_last_period_amount_has_no_fixed_amount(self):
        self.assertEqual(self.q({'budgets': [budget(amount={'lastPeriodAmount': {}})]}),
                         [{'Name': 'Budget-GCP', 'Kind': 'last period', 'SGD': None, 'Scope': 'whole billing account'}])

    def test_non_sgd_non_monthly_truncated_and_error_fail_visibly(self):
        bad = ({'budgets': [budget(amount={'specifiedAmount': {'currencyCode': 'USD', 'units': '20'}})]},
               {'budgets': [budget(amount={'specifiedAmount': {'units': '20'}})]},
               {'budgets': [budget(period='QUARTER')]},
               {'budgets': [budget()], 'nextPageToken': 'more'},
               {'error': {'code': 403, 'message': 'denied', 'status': 'PERMISSION_DENIED'}},
               {'budgets': {}}, [])
        for data in bad:
            with self.assertRaises(ValueError, msg=data):
                self.q(data)


class AnthropicCost(unittest.TestCase):
    """anthropic-cost-detail.jq on the Admin API cost report: amounts are US cents as decimal strings."""
    def q(self, data):
        return query('anthropic-cost-detail.jq', data)

    def bucket(self, day, *results):
        return {'starting_at': '2026-11-%02dT00:00:00Z' % day, 'ending_at': '2026-11-%02dT00:00:00Z' % (day + 1), 'results': list(results)}

    def cost(self, cents, model='claude-opus-5-5', cost_type='tokens', token_type='output_tokens'):
        return {'currency': 'USD', 'amount': cents, 'model': model, 'cost_type': cost_type, 'token_type': token_type, 'description': 'x'}

    def test_sums_days_per_model_and_type_largest_first_in_dollars(self):
        rows = self.q({'data': [self.bucket(1, self.cost('123.5'), self.cost('10', token_type='cache_read_input_tokens')),
                                self.bucket(2),
                                self.bucket(3, self.cost('76.5'), self.cost('7', model=None, cost_type='web_search', token_type=None))],
                       'has_more': False, 'next_page': None})
        self.assertEqual(rows, [{'Model': 'claude-opus-5-5', 'Type': 'tokens · output_tokens', 'USD': 2},
                                {'Model': 'claude-opus-5-5', 'Type': 'tokens · cache_read_input_tokens', 'USD': 0.1},
                                {'Model': '—', 'Type': 'web_search', 'USD': 0.07}])

    def test_no_spending_is_no_rows(self):
        self.assertEqual(self.q({'data': [self.bucket(1), self.bucket(2)], 'has_more': False}), [])

    def test_truncated_report_fails_visibly(self):
        with self.assertRaises(ValueError):
            self.q({'data': [self.bucket(1, self.cost('5'))], 'has_more': True, 'next_page': 'page_x'})


class AnthropicCostMonth(unittest.TestCase):
    """anthropic-cost-month.jq (owner, 8 November 2026): the current UTC calendar month against the US$200 limit,
    from a rolling 31 days of complete UTC days (the live report rounds the start up and the end down)."""
    LIMIT = 200

    def q(self, data):
        return query('anthropic-cost-month.jq', data, LIMIT=self.LIMIT)

    def bucket(self, day, *cents, month=None):
        start = (month or dt.datetime.now(dt.timezone.utc).date().replace(day=1)).replace(day=day)
        return {'starting_at': start.isoformat() + 'T00:00:00Z', 'ending_at': (start + dt.timedelta(days=1)).isoformat() + 'T00:00:00Z',
                'results': [{'currency': 'USD', 'amount': c, 'model': None, 'cost_type': None, 'token_type': None, 'description': None} for c in cents]}

    def previous(self, *cents):
        """Buckets of the last days of the month before, as a rolling 31-day window returns them."""
        last = dt.datetime.now(dt.timezone.utc).date().replace(day=1) - dt.timedelta(days=1)
        return [self.bucket(last.day - i, c, month=last) for i, c in enumerate(cents)]

    def test_month_to_date_and_share_of_limit(self):
        rows = self.q({'data': [self.bucket(1, '123.5', '10'), self.bucket(1), self.bucket(1, '557.5')], 'has_more': False, 'next_page': None})
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(rows[0]['USD'], 6.91)
        self.assertAlmostEqual(rows[0]['Share'], 6.91 / 200 * 100)

    def test_previous_month_buckets_are_dropped(self):
        rows = self.q({'data': self.previous('900', '4000', '12345') + [self.bucket(1, '100')], 'has_more': False})
        self.assertEqual(rows, [{'USD': 1, 'Share': 0.5}])

    def test_empty_current_month_is_zero_percent(self):
        # On the 1st (UTC) the window holds only the month before: 0, never the previous month and never no data.
        self.assertEqual(self.q({'data': self.previous('900', '4000'), 'has_more': False}), [{'USD': 0, 'Share': 0}])
        self.assertEqual(self.q({'data': [self.bucket(1)], 'has_more': False}), [{'USD': 0, 'Share': 0}])
        self.assertEqual(self.q({'data': [], 'has_more': False}), [{'USD': 0, 'Share': 0}])

    def test_over_limit_exceeds_100_percent(self):
        row = self.q({'data': self.previous('99999') + [self.bucket(1, '15000'), self.bucket(1, '10000.5')], 'has_more': False})[0]
        self.assertAlmostEqual(row['USD'], 250.005)
        self.assertGreater(row['Share'], 100)
        self.assertAlmostEqual(row['Share'], 125.0025)

    def test_truncated_or_unreadable_report_fails_visibly(self):
        for bad in ({'data': [self.bucket(1, '5')], 'has_more': True, 'next_page': 'page_x'},
                    {'type': 'error', 'error': {'type': 'invalid_request_error', 'message': 'Invalid date range: ending date must be after starting date'}}):
            with self.assertRaises(ValueError, msg=bad):
                self.q(bad)


class RailwayStatus(unittest.TestCase):
    """railway-status.jq on railway.instatus.com/summary.json (live shape when healthy: page only)."""
    UP = {'page': {'name': 'Railway', 'url': 'https://status.railway.com', 'status': 'UP'}}

    def q(self, data):
        return query('railway-status.jq', data)[0]['status']

    def test_up_is_no_incident(self):
        self.assertEqual(self.q(self.UP), 1)
        self.assertEqual(self.q(dict(self.UP, activeIncidents=[], activeMaintenances=[{'name': 'Later', 'status': 'NOTSTARTEDYET'}])), 1)

    def test_has_issues_and_incidents(self):
        partial = {'name': 'Builds delayed', 'impact': 'PARTIALOUTAGE', 'status': 'INVESTIGATING'}
        self.assertEqual(self.q({'page': dict(self.UP['page'], status='HASISSUES')}), 2)
        self.assertEqual(self.q(dict(self.UP, activeIncidents=[partial])), 2)
        rows = query('railway-status.jq', {'page': dict(self.UP['page'], status='HASISSUES'), 'activeIncidents': [partial]})
        self.assertEqual(rows[0]['details'], 'Builds delayed · PARTIALOUTAGE')
        self.assertEqual(self.q({'page': dict(self.UP['page'], status='HASISSUES'), 'activeIncidents': [dict(partial, impact='MAJOROUTAGE')]}), 0)

    def test_maintenance(self):
        self.assertEqual(self.q({'page': dict(self.UP['page'], status='UNDERMAINTENANCE')}), 3)
        self.assertEqual(self.q(dict(self.UP, activeMaintenances=[{'name': 'DB upgrade', 'status': 'INPROGRESS'}])), 3)

    def test_unreadable_feed(self):
        up = self.UP
        for data in ({}, [], {'page': {}}, {'page': {'status': 1}}, dict(up, activeIncidents={}), {'page': dict(up['page'], status='SOMETHINGNEW')}):
            self.assertEqual(self.q(data), 4, data)


class AnthropicStatus(unittest.TestCase):
    """anthropic-status.jq on status.claude.com/api/v2/summary.json (Statuspage; live shape of 12 November 2026,
    trimmed): only the Claude API component k8w3r06qmzrp counts."""
    API = {'id': 'k8w3r06qmzrp', 'name': 'Claude API (api.anthropic.com)', 'status': 'operational', 'group': False}
    OTHER = {'id': 'rwppv331jlwc', 'name': 'claude.ai', 'status': 'operational', 'group': False}

    def data(self, api='operational', other='operational', incidents=(), maintenances=()):
        return {'page': {'id': 'tymt9n04zgry', 'name': 'Claude', 'url': 'https://status.claude.com'},
                'status': {'indicator': 'none', 'description': 'All Systems Operational'},
                'components': [dict(self.OTHER, status=other), dict(self.API, status=api)],
                'incidents': list(incidents), 'scheduled_maintenances': list(maintenances)}

    def incident(self, impact='minor', status='investigating', components=None):
        return {'name': 'Elevated errors', 'impact': impact, 'status': status,
                'components': [self.API] if components is None else components}

    def q(self, data):
        return query('anthropic-status.jq', data)[0]['status']

    def test_operational_is_no_incident(self):
        self.assertEqual(self.q(self.data()), 1)
        self.assertEqual(query('anthropic-status.jq', self.data())[0]['details'], 'Claude API: operational.')
        # Another component's trouble does not count.
        self.assertEqual(self.q(self.data(other='major_outage', incidents=[self.incident('critical', components=[self.OTHER])])), 1)
        self.assertEqual(self.q(self.data(incidents=[self.incident(status='resolved')])), 1)

    def test_incident_open(self):
        self.assertEqual(self.q(self.data(incidents=[self.incident()])), 2)
        self.assertEqual(self.q(self.data(incidents=[self.incident('major', 'monitoring')])), 2)
        for state in ('degraded_performance', 'partial_outage'):
            self.assertEqual(self.q(self.data(api=state)), 2, state)
        self.assertEqual(query('anthropic-status.jq', self.data(incidents=[self.incident()]))[0]['details'], 'Elevated errors · minor')

    def test_major_outage(self):
        self.assertEqual(self.q(self.data(api='major_outage')), 0)
        self.assertEqual(self.q(self.data(incidents=[self.incident('critical')])), 0)

    def test_maintenance(self):
        work = {'name': 'Database upgrade', 'status': 'in_progress', 'components': [self.API]}
        self.assertEqual(self.q(self.data(maintenances=[work])), 3)
        self.assertEqual(self.q(self.data(maintenances=[dict(work, status='verifying')])), 3)
        self.assertEqual(self.q(self.data(api='under_maintenance')), 3)
        self.assertEqual(self.q(self.data(maintenances=[dict(work, status='scheduled')])), 1)
        self.assertEqual(self.q(self.data(maintenances=[dict(work, components=[self.OTHER])])), 1)

    def test_unreadable_feed(self):
        good = self.data()
        missing = dict(good, components=[self.OTHER])
        for data in ({}, [], dict(good, components={}), dict(good, incidents='x'), dict(good, scheduled_maintenances={}), missing,
                     dict(good, components=[self.OTHER, dict(self.API, status=None)]), self.data(api='something_new')):
            self.assertEqual(self.q(data), 4, data)


class ProviderModel(unittest.TestCase):
    """provider-model.jq: newest run's provider code and its model:<id> field as one text value."""
    @staticmethod
    def data(code, model=None, age=0, model_age=None):
        rows = [series([point(age, code)], field='provider')]
        if model:
            rows.append(series([point(age if model_age is None else model_age, 1)], field='model:' + model))
        return {'timeSeries': rows}

    def q(self, data):
        return query('provider-model.jq', data)[0]['Provider']

    def test_provider_and_model(self):
        self.assertEqual(self.q(self.data(1, 'gemini-3.5-flash-lite')), 'Gemini · gemini-3.5-flash-lite')
        self.assertEqual(self.q(self.data(2, 'gpt-5.5')), 'Codex · gpt-5.5')
        self.assertEqual(self.q(self.data(3)), 'Claude')

    def test_model_of_an_older_run_is_not_shown(self):
        self.assertEqual(self.q(self.data(1, 'gemini-2.5-flash', age=0, model_age=600)), 'Gemini')

    def test_stale_unknown_and_failures(self):
        self.assertIsNone(self.q(self.data(1, 'gemini-3.5-flash-lite', age=400)))
        self.assertIsNone(self.q(self.data(9)))
        self.assertIsNone(self.q({}))
        for bad in FAILURES:
            with self.assertRaises(ValueError):
                query('provider-model.jq', bad)


def sgt_midnight_ms(date):
    return int(dt.datetime(date.year, date.month, date.day, tzinfo=dt.timezone(dt.timedelta(hours=8))).timestamp()) * 1000


def merge_by_time(frames):
    """Grafana merge on the shared Time field: one row per date, null where a frame has no row."""
    names = [n for f in frames for n in f['fields']]
    rows = {}
    for f in frames:
        for r in f['rows']:
            rows.setdefault(r['Time'], {n: None for n in names}).update(r)
    return {'fields': ['Time'] + [n for n in names if n != 'Time'], 'rows': [rows[t] for t in sorted(rows)]}


def binary(frame, alias, left, op, right):
    """Grafana calculateField binary: no field when an input field is missing; JS null arithmetic otherwise."""
    if left not in frame['fields'] or right not in frame['fields']:
        return
    frame['fields'].append(alias)
    for r in frame['rows']:
        a, b = r[left] or 0, r[right] or 0
        r[alias] = a + b if op == '+' else a * b


class GeneratedSelectors(unittest.TestCase):
    """Composite selectors exactly as the builder wrote them into the dashboards."""
    def panel(self, uid, pid):
        spec = json.loads((DASHBOARDS / (uid + '.json')).read_text())['spec']
        for p in spec['panels']:
            if p['id'] == pid:
                return p
            for c in p.get('panels', []):
                if c['id'] == pid:
                    return c
        raise KeyError(pid)

    def test_provider_status_reads_railway_not_openai(self):
        for uid, pid in (('mw-now', 17), ('mw-agent', 11)):
            t = self.panel(uid, pid)['targets']
            self.assertEqual((t[0]['url'], t[0]['datasource']['uid']), ('https://railway.instatus.com/summary.json', 'cfz10a9eaokjkd'))
            self.assertEqual(run(t[0]['root_selector'], RailwayStatus.UP)[0]['status'], 1)
            self.assertEqual(t[1]['url'], 'https://status.cloud.google.com/incidents.json')
        # R143: the Agent panel adds Anthropic through the same credential-free datasource as Railway; Now is unchanged.
        agent, now = self.panel('mw-agent', 11)['targets'], self.panel('mw-now', 17)['targets']
        self.assertEqual((agent[2]['url'], agent[2]['datasource']['uid']), ('https://status.claude.com/api/v2/summary.json', 'cfz10a9eaokjkd'))
        self.assertEqual(run(agent[2]['root_selector'], AnthropicStatus().data())[0]['status'], 1)
        self.assertEqual(len(now), 2)
        for uid in ('mw-now', 'mw-agent', 'mw-pwa', 'mw-infra', 'mw-cost'):
            self.assertNotIn('openai', (DASHBOARDS / (uid + '.json')).read_text().lower(), uid)

    def test_receipt_first_time_right_reads_only_the_agent_function(self):
        # R177: Agent 34 and 35 read mw_agent through mw-agent-receipts, and only monitoring.receipt_ftr_daily_v1().
        import re
        for pid in (34, 35):
            targets = self.panel('mw-agent', pid)['targets']
            self.assertEqual([(t['datasource']['uid'], t['format'], t['rawQuery']) for t in targets], [('mw-agent-receipts', 'table', True)])
            sql = targets[0]['rawSql']
            self.assertEqual(re.findall(r'[a-z_]+\.[a-z_0-9]+\(', sql), ['monitoring.receipt_ftr_daily_v1('], pid)
            self.assertNotRegex(sql, r'(?i)\b(insert|update|delete|runtime\.|audit\.)', pid)
        chart = self.panel('mw-agent', 34)
        self.assertIn("(day::timestamp AT TIME ZONE 'Asia/Bangkok') AS \"time\"", chart['targets'][0]['rawSql'])
        self.assertEqual(chart['timeFrom'], '30d')  # R178: last 30 days by default
        # R180: tile 35 is yesterday's breakdown, one named row per category in a fixed order, none on an empty day.
        tile = self.panel('mw-agent', 35)
        sql = tile['targets'][0]['rawSql']
        self.assertEqual(tile['type'], 'bargauge')
        self.assertIn("f.day = (now() AT TIME ZONE 'Asia/Bangkok')::date - 1 AND f.genuine > 0", sql)
        self.assertTrue(sql.endswith('ORDER BY v.ord'))
        self.assertEqual(tile['transformations'][0]['id'], 'rowsToFields')
        self.assertIn({'fieldName': 'Color', 'handlerKey': 'color'}, tile['transformations'][0]['options']['mappings'])
        self.assertNotIn('color', tile['fieldConfig']['defaults'])
        self.assertEqual(tile['fieldConfig']['defaults']['noValue'], 'No genuine slips yesterday')

    def test_metabase_charts_send_one_railway_call(self):
        # R090: one call per chart (both services aliased, usage and limit together), one row per timestamp.
        data = {'data': {
            'Metabase': [{'measurement': 'MEMORY_USAGE_GB', 'values': [{'ts': 200, 'value': 1.8}, {'ts': 100, 'value': 1.7}]},
                         {'measurement': 'MEMORY_LIMIT_GB', 'values': [{'ts': 100, 'value': 2}, {'ts': 200, 'value': 2}]}],
            'Postgres': [{'measurement': 'MEMORY_USAGE_GB', 'values': [{'ts': 100, 'value': 0.3}]},
                         {'measurement': 'MEMORY_LIMIT_GB', 'values': [{'ts': 100, 'value': 0.5}]}]}}
        for pid, usage, limit in ((14, 'CPU_USAGE', 'CPU_LIMIT'), (15, 'MEMORY_USAGE_GB', 'MEMORY_LIMIT_GB')):
            targets = self.panel('mw-infra', pid)['targets']
            self.assertEqual(len(targets), 1, pid)
            query = json.loads(targets[0]['url_options']['data'])['query']
            self.assertEqual(query.count('metrics('), 2, pid)
            self.assertEqual(query.count('measurements:[' + usage + ',' + limit + ']'), 2, pid)
            self.assertEqual([c['text'] for c in targets[0]['columns']], ['Time', 'Metabase', 'Postgres', 'Metabase limit', 'Postgres limit'])
        rows = run(targets[0]['root_selector'], data)
        self.assertEqual(rows, [{'time': 100000, 'Metabase': 1.7, 'Metabase limit': 2, 'Postgres': 0.3, 'Postgres limit': 0.5},
                                {'time': 200000, 'Metabase': 1.8, 'Metabase limit': 2}])
        with self.assertRaises(ValueError):
            run(targets[0]['root_selector'], {'errors': [{'message': 'rate limited'}]})

    def test_recognizer_shows_provider_and_model(self):
        for uid, pid, component in (('mw-pwa', 33, 'recognizer'), ('mw-agent', 12, 'recognizer')):
            p = self.panel(uid, pid)
            t = next(x for x in p['targets'] if x['columns'][0]['selector'] == 'Provider')
            self.assertIn('metric.labels.component = "' + component + '"', urllib.parse.unquote(t['url']))
            self.assertEqual(run(t['root_selector'], ProviderModel.data(1, 'gemini-3.5-flash-lite')), [{'Provider': 'Gemini · gemini-3.5-flash-lite'}])
            self.assertRegex('Provider', p['options']['reduceOptions']['fields'].strip('/'))

    def test_chat_tiles_read_the_merged_distributions(self):
        latency = {'timeSeries': [series([dist([0] * 7 + [1], LATENCY, 12000)]), series([dist([0] * 7 + [1], LATENCY, 13000)])]}
        for uid, pid, ref in (('mw-now', 5, 'C'), ('mw-pwa', 43, 'D')):
            sel = self.rows(uid, pid)[ref]['root_selector']
            # Two turns (two revisions) in [11.39, 17.09) s: the middle rank is halfway into that bucket.
            self.assertAlmostEqual(run(sel, latency)[0]['Median turn'], (1.5 ** 6 + 1.5 ** 7) / 2)
        rounds = self.rows('mw-pwa', 43)['C']['root_selector']
        self.assertEqual(run(rounds, {'timeSeries': [series([dist([0, 0, 0, 1], ROUNDS)])]}), [{'Median rounds': 2}])
        last = self.rows('mw-now', 5)['D']['root_selector']
        self.assertEqual(run(last, {}), [{'Last turn': None}])
        failed = self.rows('mw-now', 5)['B']['root_selector']
        self.assertEqual(run(failed, {'timeSeries': [series([point(0, 1), point(300, 2)], code='TURN_TIMEOUT')]}), [{'value': 3}])
        self.assertEqual(run(failed, {}), [])

    def test_chat_outcomes_and_models_come_from_the_labels(self):
        data = {'timeSeries': [series([point(0, 3)], code='ok', model='gemini-4-argon'), series([point(0, 1)], code='TURN_TIMEOUT', model='gemini-4-argon'),
                               series([point(0, 2)], code='ok', model='gemini-3.8-flash')]}
        self.assertEqual(run(self.panel('mw-pwa', 41)['targets'][0]['root_selector'], data), [{'Outcome': 'ok', 'Count': 5}, {'Outcome': 'TURN_TIMEOUT', 'Count': 1}])
        self.assertEqual(run(self.panel('mw-pwa', 44)['targets'][0]['root_selector'], data), [{'Outcome': 'gemini-4-argon', 'Count': 4}, {'Outcome': 'gemini-3.8-flash', 'Count': 2}])

    def test_notifications_age_from_scheduler_buckets(self):
        sel = self.panel('mw-now', 7)['targets'][1]['root_selector']
        self.assertEqual(run(sel, {}), [{'Notifications': None}])
        ok = {'timeSeries': [series([point(0, 1)], status='', http_status='200')]}
        self.assertIsInstance(run(sel, ok)[0]['Notifications'], int)
        bad = {'timeSeries': [series([point(0, 1)], status='UNAVAILABLE', http_status='503')]}
        self.assertEqual(run(sel, bad)[0]['Notifications'], -1)
        with self.assertRaises(ValueError):
            run(sel, {'nextPageToken': 'x'})

    def test_prod_only_panels_are_empty_on_dev(self):
        sel = self.panel('mw-pwa', 21)['targets'][0]['root_selector']
        self.assertEqual(run(sel.replace('${env}', 'dev'), {}), [])
        self.assertEqual(set(run(sel.replace('${env}', 'prod'), {})[0].values()), {None})

    def test_scan_keeps_the_newest_completion_in_the_window(self):
        sel = self.panel('mw-now', 4)['targets'][0]['root_selector']
        self.assertEqual(sel, self.panel('mw-agent', 1)['targets'][0]['root_selector'])
        done = int(time.time()) - 720
        # A scan is running now (last_completion 0 in the newest run); the previous completion 12 minutes ago is kept.
        data = {'timeSeries': [series([point(240, 1), point(0, 1)], field='status'),
                               series([point(240, done), point(0, 0)], field='last_completion')]}
        self.assertEqual(run(sel, data), [{'details': 'Last scan completion', 'status': '1|' + ict(done)}])
        # Freshness unchanged: a stale status sample gives no time; no positive completion gives none either.
        stale = {'timeSeries': [series([point(400, 1)], field='status'), series([point(400, done)], field='last_completion')]}
        self.assertEqual(run(sel, stale)[0]['status'], None)
        self.assertEqual(run(sel, {'timeSeries': [series([point(0, 1)], field='status'), series([point(0, 0)], field='last_completion')]})[0]['status'], '1|no run')
        with self.assertRaises(ValueError):
            run(sel, {'nextPageToken': 'x'})

    def test_metabase_backup_rows_carry_their_age(self):
        targets = {t['refId']: t for t in self.panel('mw-now', 19)['targets']}
        targets = [targets['S'], targets['B'], targets['C']]
        created = stamp(5 * 3600)
        data = {'data': {'volumeInstanceBackupScheduleList': [{'id': 'd', 'kind': 'DAILY', 'cron': '0 3 * * *', 'retentionSeconds': 604800, 'createdAt': stamp(864000)},
                                                              {'id': 'w', 'kind': 'WEEKLY', 'cron': '0 4 * * 0', 'retentionSeconds': 2419200, 'createdAt': stamp(864000)}],
                         'volumeInstanceBackupList': [{'scheduleId': 'd', 'createdAt': created}, {'scheduleId': 'w', 'createdAt': stamp(3 * 86400)}]}}
        daily, weekly = run(targets[1]['root_selector'], data)[0], run(targets[2]['root_selector'], data)[0]
        self.assertEqual((daily['Source'], daily['State']), ('Metabase daily', 1))
        self.assertAlmostEqual(daily['Age'], 5 * 3600, delta=5)
        self.assertEqual(weekly['Source'], 'Metabase weekly')
        self.assertAlmostEqual(weekly['Age'], 3 * 86400, delta=5)
        # No scheduled snapshot or an API error: no age, and the state says why (never OK without an age).
        none = run(targets[1]['root_selector'], {'data': {'volumeInstanceBackupScheduleList': data['data']['volumeInstanceBackupScheduleList'], 'volumeInstanceBackupList': []}})[0]
        self.assertEqual((none['Age'], none['State']), (None, 0))
        err = run(targets[1]['root_selector'], {'errors': [{'message': 'x'}]})[0]
        self.assertEqual((err['Age'], err['State']), (None, 4))

    def test_backup_rows_stay_when_the_railway_read_fails(self):
        # FINAL4-4: the fixed source list merges with the frames by Source; a failed query (no frame) leaves
        # its row with no age and no state (shown as — and Unknown), in the fixed order.
        targets = {t['refId']: t for t in self.panel('mw-now', 19)['targets']}
        sources = run(targets['S']['root_selector'], json.loads(targets['S']['data']))
        collector = run(targets['A']['root_selector'], {'timeSeries': [series([point(0, 3600)], component='cloud_sql_backup', field='age_seconds'),
                                                                        series([point(0, 1)], component='cloud_sql_backup', field='status')]})
        rows = {r['Source']: dict(r) for r in sources}
        for frame in (collector,):  # B and C (Railway) failed: no frames
            for r in frame:
                rows[r['Source']].update(r)
        self.assertEqual(list(rows), ['Cloud SQL backup', 'Debian snapshot', 'Metabase daily', 'Metabase weekly', 'PITR archive', 'Audit retention'])
        self.assertEqual(rows['Metabase daily'], {'Source': 'Metabase daily'})
        self.assertEqual(rows['Metabase weekly'], {'Source': 'Metabase weekly'})
        mappings = next(o for o in self.panel('mw-now', 19)['fieldConfig']['overrides'] if o['matcher']['options'] == 'State')['properties']
        null_text = [m['options']['result']['text'] for p in mappings if p['id'] == 'mappings' for m in p['value'] if m['type'] == 'special']
        self.assertEqual(null_text, ['Unknown'])

    def test_payment_stage_selectors(self):
        p = self.panel('mw-now', 4)
        scan = run(p['targets'][0]['root_selector'], {})
        self.assertEqual([r['status'] for r in scan], [None])
        done = int(time.time()) - 90
        fresh = {'timeSeries': [series([point(0, v)], field=k) for k, v in (('status', 1), ('last_completion', done), ('running', 0))]}
        self.assertEqual(run(p['targets'][0]['root_selector'], fresh), [{'details': 'Last scan completion', 'status': '1|' + ict(done)}])
        stage = run(p['targets'][1]['root_selector'], {})
        self.assertEqual(stage, [{'2 · Extract · waiting': None}])

    def test_pipeline_stages_are_coloured_by_their_rules(self):
        # COLOUR-2: "<state code>|<value>"; 0 red, 1 green, 2 orange, shown on its state colour.
        def snap(**fields):
            return {'timeSeries': [series([point(30, v)], field=k) for k, v in dict(status=1, **fields).items()]}
        def stage(uid, pid, ref, data):
            return list(run(self.rows(uid, pid)[ref]['root_selector'], data)[0].values())[0]
        # Extraction waiting: green unless the oldest waiting image is older than 600 s (stalled).
        self.assertEqual(stage('mw-now', 4, 'B', snap(pending_images=3, oldest_pending_seconds=120)), '1|3')
        self.assertEqual(stage('mw-agent', 1, 'B', snap(pending_images=3, oldest_pending_seconds=900)), '2|3')
        # Holds, unconfirmed postings, notification failures: green at 0, red above.
        self.assertEqual(stage('mw-now', 4, 'C', snap(unnotified_holds=0)), '1|0')
        self.assertEqual(stage('mw-agent', 1, 'F', snap(failed_notifications=2)), '0|2')
        # Reviews: overdue count orange above 0 (Now); waiting green unless one is overdue (Agent).
        self.assertEqual(stage('mw-now', 4, 'D', snap(overdue_reviews=1)), '2|1')
        self.assertEqual(stage('mw-agent', 1, 'D', snap(pending_reviews=4, overdue_reviews=0)), '1|4')
        self.assertEqual(stage('mw-agent', 1, 'D', snap(pending_reviews=4, overdue_reviews=1)), '2|4')
        # Paused or stale telemetry: no value (shown as —), never green.
        self.assertIsNone(stage('mw-now', 4, 'C', {'timeSeries': [series([point(30, 3)], field='status'), series([point(30, 0)], field='unnotified_holds')]}))
        self.assertIsNone(stage('mw-now', 4, 'C', {'timeSeries': [series([point(400, 1)], field='status'), series([point(400, 0)], field='unnotified_holds')]}))
        # Scan: the IG polling state colours the time.
        scan = self.rows('mw-now', 4)['A']['root_selector']
        degraded = {'timeSeries': [series([point(0, 2)], field='status'), series([point(0, 1761100000)], field='last_completion')]}
        self.assertEqual(run(scan, degraded)[0]['status'], '2|' + ict(1761100000))
        self.assertEqual(run(scan, {'timeSeries': [series([point(0, 0)], field='status')]})[0]['status'], '0|no run')

    def test_metabase_probe_details_are_one_line(self):
        targets = self.panel('mw-infra', 17)['targets']
        fresh = {'timeSeries': [series([point(0, v)], field=k) for k, v in (('status', 1), ('http_code', 200), ('duration_ms', 412))]}
        platform = run(targets[0]['root_selector'], fresh)[0]
        self.assertEqual(platform, {'status': 1, 'details': '▦ Platform — Healthy · HTTP 200 · 412 ms'})
        self.assertEqual(run(targets[0]['root_selector'], {})[0]['details'], '▦ Platform — Unknown · HTTP Unavailable · Unavailable')
        pitr = {'timeSeries': [series([point(0, v)], field=k) for k, v in
                               (('status', 1), ('last_archived', int(time.time()) - 120), ('archive_age_seconds', 120), ('backup_sets', 2))]}
        self.assertEqual(run(targets[6]['root_selector'], pitr)[0]['details'], '🛡 PITR archive — Healthy · lag 2 minutes')
        backups = {'data': {'volumeInstanceBackupScheduleList': [{'id': 's', 'kind': 'DAILY', 'cron': '0 3 * * *', 'retentionSeconds': 604800, 'createdAt': stamp(864000)}],
                            'volumeInstanceBackupList': [{'scheduleId': 's', 'createdAt': stamp(7300)}]}}
        self.assertEqual(run(targets[4]['root_selector'], backups)[0]['details'], '💾 Daily backup — Healthy · 2 hours old')
        for t in targets:
            self.assertNotIn('\n', run(t['root_selector'], {})[0]['details'])

    def rows(self, uid, pid):
        return {t['refId']: t for t in self.panel(uid, pid)['targets']}

    def lanes(self, uid, pid):
        """Timeline rows by lane name (R093 inserted Chat API, so the query letters moved)."""
        return {t['columns'][1]['text']: t for t in self.panel(uid, pid)['targets']}

    def at(self, sel, start, data):
        """Run a row selector with ${__from} = start (epoch s); times back as epoch s."""
        out = run(sel.replace('${__from}', str(start * 1000)), data)
        return [(int(dt.datetime.strptime(r['time'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=dt.timezone.utc).timestamp()), r['value']) for r in out]

    def assert_starts_at(self, events, start):
        self.assertEqual(events[0][0], start, 'row starts exactly at the range start')
        self.assertTrue(all(start <= t <= time.time() + 1 for t, _ in events), 'no event before the start or after now')

    def test_state_rows_start_at_the_range_start(self):
        rows = self.rows('mw-now', 1)
        start = int(time.time()) - 3 * 3600
        def p(t, v, kind='int64Value'):
            return {'interval': {'endTime': dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')},
                    'value': {kind: v if kind == 'boolValue' else str(v)}}
        # Collector row (Hosting): the last report before the start is carried to the start.
        ev = self.at(rows['A']['root_selector'], start, {'timeSeries': [series([p(start - 100, 1), p(start - 40, 2), p(start + 20, 1)])]})
        self.assertEqual(ev[:2], [(start, 2), (start + 20, 1)])
        self.assert_starts_at(ev, start)
        # Aligned Cloud SQL row: the 300 s bucket ending 4 min after the start would otherwise start the row late.
        sql = self.at(self.lanes('mw-now', 1)['Cloud SQL']['root_selector'], start, {'timeSeries': [series([p(start - 60, True, 'boolValue'), p(start + 240, True, 'boolValue')])]})
        self.assertEqual(sql[:2], [(start, 1), (start + 240, 1)])
        self.assert_starts_at(sql, start)
        # Stale carried state becomes null, never a stretched old state; nothing before the start is null too.
        stale = self.at(rows['A']['root_selector'], start, {'timeSeries': [series([p(start - 1000, 1), p(start + 600, 1)])]})
        self.assertEqual(stale[:2], [(start, None), (start + 600, 1)])
        empty = self.at(rows['A']['root_selector'], start, {'timeSeries': [series([p(start + 60, 0)])]})
        self.assertEqual(empty[:2], [(start, None), (start + 60, 0)])
        self.assertEqual(self.at(rows['A']['root_selector'], start, {})[0], (start, None))
        # Generated row, stale tail: a last report 20 minutes old ends 360 s later, Unknown from there to now.
        tail = self.at(rows['A']['root_selector'], start, {'timeSeries': [series([p(int(time.time()) - 1200, 1)])]})
        self.assertEqual([v for _, v in tail], [None, 1, None, None])
        self.assertEqual(tail[2][0] - tail[1][0], 360)
        self.assertAlmostEqual(tail[3][0], time.time(), delta=2)
        # Webhook (raw 5-minute checks, 720 s bound): a check 5 minutes before the start carries in.
        edge = self.rows('mw-now', 16)
        hook = self.at(edge['A']['root_selector'], start, {'timeSeries': [series([p(start - 290, True, 'boolValue'), p(start + 10, True, 'boolValue')])]})
        self.assertEqual(hook[:2], [(start, 1), (start + 10, 1)])
        with self.assertRaises(ValueError):
            run(rows['A']['root_selector'].replace('${__from}', str(start * 1000)), {'nextPageToken': 'x'})

    def test_notify_worker_bucket_straddling_the_start_aligns(self):
        sel = self.lanes('mw-now', 1)['Notify worker']['root_selector']
        start = int(time.time()) - 3 * 3600
        def bucket(end, status=''):
            return series([{'interval': {'endTime': dt.datetime.fromtimestamp(end, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')},
                            'value': {'int64Value': '5'}}], status=status, http_status='200')
        # The bucket ending 3 minutes after the start begins 2 minutes before it: moved to the start, not sticking out left.
        # The every-minute job's state holds 2 minutes past its last bucket, then the lane is empty (TIMELINE-GAP).
        ev = self.at(sel, start, {'timeSeries': [bucket(start + 180), bucket(start + 480)]})
        self.assertEqual(ev, [(start, 1), (start + 180, 1), (start + 600, None)])
        # A bucket whose hold ended before the start carries nothing: its closing null is the carried event.
        old = self.at(sel, start, {'timeSeries': [bucket(start - 600), bucket(start + 420, 'UNAVAILABLE')]})
        self.assertEqual(old, [(start, None), (start + 120, 0), (start + 540, None)])
        self.assert_starts_at(old, start)
        # A bucket starting exactly at the start is the carried event itself.
        self.assertEqual(self.at(sel, start, {'timeSeries': [bucket(start + 300)]}), [(start, 1), (start + 420, None)])

    def test_daily_and_hourly_jobs_carry_their_last_run_into_the_range(self):
        rows = self.rows('mw-pwa', 20)
        start = int(time.time()) - 3 * 3600
        def bucket(end):
            return series([{'interval': {'endTime': dt.datetime.fromtimestamp(end, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')},
                            'value': {'int64Value': '1'}}], status='', http_status='200')
        # Daily charges ran 20 h before the range: its state holds (25 h) through the whole range, no gap, no label.
        daily = self.at(rows['B']['root_selector'].replace('${env}', 'prod'), start, {'timeSeries': [bucket(start - 72000)]})
        self.assertEqual(daily, [(start, 1)])
        # Recent analytics ran 70 min before the range: past its 65-minute hold, so the lane starts empty.
        hourly = self.at(rows['C']['root_selector'].replace('${env}', 'prod'), start, {'timeSeries': [bucket(start - 4200), bucket(start + 600)]})
        self.assertEqual(hourly[:2], [(start, None), (start + 300, 1)])

    def test_cost_budget_cell_and_line(self):
        cell = self.panel('mw-cost', 8)['targets'][0]['root_selector']
        self.assertEqual(run(cell, {'budgets': [budget()]}), [{'Category': 'Reported costs', 'Budget': 'S$20.00 / month · Budget-GCP · whole billing account'}])
        cents = budget(amount={'specifiedAmount': {'currencyCode': 'SGD', 'units': '12', 'nanos': 50000000}})
        self.assertEqual(run(cell, {'budgets': [cents]})[0]['Budget'], 'S$12.05 / month · Budget-GCP · whole billing account')
        self.assertEqual(run(cell, {})[0]['Budget'], 'no budget')
        self.assertEqual(run(cell, {'budgets': [budget(amount={'lastPeriodAmount': {}})]})[0]['Budget'], 'last period amount · Budget-GCP · whole billing account')
        line = next(t for t in self.panel('mw-cost', 6)['targets'] if t['refId'] == 'F')['root_selector']
        rows = run(line, {'budgets': [budget()]})
        self.assertEqual(len(rows), 32)
        for r in rows:
            d = dt.datetime.fromtimestamp(r['Time'] / 1000, dt.timezone(dt.timedelta(hours=8)))
            self.assertEqual((d.hour, d.minute), (12, 0), 'bars at Singapore noon')
            first = d.date().replace(day=1)
            days = ((first + dt.timedelta(days=32)).replace(day=1) - first).days
            self.assertAlmostEqual(r['Budget'], 20 / days)
        self.assertEqual(run(line, {}), [])
        self.assertEqual(run(line, {'budgets': [budget(amount={'lastPeriodAmount': {}})]}), [])
        for bad in ({'nextPageToken': 'x'}, {'error': {'message': 'denied'}}, {'budgets': [budget(amount={'specifiedAmount': {'currencyCode': 'USD', 'units': '1'}})]}):
            for sel in (cell, line):
                with self.assertRaises(ValueError):
                    run(sel, bad)
        # The line is labelled billing account: a budget narrowed to a project fails visibly, the cell names its scope.
        narrowed = {'budgets': [budget(projects=['projects/737787224638'])]}
        with self.assertRaises(ValueError):
            run(line, narrowed)
        self.assertEqual(run(cell, narrowed)[0]['Budget'], 'S$20.00 / month · Budget-GCP · projects projects/737787224638')

    def test_cost_daily_chart_joins_by_singapore_date(self):
        # Owner, 8 November 2026: Azure removed, so GCP and the budget line only (SGD, no conversion).
        targets = {t['refId']: t for t in self.panel('mw-cost', 6)['targets']}
        today = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date()
        day = today - dt.timedelta(days=3)
        midnight = sgt_midnight_ms(day)
        key = midnight + 12 * 3600 * 1000  # FINAL2-8: each date at Singapore noon, so the first bar is not cut
        gcp = {'jobComplete': True, 'rows': [{'f': [{'v': '%.7E' % (midnight / 1000)}, {'v': '3'}, {'v': '-1'}, {'v': v}, {'v': 'S'}, {'v': 'R'}, {'v': 'SGD'}]} for v in ('2', '0.5')]}
        self.assertEqual(sorted(targets), ['C', 'F'], 'GCP and the budget line; no Azure, Railway or FX query')
        rows = run(targets['C']['root_selector'], gcp)
        self.assertEqual([r['Time'] for r in rows], [key], 'keyed by the Singapore date')
        self.assertAlmostEqual(rows[0]['GCP'], 2.5)
        m = merge_by_time([{'fields': ['Time', 'GCP'], 'rows': rows},
                           {'fields': ['Time', 'GCP budget (billing account) / day'],
                            'rows': [{'Time': r['Time'], 'GCP budget (billing account) / day': r['Budget']} for r in run(targets['F']['root_selector'], {'budgets': [budget()]})]}])
        self.assertEqual(next(r for r in m['rows'] if r['Time'] == key)['GCP'], 2.5, 'GCP bar on the budget line\'s date row')
        for bad in ({'jobComplete': True, 'pageToken': 'x'}, {'jobComplete': True, 'rows': [{'f': [{'v': '1'}] * 6 + [{'v': 'USD'}]}]}):
            with self.assertRaises(ValueError):
                run(targets['C']['root_selector'], bad)

    def test_cost_claude_api_tile_uses_the_month_selector(self):
        t = self.panel('mw-cost', 65)['targets'][0]
        self.assertEqual(t['root_selector'], (ROOT / 'anthropic-cost-month.jq').read_text().replace('__LIMIT__', '200'))
        self.assertNotIn('group_by', t['url'])
        self.assertEqual(run(t['root_selector'], {'data': [AnthropicCostMonth().bucket(1, '5000')], 'has_more': False}), [{'USD': 50, 'Share': 25}])

if __name__ == '__main__':
    unittest.main()
