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


def bkk(clock, days=0):
    """Epoch of HH:MM[:SS] Asia/Bangkok on 23 December 2026 plus days (a fixed synthetic day)."""
    parts = [int(x) for x in clock.split(':')] + [0]
    return int(dt.datetime(2026, 12, 23, tzinfo=dt.timezone.utc).timestamp()) + days * 86400 - 25200 + parts[0] * 3600 + parts[1] * 60 + parts[2]


def run_at(code, now, data):
    return run('def now: %d;\n%s' % (now, code), data)


def muse(*samples):
    """Synthetic Muse report points: (job, field, end time epoch, value)."""
    found = {}
    for job, field, t, value in samples:
        end = dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        found.setdefault((job, field), []).append({'interval': {'startTime': end, 'endTime': end}, 'value': {'int64Value': str(value)}})
    return {'timeSeries': [{'metric': {'labels': {'environment': 'prod', 'job': j, 'field': f}}, 'points': points[::-1]} for (j, f), points in found.items()]}


def report(job, t, ok=True, state=None, **fields):
    """One report's points: reported_at always, last_ok_at when it was ok."""
    values = {'reported_at': t, 'state': state if state is not None else (1 if ok else 0), **({'last_ok_at': t} if ok else {}), **fields}
    return [(job, k.replace('__', ':'), t, v) for k, v in values.items()]


class MuseAlerts(unittest.TestCase):
    """R242: the four Muse rules. Fixtures: never reported, healthy, each failure, just after midnight (Asia/Bangkok)."""
    RULES = {'mw-muse-message-failed': ('MW | Muse message failed or unconfirmed', '0s', 'muse-message-alert.jq', 86400),
             'mw-muse-ack-stopped': ('MW | Muse acknowledgments stopped', '2m', 'muse-ack-alert.jq', 604800),
             'mw-muse-daily-incomplete': ('MW | Muse daily amounts incomplete', '2m', 'muse-daily-alert.jq', 604800),
             'mw-muse-job-missed': ('MW | Muse job missed', '2m', 'muse-job-alert.jq', 604800)}

    def rule(self, uid):
        owned = json.loads((ROOT.parents[2] / 'infrastructure/grafana/owned-services.tf.json').read_text())['resource']['grafana_rule_group']
        return next(r for r in owned['performance']['rule'] if r['uid'] == uid)

    def test_embedded_selectors_are_the_canonical_files(self):
        # The rule's jq lives in a file and is copied into owned-services.tf.json; Terraform needs $${ for a literal ${.
        files = {'afz3o5cmmfabkb': 'debian-alert.jq', **{uid: r[2] for uid, r in self.RULES.items()}}
        for uid, file in files.items():
            with self.subTest(file=file):
                selector = json.loads(self.rule(uid)['data'][0]['model'])['root_selector']
                self.assertEqual(selector.replace('$${', '${'), (ROOT / file).read_text().rstrip('\n'), 'copy ' + file + ' into its rule')
        self.assertNotIn('codex', json.dumps(self.rule('afz3o5cmmfabkb')))
        self.assertEqual(len(run((ROOT / 'debian-alert.jq').read_text(), {})), 9)

    def test_rule_settings(self):
        backlog = GroupChatSelectors.rule(self)
        for uid, (name, wait, _, window) in self.RULES.items():
            with self.subTest(uid=uid):
                rule = self.rule(uid)
                self.assertEqual((rule['name'], rule['for'], rule['no_data_state'], rule['exec_err_state'], rule['is_paused'], rule['condition']),
                                 (name, wait, 'OK', 'KeepLast', False, 'C'))
                self.assertEqual((rule['notification_settings'], rule['labels'], rule['data'][1:]), (backlog['notification_settings'], backlog['labels'], backlog['data'][1:]))
                self.assertEqual(rule['annotations']['runbook_url'], 'https://monitor.mw-credit.com/d/mw-agent')
                self.assertEqual(rule['data'][0]['relative_time_range'], [{'from': window, 'to': 0}])
                url = json.loads(rule['data'][0]['model'])['url']
                self.assertIn('interval.startTime=$${__timeFrom:date:iso}&interval.endTime=$${__timeTo:date:iso}', url)
                filter_ = urllib.parse.unquote(url.split('filter=')[1].split('&')[0])
                self.assertTrue(filter_.startswith('metric.type = "custom.googleapis.com/mw_resource_monitoring/muse" AND resource.type = "global" AND metric.labels.environment = "prod" AND '))
                # Only the rules that read epoch seconds may use aligned maxima; counts are read raw.
                self.assertEqual('alignmentPeriod=1800s&aggregation.perSeriesAligner=ALIGN_MAX' in url, uid in ('mw-muse-ack-stopped', 'mw-muse-job-missed'))

    def firing(self, uid, now, *reports):
        selector = json.loads(self.rule(uid)['data'][0]['model'])['root_selector']
        rows = run_at(selector, now, muse(*[p for r in reports for p in r]))
        self.assertTrue(all(set(r) in ({'job', 'value'}, {'problem', 'value'}) and r['value'] in (0, 1) for r in rows), rows)
        return [r.get('job', r.get('problem')) for r in rows if r['value']]

    def test_never_reported_never_fires_and_errors_fail(self):
        for uid in self.RULES:
            for now in (bkk('00:01'), bkk('12:50'), bkk('23:50')):
                self.assertEqual(self.firing(uid, now), [], uid)
            selector = json.loads(self.rule(uid)['data'][0]['model'])['root_selector']
            self.assertGreaterEqual(len(run(selector, {})), 2, 'always a row per instance, so an alert resolves')
            for data in FAILURES:
                with self.assertRaises(ValueError):
                    run(selector, data)

    def test_message_failed_or_unconfirmed(self):
        f = lambda now, *r: self.firing('mw-muse-message-failed', now, *r)
        ack = lambda clock, failed, unconfirmed, days=0: report('payment_ack', bkk(clock, days), failed=failed, unconfirmed=unconfirmed)
        self.assertEqual(f(bkk('10:05'), ack('09:00', 0, 0), ack('10:00', 0, 0)), [], 'healthy')
        self.assertEqual(f(bkk('10:05'), ack('09:00', 0, 0), ack('10:00', 1, 0)), ['acknowledgments'])
        self.assertEqual(f(bkk('10:05'), ack('09:00', 1, 0), ack('10:00', 1, 1)), ['acknowledgments'])
        self.assertEqual(f(bkk('10:05'), ack('09:00', 0, 1), ack('10:00', 1, 0)), [], 'the same message, unconfirmed then failed')
        self.assertEqual(f(bkk('11:05'), ack('09:00', 0, 0), ack('10:00', 1, 0), ack('11:00', 1, 0)), [], 'an hour after the rise')
        self.assertEqual(f(bkk('10:05'), ack('09:30', 0, 1), ack('10:00', 0, 0)), [], 'reconciled')
        self.assertEqual(f(bkk('10:05'), ack('08:00', 2, 0), ack('09:30', 0, 0), ack('10:00', 1, 0)), ['acknowledgments'], 'a new one after a drop')
        # The first report of the day counts from 0; a field missing from one report keeps its last value.
        self.assertEqual(f(bkk('12:40'), report('daily_amount', bkk('12:35'), failed=2)), ['daily amounts'])
        self.assertEqual(f(bkk('10:05'), ack('08:00', 0, 1), report('payment_ack', bkk('09:30'), failed=0), ack('10:00', 0, 1)), [])
        # Midnight: yesterday's total is not a drop or a rise of today; a failure just before midnight still pages.
        self.assertEqual(f(bkk('00:05', 1), ack('20:00', 3, 0), ack('23:57', 3, 0), ack('00:02', 0, 0, 1)), [])
        self.assertEqual(f(bkk('00:05', 1), ack('20:00', 3, 0), ack('23:57', 4, 0), ack('00:02', 0, 0, 1)), ['acknowledgments'])
        self.assertEqual(f(bkk('01:05', 1), ack('20:00', 3, 0), ack('23:57', 4, 0), ack('00:59', 0, 0, 1)), [])

    def test_acknowledgments_stopped(self):
        f = lambda now, *r: self.firing('mw-muse-ack-stopped', now, *r)
        now = bkk('00:10', 1)  # just after midnight: ages do not restart
        self.assertEqual(f(now, report('payment_ack', now - 1500), report('ack_detector', now - 600)), [], 'healthy')
        self.assertEqual(f(now, report('payment_ack', now - 1801), report('ack_detector', now - 600)), ['acknowledgments'])
        self.assertEqual(f(now, report('payment_ack', now - 60), report('ack_detector', now - 901)), ['new payment check'])
        self.assertEqual(f(now, report('payment_ack', now - 60), report('ack_detector', now - 960), report('ack_detector', now - 60, ok=False)), ['new payment check'], 'reports, but only failures')
        self.assertEqual(f(now, report('payment_ack', now - 60)), [], 'the detector is not set up yet')
        self.assertEqual(f(now, report('payment_ack', now - 60, ok=False)), [], 'first report failed: measured from it')
        self.assertEqual(f(now, report('payment_ack', now - 2000, ok=False), report('payment_ack', now - 60, ok=False)), ['acknowledgments'], 'never succeeded')

    def test_daily_amounts_incomplete(self):
        f = lambda now, *r: self.firing('mw-muse-daily-incomplete', now, *r)
        at = lambda clock, days=0, **fields: report('daily_amount', bkk(clock, days), **fields)
        before = at('20:05', -1, main_started_at=bkk('12:30', -1), main_done_at=bkk('12:50', -1), final_done_at=bkk('20:05', -1), unreached=2)
        start = at('12:30:10', state=4, main_started_at=bkk('12:30'))
        done = at('12:52', main_started_at=bkk('12:30'), main_done_at=bkk('12:52'), unreached=0)
        final = at('20:06', final_done_at=bkk('20:06'), unreached=0)
        for clock, reports in (('00:01', []), ('12:44', []), ('12:46', [start]), ('13:29', [start]), ('13:31', [start, done]), ('20:14', [start, done]), ('23:59', [start, done, final])):
            self.assertEqual(f(bkk(clock), before, *reports), [], clock)
        self.assertEqual(f(bkk('12:46'), before), ['main run not started by 12:45'])
        self.assertEqual(f(bkk('13:31'), before), ['main run not started by 12:45'], 'one page, not two')
        self.assertEqual(f(bkk('13:31'), before, start), ['main run not finished by 13:30'])
        self.assertEqual(f(bkk('20:16'), before, start, done), ['no final run by 20:15'])
        self.assertEqual(f(bkk('15:00'), before, start, done, at('14:00', unreached=1)), ['borrowers not reached'])
        self.assertEqual(f(bkk('16:00'), before, start, done, at('14:00', unreached=1), at('15:00', unreached=0)), [], 'the newest count')
        self.assertEqual(f(bkk('00:01', 1), start, done, at('23:00', unreached=1)), [], 'a new day')
        self.assertEqual(f(bkk('23:00'), start, at('14:00', unreached=1)), [], 'the set-up day is silent')

    def test_job_missed(self):
        f = lambda now, *r: self.firing('mw-muse-job-missed', now, *r)
        monitor = lambda now, age=60: report('group_monitor', now - age)
        now = bkk('00:05', 1)
        fixed = [report('ig_photo_sync', bkk('06:10')), report('evening_close', bkk('22:05')), report('ack_unverified_list', bkk('22:10'))]
        self.assertEqual(f(now, monitor(now, 1700), report('pin_mismatch', bkk('19:00')), *fixed), [], 'healthy just after midnight')
        self.assertEqual(f(now, monitor(now, 1801), *fixed), ['group monitor'])
        self.assertEqual(f(bkk('12:59'), report('pin_mismatch', bkk('22:00', -1))), [], 'not checked before 13:00')
        self.assertEqual(f(bkk('13:01'), report('pin_mismatch', bkk('22:00', -1))), ['amount check'])
        self.assertEqual(f(bkk('13:01'), report('pin_mismatch', bkk('10:05'))), [])
        for job, name, limit, early in (('ig_photo_sync', 'profile sync', '07:01', '06:59'), ('evening_close', 'evening close', '23:46', '23:44'),
                                        ('ack_unverified_list', 'unverified list', '22:31', '22:29')):
            with self.subTest(job=job):
                yesterday, now = report(job, bkk('06:00', -1)), bkk(limit)
                self.assertEqual(f(now, yesterday), [name])
                self.assertEqual(f(bkk(early), yesterday), [])
                self.assertEqual(f(now, yesterday, report(job, bkk('06:00'))), [])
                self.assertEqual(f(now, yesterday, report(job, bkk('06:00'), ok=False)), [name], 'a failed run is not a successful one')
                self.assertEqual(f(now, report(job, bkk('06:00'), ok=False)), [], 'the set-up day is silent')


class MuseTiles(unittest.TestCase):
    """R242: the Muse tile on Now (18) and the Muse row on Agent (46-54), exactly as the builder wrote them."""
    def tile(self, uid, pid, now, *reports, target=0):
        panel = GeneratedSelectors.panel(self, uid, pid)
        rows = run_at(panel['targets'][target]['root_selector'], now, muse(*[p for r in reports for p in r]))
        self.assertEqual(len(rows), 1)
        self.assertEqual(list(rows[0]), [c['selector'] for c in panel['targets'][target]['columns']])
        return rows[0]

    def test_before_the_first_report_everything_is_no_report(self):
        for uid, pid, targets in (('mw-now', 18, 2), ('mw-agent', 47, 1), ('mw-agent', 48, 1), ('mw-agent', 49, 1), ('mw-agent', 50, 1), ('mw-agent', 51, 1), ('mw-agent', 52, 1), ('mw-agent', 53, 1), ('mw-agent', 54, 1)):
            for t in range(targets):
                self.assertEqual(set(self.tile(uid, pid, bkk('10:00'), target=t).values()), {None}, (uid, pid, t))
            for data in FAILURES:
                with self.assertRaises(ValueError):
                    run(GeneratedSelectors.panel(self, uid, pid)['targets'][0]['root_selector'], data)

    def test_totals_count_today_only(self):
        ack = lambda clock, days=0, **f: report('payment_ack', bkk(clock, days), **f)
        full = dict(sent=8, failed=0, unconfirmed=1, awaiting_approval=2)
        want = {'Acknowledged': 8, 'Failed': 0, 'Unconfirmed': 1, 'Waiting for approval': 2}
        self.assertEqual(self.tile('mw-agent', 47, bkk('10:00'), ack('09:00', sent=5, failed=0), ack('09:55', **full)), want)
        self.assertEqual(self.tile('mw-agent', 47, bkk('00:03', 1), ack('23:58', **full)), dict.fromkeys(want), 'yesterday is never shown as today')
        self.assertEqual(self.tile('mw-agent', 47, bkk('00:03', 1), ack('23:58', **full), ack('00:02', 1, sent=0))['Acknowledged'], 0)
        self.assertEqual(self.tile('mw-now', 18, bkk('14:00'), ack('13:55', **full), report('daily_amount', bkk('12:50'), failed=2, unconfirmed=0), target=1),
                         {'Acknowledged today': 8, 'Failed or unconfirmed': 3, 'Waiting for approval': 2})

    def test_daily_amounts_before_the_first_run_is_none_today(self):
        last = report('daily_amount', bkk('20:05', -1), sent=30, held=1, unreached=0, failed=0, unconfirmed=0)
        self.assertEqual(set(self.tile('mw-agent', 50, bkk('09:00'), last).values()), {-1})
        now = self.tile('mw-agent', 50, bkk('13:00'), last, report('daily_amount', bkk('12:50'), sent=28, held=2, unreached=1, failed=1, unconfirmed=1))
        self.assertEqual(now, {'Sent': 28, 'Held': 2, 'Not reached': 1, 'Failed or unconfirmed': 2})

    def test_fast_path_takes_one_newest_sample_and_waits_must_be_fresh(self):
        both = [report('ack_detector', bkk('09:50'), triggers_waiting=1, oldest_trigger_seconds=40, fast_path=6, fallbacks=1),
                report('payment_ack', bkk('09:55'), triggers_waiting=0, oldest_trigger_seconds=0, fast_path=7, fallbacks=1)]
        self.assertEqual(self.tile('mw-agent', 49, bkk('10:00'), *both), {'Payments waiting': 0, 'Oldest waiting': 0, 'Answered at once': 7, 'Left to 5-min job': 1})
        self.assertEqual(self.tile('mw-agent', 49, bkk('11:00'), *both), {'Payments waiting': None, 'Oldest waiting': None, 'Answered at once': 7, 'Left to 5-min job': 1})

    def test_connection_and_last_send_error_in_words(self):
        now = bkk('10:00')
        self.assertEqual(self.tile('mw-agent', 51, now, report('group_monitor', now - 60, connected=1)), {'Connected': 1, 'Last send error': 'None'})
        failed = report('payment_ack', now - 7300, connected=1, last_send_error__RATE_LIMITED_429=1)
        self.assertEqual(self.tile('mw-agent', 51, now, failed, report('payment_ack', now - 60, connected=0)), {'Connected': 0, 'Last send error': 'Rate limited · 2 h'})
        self.assertEqual(self.tile('mw-agent', 51, now, failed)['Connected'], None, 'over an hour old')
        self.assertEqual(self.tile('mw-agent', 51, now, report('payment_ack', now - 90, last_send_error__NEW=1))['Last send error'], 'Other error · 1 min')

    def test_profile_sync_age(self):
        self.assertEqual(self.tile('mw-agent', 52, bkk('10:00'), report('ig_photo_sync', bkk('06:00')), report('ig_photo_sync', bkk('09:00'), ok=False)), {'Last sync': 14400})

    def test_sends_in_the_last_24_hours(self):
        sends = lambda pid, now, *r: self.tile('mw-agent', pid, now, *r)['Sends']
        ack = lambda clock, days, sent, unconfirmed=0, took=20, **f: report('payment_ack', bkk(clock, days), sent=sent, unconfirmed=unconfirmed, duration_seconds=took, **f)
        yesterday = [ack('00:05', 0, 0), ack('09:00', 0, 4), ack('15:00', 0, 7), ack('23:55', 0, 9)]
        self.assertEqual(sends(53, bkk('00:02', 1), *yesterday), 9, 'just after midnight nothing has left the window')
        today = [ack('00:05', 1, 0), ack('11:55', 1, 3)]
        self.assertEqual(sends(53, bkk('12:00', 1), *yesterday, *today), 8, '3 today and the 5 after 12:00 yesterday')
        self.assertEqual(sends(53, bkk('12:00', 1), *yesterday, *today, ack('11:58', 1, 3, 1)), 9, 'a message that may have been sent counts')
        self.assertEqual(sends(53, bkk('12:00', 1), *yesterday, *today, ack('11:58', 1, 3, failed=2)), 8, 'a refused one does not')
        self.assertEqual(sends(53, bkk('12:26', 1), *yesterday, *today), None, 'no report for 30 minutes')
        # Daily amounts: 12 messages sent 12:00 to 12:40 and reported once at the end; the same run a day later.
        daily = lambda clock, days, took=0, **f: report('daily_amount', bkk(clock, days), duration_seconds=took, **f)
        first = [daily('12:00', 0, state=4), daily('12:40', 0, 2400, sent=12, unconfirmed=0), daily('19:30', 0, 30, sent=12, unconfirmed=0)]
        self.assertEqual(sends(54, bkk('12:20'), daily('12:00', 0, state=4)), 0, 'the first run is under way')
        self.assertEqual(sends(54, bkk('11:59', 1), *first), 12)
        self.assertEqual(sends(54, bkk('12:20', 1), *first, daily('12:00', 1, state=4)), 12, 'held while the run is under way')
        done = daily('12:36', 1, 2160, sent=13, unconfirmed=0)
        self.assertEqual(sends(54, bkk('12:36', 1), *first, daily('12:00', 1, state=4), done), 15, 'not both runs in full (25)')
        self.assertEqual(sends(54, bkk('12:41', 1), *first, daily('12:00', 1, state=4), done), 13)
        self.assertEqual(sends(54, bkk('20:00', 1), *first), 0, 'no run today: all left the window')
        self.assertEqual(sends(54, bkk('20:31', 1), *first), None, 'no report for 25 hours')

    def test_overall_state(self):
        now = bkk('14:00')
        ack, detector, daily = report('payment_ack', now - 300), report('ack_detector', now - 120), report('daily_amount', bkk('12:50'))
        state = lambda *r, at=now: self.tile('mw-now', 18, at, *r)['State']
        self.assertEqual(state(ack, detector, daily), 1)
        self.assertEqual(state(report('payment_ack', now - 1900), detector, daily), 0, 'acknowledgments stopped')
        self.assertEqual(state(ack, report('ack_detector', now - 1000), daily), 0, 'detector stopped')
        self.assertEqual(state(ack, detector), 4, 'one of the three never reported: not green')
        self.assertEqual(state(ack, report('payment_ack', now - 60, ok=False), detector, daily), 2, 'one failed run')
        self.assertEqual(state(ack, detector, report('daily_amount', bkk('12:50'), ok=False)), 0)
        # A failed final run is Down on its own Bangkok day only, then Degraded until today's first finished report.
        final = report('daily_amount', bkk('20:05'), ok=False)
        for clock, days, want in (('20:30', 0, 0), ('23:59', 0, 0), ('00:30', 1, 2), ('09:00', 1, 2), ('12:00', 1, 2)):
            at = bkk(clock, days)
            live = [report('payment_ack', at - 300), report('ack_detector', at - 120)]
            self.assertEqual(state(*live, final, at=at), want, clock)
        at = bkk('12:40', 1)
        live = [report('payment_ack', at - 300), report('ack_detector', at - 120)]
        self.assertEqual(state(*live, final, report('daily_amount', at - 300, state=4), at=at), 2, 'still running')
        self.assertEqual(state(*live, final, report('daily_amount', at - 60), at=at), 1, 'finished today')
        self.assertEqual(state(ack, detector, report('daily_amount', bkk('20:05', -1))), 2, 'nothing today after 12:45')
        self.assertEqual(state(ack, detector, daily, report('daily_amount', bkk('13:59'), state=4)), 1, 'running counts by the run before')
        self.assertEqual(state(*[report(j, now - 60, state=3) for j in ('payment_ack', 'ack_detector', 'daily_amount')]), 3)
        self.assertEqual(state(ack, detector, report('daily_amount', bkk('12:50'), state=3)), 1, 'one skipped job is not Paused')

    def test_job_lanes(self):
        panel = GeneratedSelectors.panel(self, 'mw-agent', 46)
        now, start = bkk('14:00'), bkk('08:00')
        lanes = {t['columns'][1]['text']: t['root_selector'].replace('${__from}', str(start * 1000)) for t in panel['targets']}
        self.assertEqual(len(lanes), 9)
        at = lambda name, *r: [(stamp_s(e['time']), e['value']) for e in run_at(lanes[name], now, muse(*[p for p in sum(r, []) if p[1] == 'state']))]
        for name in lanes:
            self.assertEqual(at(name), [(start, 5), (now, 5)], name + ': No report across the range')
        self.assertEqual(at('Profile sync', report('ig_photo_sync', bkk('06:00'))), [(start, 1)], 'this morning holds through the day')
        self.assertEqual(at('Daily amounts', report('daily_amount', bkk('12:30'), state=4), report('daily_amount', bkk('12:50'), state=2)),
                         [(start, None), (bkk('12:30'), 4), (bkk('12:50'), 2)])
        self.assertEqual(at('New payment check', report('ack_detector', bkk('13:00'), ok=False)), [(start, None), (bkk('13:00'), 0), (bkk('13:15'), None), (now, None)])


class ReceiptStages(unittest.TestCase):
    """R242: Agent 42-44 read only monitoring.receipt_stage_times_v1(), one string label and one number per stage."""
    def test_queries(self):
        import re
        stages = ['Noticed', 'Waiting its turn', 'Reading', 'Checking and posting', 'Acknowledged in chat']
        person = ['Sent to posted, including the wait for a person', 'Acknowledged in chat']
        for pid, series, sentence in ((42, stages, 'No automatic group slip in the last 8 days'), (43, stages, 'No automatic slip yet today'), (44, person, 'No slip needed a person today')):
            with self.subTest(pid=pid):
                panel = GeneratedSelectors.panel(self, 'mw-agent', pid)
                (target,) = panel['targets']
                sql = target['rawSql']
                self.assertEqual((panel['type'], target['datasource']['uid'], target['format']), ('barchart', 'mw-agent-receipts', 'table'))
                self.assertEqual(re.findall(r'[a-z_]+\.[a-z_0-9]+\(', sql), ['monitoring.receipt_stage_times_v1('])
                self.assertNotRegex(sql, r'(?i)\b(insert|update|delete|runtime\.|audit\.)')
                self.assertEqual(re.findall(r'AS "([^"]+)"', sql), ['Slip'] + series)
                self.assertEqual('acknowledged_seconds) IS NOT NULL' in sql, pid == 42, 'no slip without a known stage in the averages')
                self.assertEqual(sql.count(' / 60.0, 2) AS "'), len(series), 'minutes')
                self.assertEqual("acknowledged_seconds IS NULL THEN '+'" in sql, pid != 42)
                self.assertEqual((panel['fieldConfig']['defaults']['noValue'], panel['fieldConfig']['defaults']['unit']), (sentence, 'suffix:min'))
                o = panel['options']
                self.assertEqual((o['orientation'], o['stacking'], o['xField'], o['showValue']), ('horizontal', 'normal', 'Slip', 'never'))


if __name__ == '__main__':
    unittest.main()
