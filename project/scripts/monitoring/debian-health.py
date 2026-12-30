"""Read-only Debian checks; export numeric health and worker timing to GCP Monitoring.

0 DOWN, 1 UP, 2 DEGRADED, 3 PAUSED, 4 UNKNOWN. No business jobs are invoked.
Installed separately from the integration-agent package; uses its existing config.
"""
import datetime as dt
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

CONFIG = '/etc/mw-integration-agent/config.json'
PROJECT = 'clever-oasis-508610-n7'
METRIC = 'custom.googleapis.com/mw_resource_monitoring/health'
WORKER_METRIC = 'custom.googleapis.com/mw_resource_monitoring/worker_timing'


def completion_epoch(service, monotonic_now, epoch_now):
    """Last process exit in this boot, not a receipt's business completion time."""
    ended = int(service.get('ExecMainExitTimestampMonotonic', '0')) / 1e6
    if not ended or ended > monotonic_now:
        return 0
    return int(epoch_now - (monotonic_now - ended))


def run(args, timeout=15, env=None):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout, env=env)


HOSTING_ORIGINS = {'dev': 'https://dev-lm.mw-credit.com', 'prod': 'https://lm.mw-credit.com'}

class NoHostingRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


def hosting_fetch(url, timeout, limit):
    with urllib.request.build_opener(NoHostingRedirect()).open(
            urllib.request.Request(url, headers={'Cache-Control': 'no-cache'}), timeout=timeout) as response:
        body = response.read(limit + 1)
        if response.status != 200 or response.url != url or len(body) > limit:
            raise ValueError('Unexpected Hosting response')
        return body.decode('utf-8')


def hosting_status(environment, fetcher=None, clock=time.monotonic):
    """Single Debian vantage: canonical public shell/version only, no authentication."""
    if environment not in HOSTING_ORIGINS:
        raise ValueError('Unknown Hosting environment')
    if fetcher is None:
        # A killed/reaped fixed child bounds DNS, headers and trickling bodies,
        # not merely an individual socket's inactivity timeout.
        try:
            result = subprocess.run([sys.executable, str(Path(__file__).resolve()), '--hosting-probe', environment],
                                    capture_output=True, text=True, timeout=10, check=False)
            value = json.loads(result.stdout)
            return value['status'] if result.returncode == 0 and type(value.get('status')) is int and value['status'] in (0, 1) else 0
        except Exception:
            return 0
    origin = HOSTING_ORIGINS[environment]
    until = clock() + 10
    def read(path, limit):
        remaining = until - clock()
        if remaining <= 0:
            raise TimeoutError('Hosting probe deadline')
        body = fetcher(origin + path, remaining, limit)
        if clock() >= until:
            raise TimeoutError('Hosting probe deadline')
        return body
    try:
        html = read('/', 262144)
        marker = json.loads(read('/build-version.json', 16384))
        if (not isinstance(marker, dict) or type(marker.get('schemaVersion')) is not int or marker.get('schemaVersion') != 1
                or not re.fullmatch('[a-f0-9]{24}', str(marker.get('version', '')))
                or not re.fullmatch('/assets/[A-Za-z0-9_-]+[.]js', str(marker.get('entry', '')))):
            return 0
        html = re.sub(r'<!--.*?-->', '', html, flags=re.S)
        title = 'MW Credit' if environment == 'prod' else 'MW Credit Development'
        return 1 if (f'<title>{title}</title>' in html and re.search(r'<div\s+id=[\"\']root[\"\']', html)
                     and re.search(r'<script\b[^>]*\btype=[\"\']module[\"\'][^>]*\bsrc=[\"\']'
                                   + re.escape(marker['entry']) + r'[\"\']', html)) else 0
    except Exception:
        return 0


def properties(unit):
    result = run(['systemctl', 'show', unit, '-p', 'LoadState', '-p', 'ActiveState',
                  '-p', 'Result', '-p', 'ExecMainStatus', '-p', 'ExecMainExitTimestampMonotonic',
                  '-p', 'ExecMainStartTimestampMonotonic', '-p', 'ActiveEnterTimestampMonotonic'])
    if result.returncode:
        raise RuntimeError('systemd query failed')
    return dict(line.split('=', 1) for line in result.stdout.splitlines() if '=' in line)


def timer_status(service, timer, uptime, now, max_idle, max_run):
    if timer.get('LoadState') != 'loaded' or service.get('LoadState') != 'loaded':
        return 4
    if timer.get('ActiveState') != 'active':
        return 0
    if service.get('ActiveState') == 'failed' or service.get('Result') not in ('success', None, ''):
        return 0
    started = int(service.get('ExecMainStartTimestampMonotonic', '0')) / 1e6
    ended = int(service.get('ExecMainExitTimestampMonotonic', '0')) / 1e6
    if service.get('ActiveState') in ('active', 'activating'):
        return 1 if started and uptime - started <= max_run else 2
    if service.get('ExecMainStatus') not in ('0', None):
        return 0
    if ended:
        return 1 if uptime - ended <= max_idle else 2
    # A daily timer may correctly be waiting for its first scheduled run.
    if max_idle >= 86400 and now.hour == 0 and now.minute < 30:
        return 1
    return 4


POLL_STALL_SECONDS = 600
# systemd's UNIT_SUCCESS catalogue entry ("<unit>: Deactivated successfully"), logged by PID 1 for each clean exit.
UNIT_SUCCESS_MESSAGE_ID = '7ad2d189f7e94e70a38c781354912448'


def journal_success_epoch(unit, runner=run):
    """Epoch seconds of `unit`'s newest successful exit in the system journal, or None.

    Reads one UNIT_SUCCESS entry (newest first, 15 s bound) written by systemd (_PID 1). A non-zero exit, no entry (also when the journal is not
    readable), an unexpected entry, a parse error or a timeout gives None, so the caller keeps its systemd-only view.
    """
    try:
        result = runner(['journalctl', '-u', unit, 'MESSAGE_ID=' + UNIT_SUCCESS_MESSAGE_ID,
                         '-o', 'json', '-n', '1', '-r', '-q', '--no-pager'], timeout=15)
        if result.returncode:
            return None
        lines = [line for line in result.stdout.splitlines() if line.strip()]
        entry = json.loads(lines[0]) if lines else None
        if (not isinstance(entry, dict) or entry.get('MESSAGE_ID') != UNIT_SUCCESS_MESSAGE_ID
                or entry.get('UNIT') != unit or entry.get('_PID') != '1'):
            return None
        value = int(entry['__REALTIME_TIMESTAMP']) // 1_000_000
        return value if value > 0 else None
    except (OSError, subprocess.SubprocessError, ValueError, TypeError, KeyError):
        return None


def polling_status(service, timer, monotonic_now, epoch_now, last_success, max_run=600, stall=POLL_STALL_SECONDS,
                   journal_success=None):
    """IG polling: (status, last_success). Runs every ~70 s, so one failed run (exit 2 after a Meta timeout) is
    Degraded; Down only when polling stopped: timer or unit not loaded or inactive, a run hung past `max_run`, or no
    successful run for `stall` seconds.

    systemd keeps only the last run (ExecMainExitTimestamp is its exit, success or failure, and resets when a run
    starts), so the newest successful exit is carried in the collector state file as `last_success` (epoch). With no
    saved value it is seeded with this observation, which gives a fresh state one `stall` of grace.

    `journal_success` (epoch, from journal_success_epoch) is the newest successful exit in the journal. It also counts
    successes this sample did not see idle: when a slow poll cycle (run plus OnUnitInactiveSec) phase-locks with the
    collector's cycle, every sample can see the unit running. last_success = max(saved, idle success, journal); None
    (journal unreadable) or a value after `epoch_now` (clock skew) keeps the systemd-only behaviour.
    """
    if (timer.get('LoadState') != 'loaded' or service.get('LoadState') != 'loaded'
            or timer.get('ActiveState') != 'active'):
        return 0, last_success
    running = service.get('ActiveState') in ('active', 'activating')
    failed = (service.get('ActiveState') == 'failed' or service.get('Result') not in ('success', None, '')
              or service.get('ExecMainStatus') not in ('0', None))
    ended = completion_epoch(service, monotonic_now, epoch_now)
    if not running and not failed and ended:
        last_success = max(last_success or 0, ended)
    # A journal value after now is ignored, not clamped: it is re-read every sample, so clamping it after a clock step
    # back would count a fresh success each time and hide a stall.
    if type(journal_success) is int and 0 < journal_success <= epoch_now:
        last_success = max(last_success or 0, journal_success)
    if last_success is None or last_success > epoch_now:
        # A saved value in the future (clock skew) could hide a stall: count it from now.
        last_success = int(epoch_now)
    if running:
        # A start time of 0 is a transient activating state: treat it as just started (the stall check still applies).
        started = int(service.get('ExecMainStartTimestampMonotonic', '0') or 0) / 1e6
        if started and monotonic_now - started > max_run:
            return 0, last_success
    if epoch_now - last_success > stall:
        return 0, last_success
    return (2 if failed else 1), last_success


IG_TOKEN_RENEWED_SECONDS = 10 * 86400
IG_TOKEN_EXPIRY_NEAR_SECONDS = 50 * 86400


def ig_token_status(path, epoch_now, stat=os.stat):
    """Instagram token age from the token file's modification time (never its content).

    mw-instagram-token-refresh renews the long-lived token (60 days) and rewrites the file every 7 days, and an
    owner rotation through Secret Manager also rewrites it. Healthy while renewed within 10 days; Degraded
    (pages, with about 50 days left) after that; Down after 50 days. A future time (clock skew) is Unknown.
    """
    age = epoch_now - stat(path).st_mtime
    if age < -300:
        return 4
    return 1 if age <= IG_TOKEN_RENEWED_SECONDS else 2 if age <= IG_TOKEN_EXPIRY_NEAR_SECONDS else 0


def fetch(url, headers=None):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=15) as r:
        return r.read().decode()


def readiness(fetch):
    """Receiver /ready: (1, code_version) only for 200 JSON with ready true and a code version; else (0, None)."""
    try:
        body = json.loads(fetch('http://127.0.0.1:8000/ready'))
    except Exception:
        return 0, None
    version = body.get('code_version') if isinstance(body, dict) else None
    if isinstance(body, dict) and body.get('ready') is True and isinstance(version, str) and version:
        return 1, version
    return 0, None


def combine(values):
    for severity in (0, 4, 2, 3):
        if severity in values:
            return severity
    return 1


def sql_uptime_snapshot(conn):
    """Use only the existing reporting transaction; never widen its privileges.

    A savepoint isolates this extra read from the original connectivity check.
    Failure emits fresh Unknown without carrying forward an old uptime value.
    """
    observed = dt.datetime.now(dt.timezone.utc).isoformat()
    try:
        with conn.transaction():
            database, role, readonly, seconds, stamp = conn.execute(
                "SELECT current_database(),current_user,"
                "current_setting('transaction_read_only'),"
                "floor(extract(epoch FROM "
                "(statement_timestamp()-pg_postmaster_start_time())))::bigint,"
                "statement_timestamp()"
            ).fetchone()
            if (database != 'loan_manager_prod' or role != 'mw_integration_agent' or
                    readonly != 'on' or type(seconds) is not int or seconds < 0 or
                    not isinstance(stamp, dt.datetime) or stamp.tzinfo is None or
                    abs((dt.datetime.now(dt.timezone.utc) - stamp).total_seconds()) > 120):
                return {'status': 4}, observed
        return {'status': 1, 'uptime_seconds': seconds}, stamp.isoformat()
    except Exception:
        return {'status': 4}, observed


PROBE_OPTIONS = '-c default_transaction_read_only=on -c statement_timeout=5000'


def database_probe(config, extras=None):
    """SELECT 1 on mw_agent as the worker and on the business database as database_user.

    Each login follows its auth key (ALL-ARCH-03): password, or the IAM user on the
    auto-iam-authn listener with SET ROLE as the first statement. Returns
    (status, (sql_uptime, observed) or None); the uptime sample uses the business read.
    R089: on loan_manager_prod the same read-only reporting connection also fills `extras`
    with the PWA ops health (monitoring.pwa_ops_health_v1) and the pg_stat_statements top share.
    """
    import psycopg
    from mw_integration_agent.config import auth_mode, iam_port, load_secret
    from mw_integration_agent.state import assume_role, open_connection
    with open_connection(config, options=PROBE_OPTIONS) as conn:
        if conn.execute('SELECT 1').fetchone() != (1,):
            return 0, None
    iam = auth_mode(config, 'database_') == 'iam'
    login = (dict(user=config['database_iam_user'], port=iam_port(config)) if iam else
             dict(user=config['database_user'], port=config['database_port'],
                  password=load_secret(config, 'database_password_file')))
    with psycopg.connect(host=config['database_host'], dbname=config['database_name'],
                         connect_timeout=8, options=PROBE_OPTIONS, **login) as conn:
        assume_role(conn, config['database_user'] if iam else None)
        if conn.execute('SELECT 1').fetchone() != (1,):
            return 0, None
        sample = sql_uptime_snapshot(conn) if config['database_name'] == 'loan_manager_prod' else None
        if extras is not None and config['database_name'] == 'loan_manager_prod':
            extras['ops_health'] = ops_health_snapshot(conn)
            extras['pg_stat'] = pg_stat_snapshot(conn)
    return 1, sample


def sql_uptime_series(snapshot, observed, resource):
    return [{'metric': {'type': WORKER_METRIC,
                        'labels': {'component': 'cloud_sql_prod', 'field': field}},
             'resource': resource, 'metricKind': 'GAUGE', 'valueType': 'INT64',
             'points': [{'interval': {'endTime': observed},
                         'value': {'int64Value': str(value)}}]}
            for field, value in snapshot.items()]


# R089 (design section A): new read-only checks. Every network call is bounded to 10 s; every value is a
# count, an age in seconds, a state code or a percentage. No identifier, amount, text or token is exported,
# except the configured model id of the recognizer as a field label (MODEL_ID).
NEW_CALL_SECONDS = 10
PWA_API_ORIGINS = '/etc/mw-resource-monitoring/pwa-api-origins.json'
PWA_API_COMPONENTS = ('pwa_api_reader_prod', 'pwa_api_command_prod', 'pwa_api_reader_dev', 'pwa_api_command_dev',
                      'pwa_api_chat_prod', 'pwa_api_chat_dev')
STATE_FILE = '/var/lib/mw-resource-monitoring/last-points.json'
SQL_INSTANCE = 'mw-credit-pg-20261017'
DAILY_CHARGES_OVERDUE = 90000
RECENT_ANALYTICS_OVERDUE = 4500
PROVIDER_CODES = {'gemini': 1, 'codex': 2, 'claude': 3}
# Model ids are exported as a label, worker_timing{field="model:<id>"} = 1 (metrics are numeric). Only a plain
# lower-case id (as gemini-3.5-flash-lite) is exported; anything else, or an unreadable setting, is omitted.
MODEL_ID = re.compile(r'[a-z0-9][a-z0-9._-]{0,63}')
# Config keys per provider, as the integration agent reads them; codex has no model key (its CLI reads the
# `model` of <codex_home>/config.toml).
RECOGNIZER_MODEL_KEYS = {'gemini': ('gemini_model', None), 'claude': ('receipt_claude_model', None)}
# R142 per-caller routing: the recognizer reports the PROD command service's route (the one the owner uses).
PROD_CALLER = 'mw-credit-app-command-prod@clever-oasis-508610-n7.iam.gserviceaccount.com'


def bounded_fetch(url, headers=None, timeout=NEW_CALL_SECONDS, limit=262144, clock=time.monotonic):
    """GET without redirects: (HTTP status, body). The whole call, body included, ends within `timeout`."""
    until = clock() + timeout
    request = urllib.request.Request(url, headers={'User-Agent': 'MW-Resource-Monitor/1.0', **(headers or {})})
    try:
        response = urllib.request.build_opener(NoHostingRedirect()).open(request, timeout=timeout)
    except urllib.error.HTTPError as exc:
        exc.close()
        return exc.code, ''
    with response:
        chunks, size = [], 0
        while True:
            if clock() >= until:
                raise TimeoutError('Probe deadline')
            chunk = response.read(16384)
            if not chunk:
                break
            size += len(chunk)
            if size > limit:
                raise ValueError('Probe response too large')
            chunks.append(chunk)
        return response.status, b''.join(chunks).decode('utf-8')


def load_origins(path=PWA_API_ORIGINS):
    """The six Cloud Run origins (reader, command, chat per environment, copied from the services' deterministic
    URLs); None when missing or unreadable."""
    try:
        value = json.loads(Path(path).read_text())
    except Exception:
        return None
    return value if isinstance(value, dict) else None


def pwa_api_status(component, origins, fetcher=bounded_fetch):
    """GET <origin>/health, no credentials, no redirects, 10 s: 200 = 1, any other answer = 0, no origin = 4."""
    if component not in PWA_API_COMPONENTS:
        raise ValueError('Unknown PWA API component')
    if origins is None:
        return 4
    _, _, service, environment = component.split('_')
    service = {'reader': 'read', 'command': 'command', 'chat': 'chat'}[service]
    origin = origins.get(component)
    if not isinstance(origin, str) or not re.fullmatch(
            r'https://mw-credit-app-' + service + '-' + environment + r'-[0-9]+\.asia-southeast1\.run\.app', origin):
        return 4
    try:
        status, _ = fetcher(origin + '/health')
    except Exception:
        return 0
    return 1 if status == 200 else 0


# MW Wallet DEV, a separate app. Cloud Run stops an idle copy, and starting one again made its first screen wait almost 5 s.
KEEP_AWAKE_URL = 'https://mw-pf-api-dev-737787224638.asia-southeast1.run.app/health'


def keep_awake(fetcher=bounded_fetch):
    """One call per run keeps the wallet's server running. It is no check: nothing is exported and no alert goes by it."""
    try:
        fetcher(KEEP_AWAKE_URL)
    except Exception:
        pass


def recognizer_health(config, fetcher=bounded_fetch):
    """GET /healthz of mw-receipt-recognition: {status: ok, enabled: true} = 1, enabled false = 3 (paused), else 0."""
    host = config.get('receipt_recognition_listen_host')
    port = config.get('receipt_recognition_listen_port', 8790)
    if not isinstance(host, str) or not host or type(port) is not int:
        return 4
    try:
        status, body = fetcher('http://' + host + ':' + str(port) + '/healthz')
        value = json.loads(body) if status == 200 else {}
    except Exception:
        return 0
    if not isinstance(value, dict) or value.get('status') != 'ok':
        return 0
    return 1 if value.get('enabled') is True else 3 if value.get('enabled') is False else 0


def unit_age(service, uptime):
    """Seconds since the unit last became active in this boot; None when not active or unknown."""
    entered = int(service.get('ActiveEnterTimestampMonotonic', '0') or 0) / 1e6
    if service.get('ActiveState') != 'active' or not entered or entered > uptime:
        return None
    return int(uptime - entered)


def codex_model(config, read=lambda path: path.read_text()):
    """The `model` of <codex_home>/config.toml, which the codex CLI uses; None when absent or unreadable."""
    try:
        import tomllib
        return tomllib.loads(read(Path(config['codex_home']) / 'config.toml')).get('model')
    except Exception:
        return None


def model_field(config, provider, keys, read=lambda path: path.read_text()):
    """{'model:<id>': 1} for the configured model of `provider`, or {} when unknown, unreadable or not a plain id."""
    if provider == 'codex':
        value = codex_model(config, read)
    elif provider in keys:
        key, default = keys[provider]
        value = config.get(key, default)
    else:
        value = None
    return {'model:' + value: 1} if isinstance(value, str) and MODEL_ID.fullmatch(value) else {}


def prod_route(config):
    """(provider, fallback) of the PROD caller's recognizer route (R142): the caller entry's own provider and fallback,
    else the global receipt_recognition_provider and no fallback."""
    default = config.get('receipt_recognition_provider', 'gemini')
    callers = config.get('receipt_recognition_callers')
    for caller in callers if isinstance(callers, list) else []:
        if isinstance(caller, dict) and caller.get('email') == PROD_CALLER:
            return caller.get('provider', default), caller.get('fallback')
    return default, None


def route_fields(config, provider, fallback, read):
    """provider (and fallback, when set) codes and the provider's model:<id> field."""
    fields = {'provider': PROVIDER_CODES.get(provider)}
    if fallback is not None:
        fields['fallback'] = PROVIDER_CODES.get(fallback)
    fields.update(model_field(config, provider, RECOGNIZER_MODEL_KEYS, read))
    return fields


def recognizer_timing(config, service, uptime, counts, read=lambda path: path.read_text()):
    provider, fallback = prod_route(config)
    fields = route_fields(config, provider, fallback, read)
    fields['restart_age_seconds'] = unit_age(service, uptime)
    fields.update(counts or {})
    return fields


def receipt_cycle_timing(config, read=lambda path: path.read_text()):
    """worker_timing{receipt_cycle}: the Instagram receipt cycle's provider (receipt_extraction_provider, default codex),
    fallback (receipt_cycle_fallback) and model, the same fields as the recognizer."""
    return route_fields(config, config.get('receipt_extraction_provider', 'codex'), config.get('receipt_cycle_fallback'), read)


def google_json(url, token, fetcher=bounded_fetch):
    status, body = fetcher(url, {'Authorization': 'Bearer ' + token})
    if status != 200:
        raise RuntimeError('Google API answered ' + str(status))
    return json.loads(body)


def parse_time(value):
    return dt.datetime.fromisoformat(str(value).replace('Z', '+00:00')).timestamp()


def cloud_sql_backup(token, now, fetcher=bounded_fetch):
    """SQL Admin backupRuns (newest five) and the instance's PITR log retention, read with the VM identity."""
    base = 'https://sqladmin.googleapis.com/v1/projects/' + PROJECT + '/instances/' + SQL_INSTANCE
    runs = google_json(base + '/backupRuns?maxResults=5', token, fetcher).get('items') or []
    instance = google_json(base, token, fetcher)
    runs = sorted((r for r in runs if isinstance(r, dict)), key=lambda r: r.get('windowStartTime') or r.get('enqueuedTime') or '', reverse=True)
    successful = [r for r in runs if r.get('status') == 'SUCCESSFUL' and r.get('endTime')]
    fields = {}
    if runs:
        newest = runs[0].get('status')
        fields['status'] = 1 if newest == 'SUCCESSFUL' else 2 if newest in ('RUNNING', 'ENQUEUED', 'PENDING') else 0
    if successful:
        fields['age_seconds'] = max(0, int(now - parse_time(successful[0]['endTime'])))
        fields['type'] = {'AUTOMATED': 1, 'ON_DEMAND': 2}.get(successful[0].get('type'))
    retention = (((instance.get('settings') or {}).get('backupConfiguration') or {}).get('transactionLogRetentionDays'))
    if type(retention) is int:
        fields['log_retention_days'] = retention
    return fields


SNAPSHOT_PAGES = 5


def debian_snapshot(token, now, fetcher=bounded_fetch, clock=time.monotonic):
    """Age of the newest READY snapshot of the agent VM's disk, read with the VM identity.

    The Compute API rejects `filter` together with `orderBy` (HTTP 400), so every page is read
    and the newest creationTimestamp is picked here. All pages share one NEW_CALL_SECONDS deadline.
    A failure returns {'error': ...}: a string, shown in the run output but never exported.
    """
    base = ('https://compute.googleapis.com/compute/v1/projects/' + PROJECT + '/global/snapshots?filter='
            + urllib.parse.quote('sourceDisk eq .*vm-mw-credit-agent') + '&maxResults=500&fields='
            + urllib.parse.quote('items(status,creationTimestamp),nextPageToken'))
    deadline = clock() + NEW_CALL_SECONDS
    ready, page_token = [], None
    try:
        for _ in range(SNAPSHOT_PAGES):
            remaining = deadline - clock()
            if remaining <= 0:
                raise TimeoutError('Snapshot list deadline')
            url = base + ('&pageToken=' + urllib.parse.quote(page_token, safe='') if page_token else '')
            status, body = fetcher(url, {'Authorization': 'Bearer ' + token}, timeout=remaining)
            if status != 200:
                return {'error': 'http_' + str(status)}
            page = json.loads(body)
            ready += [parse_time(i['creationTimestamp']) for i in page.get('items') or []
                      if isinstance(i, dict) and i.get('status') == 'READY']
            page_token = page.get('nextPageToken')
            if not page_token:
                break
        else:
            return {'error': 'too_many_pages'}
    except Exception as exc:
        return {'error': type(exc).__name__}
    return {'age_seconds': max(0, int(now - max(ready)))} if ready else {}


def audit_retention(service, uptime, now):
    """mw-audit-retention.service: last Result (success 1, else 0) and the age of its last exit in this boot."""
    if service.get('LoadState') != 'loaded':
        return {}
    ended = completion_epoch(service, uptime, now)
    fields = {'result': 1 if service.get('Result') == 'success' and service.get('ExecMainStatus') in ('0', None) else 0}
    if ended:
        fields['age_seconds'] = max(0, int(now - ended))
    return fields


def code_version_match(config, reported):
    """1 when the receiver's /ready code version is the deployed one in the agent config, 0 otherwise."""
    deployed = config.get('code_version')
    if not isinstance(reported, str) or not reported or not isinstance(deployed, str) or not deployed:
        return None
    return 1 if reported == deployed else 0


def ops_health_snapshot(conn):
    """One call of monitoring.pwa_ops_health_v1() (V102) in a savepoint of the reporting transaction."""
    try:
        with conn.transaction():
            row = conn.execute('SELECT * FROM monitoring.pwa_ops_health_v1()').fetchone()
        if row is None or len(row) != 10:
            return None
        return dict(zip(('pending', 'oldest_pending_seconds', 'delivered_24h', 'failed_24h', 'subscriptions',
                         'last_dispatch_age_seconds', 'daily_completed_at', 'daily_state', 'analytics_completed_at',
                         'analytics_state'), row))
    except Exception:
        return None


def pwa_ops_fields(snapshot, now):
    """worker_timing{pwa_notify} and {pwa_jobs}. Job state: 1 completed on time, 2 overdue (V94: no failed state)."""
    if snapshot is None:
        return {}, {'status': 4}
    count = lambda v: v if type(v) is int and v >= 0 else None
    notify = {'pending': count(snapshot['pending']), 'delivered_24h': count(snapshot['delivered_24h']),
              'failed_24h': count(snapshot['failed_24h']), 'subscriptions': count(snapshot['subscriptions']),
              'oldest_pending_seconds': 0 if snapshot['pending'] == 0 else count(snapshot['oldest_pending_seconds']),
              'last_dispatch_age_seconds': count(snapshot['last_dispatch_age_seconds'])}
    jobs = {}
    for name, key, bound in (('daily_charges', 'daily_completed_at', DAILY_CHARGES_OVERDUE),
                             ('recent_analytics', 'analytics_completed_at', RECENT_ANALYTICS_OVERDUE)):
        completed = snapshot[key]
        age = max(0, int(now - completed.timestamp())) if isinstance(completed, dt.datetime) else None
        jobs[name + '_age_seconds'] = age
        jobs[name + '_state'] = 1 if age is not None and age <= bound else 2
    jobs['status'] = 1 if jobs['daily_charges_state'] == jobs['recent_analytics_state'] == 1 else 2
    return notify, jobs


def pg_stat_snapshot(conn):
    """Heaviest statement by total execution time (V93 view; V102 grants queryid, calls, total_exec_time only).
    The statement text is never selected."""
    try:
        with conn.transaction():
            row = conn.execute('SELECT queryid::text,calls,total_exec_time,sum(total_exec_time) OVER () '
                               'FROM monitoring.pg_stat_statements ORDER BY total_exec_time DESC LIMIT 1').fetchone()
        if row is None:
            return {'status': 1}
        queryid, calls, top, total = row
        return {'status': 1, 'queryid': queryid, 'calls': int(calls), 'share': (100 * float(top) / float(total)) if total else None}
    except Exception:
        return {'status': 0}


def pg_stat_fields(snapshot, previous, now):
    """top1_share_percent and top1_calls_per_min (calls since the previous run of the same statement)."""
    if not snapshot:
        return {}, previous
    fields = {'status': snapshot['status']}
    if snapshot.get('share') is not None:
        fields['top1_share_percent'] = int(round(snapshot['share']))
    state = previous
    if snapshot.get('queryid') is not None:
        state = {'queryid': snapshot['queryid'], 'calls': snapshot['calls'], 'at': now}
        if (isinstance(previous, dict) and previous.get('queryid') == snapshot['queryid']
                and snapshot['calls'] >= previous.get('calls', 0) and 0 < now - previous.get('at', now) <= 900):
            fields['top1_calls_per_min'] = int(round((snapshot['calls'] - previous['calls']) * 60 / (now - previous['at'])))
    return fields, state


AGENT_QUERIES = {
    'recognizer': """WITH ops AS (
 SELECT o.service_name,
  (array_agg(e.payload ORDER BY e.operation_seq DESC) FILTER (WHERE e.event_kind='result_observed'))[1] AS observed,
  bool_or(e.event_kind='completed') AS completed,
  (array_agg(e.payload->>'exception_type' ORDER BY e.operation_seq DESC) FILTER (WHERE e.event_kind='failed'))[1] AS failure
 FROM audit.operations o JOIN audit.events e ON e.operation_id=o.operation_id
 WHERE o.service_name IN ('receipt_recognition_api','receipt_image_extraction') AND o.created_at>=now()-interval '24 hours'
 GROUP BY o.operation_id,o.service_name)
SELECT count(*),
 count(*) FILTER (WHERE (service_name='receipt_recognition_api' AND observed->>'outcome'='recognized') OR (service_name='receipt_image_extraction' AND completed)),
 count(*) FILTER (WHERE (service_name='receipt_recognition_api' AND observed->>'reason'='timeout') OR (service_name='receipt_image_extraction' AND failure ILIKE '%%timeout%%')),
 count(*) FILTER (WHERE (service_name='receipt_recognition_api' AND observed->>'outcome'='rejected') OR (service_name='receipt_image_extraction' AND failure IS NOT NULL AND failure NOT ILIKE '%%timeout%%'))
FROM ops""",
    'recognizer_call': """SELECT ended_at,seconds FROM (
 SELECT max(e.occurred_at) FILTER (WHERE e.event_kind='result_observed') AS ended_at,
  max((e.payload->>'duration_ms')::numeric) FILTER (WHERE e.event_kind='result_observed')/1000 AS seconds
 FROM audit.operations o JOIN audit.events e ON e.operation_id=o.operation_id
 WHERE o.service_name='receipt_recognition_api' AND o.created_at>=now()-interval '24 hours' GROUP BY o.operation_id
 UNION ALL
 SELECT max(e.occurred_at) FILTER (WHERE e.event_kind IN ('completed','failed')),
  extract(epoch FROM max(e.occurred_at)-min(e.occurred_at))
 FROM audit.operations o JOIN audit.events e ON e.operation_id=o.operation_id
 WHERE o.service_name='receipt_image_extraction' AND o.created_at>=now()-interval '24 hours' GROUP BY o.operation_id) x
WHERE ended_at IS NOT NULL AND seconds IS NOT NULL AND ended_at>%s ORDER BY ended_at DESC LIMIT 1""",
}
# R166 group chat summary (mw-group-chat-summary): counts, ages, durations and fixed error codes only. The agent writes
# the numbers of each non-idle run into runtime.job_runs.summary->'effect' (cli.py); idle runs touch the heartbeat only.
GROUP_CHAT_SERVICE = 'group-chat-summary'
GROUP_CHAT_STALE_SECONDS = 600       # no run for 10 minutes (the timer runs every 2): health 0
GROUP_CHAT_BACKLOG_SECONDS = 1200    # the oldest waiting group past 20 minutes (target 10): health 2, and the alert
GROUP_CHAT_REFRESH_LATE_SECONDS = 360  # the PWA stops waiting for a Refresh tap after 6 minutes
GROUP_CHAT_ERROR_CODES = 3           # at most this many last_error:<CODE> fields (the most frequent first)
ERROR_CODE = re.compile(r'[A-Z][A-Z0-9_]{0,63}')


def _effect_number(path):
    """A numeric leaf of the run's effect, NULL when absent or not a number (a malformed summary never fails the read)."""
    return f"CASE WHEN jsonb_typeof(e#>'{{{path}}}')='number' THEN (e#>>'{{{path}}}')::numeric END"


def _effect_samples(path):
    """The numbers of an array leaf of the run's effect, one row each."""
    return (f"SELECT (v#>>'{{}}')::numeric AS x FROM runs, jsonb_array_elements(CASE WHEN jsonb_typeof(e#>'{{{path}}}')='array' "
            f"THEN e#>'{{{path}}}' ELSE '[]'::jsonb END) v WHERE jsonb_typeof(v)='number'")


AGENT_QUERIES.update({
    'group_chat_heartbeat': f"""SELECT floor(extract(epoch FROM now()-last_finished_at))::bigint,
 CASE WHEN last_finished_at>=last_started_at THEN round(extract(epoch FROM last_finished_at-last_started_at))::bigint END
FROM runtime.service_heartbeats WHERE service_name='{GROUP_CHAT_SERVICE}'""",
    'group_chat_state': """SELECT count(*) FILTER (WHERE changed_at IS NOT NULL),
 floor(extract(epoch FROM now())-min(changed_at))::bigint,
 count(*) FILTER (WHERE changed_at IS NOT NULL AND attempts>0)
FROM runtime.group_chat_summary_state""",
    'group_chat_runs': f"""WITH runs AS (SELECT summary->'effect' AS e FROM runtime.job_runs
 WHERE service_name='{GROUP_CHAT_SERVICE}' AND started_at>=now()-interval '24 hours' AND jsonb_typeof(summary->'effect')='object'),
waits AS ({_effect_samples('waits')}), taps AS ({_effect_samples('refresh,seconds')})
SELECT coalesce(sum({_effect_number('outcomes,stored')}),0)::bigint,
 coalesce(sum({_effect_number('outcomes,unchanged')}),0)::bigint+coalesce(sum({_effect_number('outcomes,superseded')}),0)::bigint,
 coalesce(sum({_effect_number('outcomes,cleared')}),0)::bigint,
 coalesce(sum({_effect_number('deferred')}),0)::bigint,
 coalesce(sum({_effect_number('failed')}),0)::bigint,
 (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY x))::bigint FROM waits),
 (SELECT round(max(x))::bigint FROM waits),
 coalesce(sum({_effect_number('refresh,reported')}),0)::bigint,
 (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY x))::bigint FROM taps),
 (SELECT round(max(x))::bigint FROM taps),
 (SELECT count(*) FROM taps WHERE x>{GROUP_CHAT_REFRESH_LATE_SECONDS}),
 coalesce(sum({_effect_number('refresh,outcomes,failed')}),0)::bigint+coalesce(sum({_effect_number('refresh,outcomes,no_group')}),0)::bigint
FROM runs""",
    'group_chat_error': f"""SELECT finished_at,summary#>'{{effect,errors}}' FROM runtime.job_runs
WHERE service_name='{GROUP_CHAT_SERVICE}' AND started_at>=now()-interval '7 days' AND finished_at IS NOT NULL
 AND jsonb_typeof(summary#>'{{effect,errors}}')='object' AND summary#>'{{effect,errors}}'<>'{{}}'::jsonb
ORDER BY finished_at DESC LIMIT 1""",
    # One model call: its operation's first to last event. The slowest call that ended after the saved cursor, and the
    # newest end (the next cursor), so a call is never exported twice.
    'group_chat_call': """WITH calls AS (SELECT max(e.occurred_at) AS ended_at,extract(epoch FROM max(e.occurred_at)-min(e.occurred_at)) AS seconds
 FROM audit.operations o JOIN audit.events e ON e.operation_id=o.operation_id
 WHERE o.service_name='group_chat_summary_model' AND o.created_at>=now()-interval '24 hours'
 GROUP BY o.operation_id HAVING bool_or(e.event_kind IN ('completed','failed')))
SELECT (array_agg(ended_at ORDER BY seconds DESC,ended_at DESC))[1],max(seconds),max(ended_at) FROM calls WHERE ended_at>%s""",
})
CURSOR_QUERIES = ('recognizer_call', 'group_chat_call')
# R204 Review app (the PWA Review page's answers): counts and seconds only. The receipt cycle writes
# {"accepted":n,"refused":n,"pickups":[seconds]} into its job record's effect for a run that reported app answers
# (cli.py); the answers given on Instagram are the reply rows that changed a state, timed by their captured message.
REVIEW_APP_STALE_SECONDS = 600      # no completed projection for 10 minutes: health 0, and the alert
REVIEW_APP_LATE_SECONDS = 120       # no completed projection for 2 minutes: health 2
REVIEW_APP_WAIT_SECONDS = 60        # an app answer waiting over a minute: health 2 (the alert is at 180)
REVIEW_APP_SNAPSHOT_SECONDS = 120   # a waiting snapshot older than this is not exported
# The outcomes that change a state: partner_review.APP_ACCEPTED and hold_reply.APP_ACCEPTED (a unit test compares them).
REVIEW_APP_OUTCOMES = ('APPROVED', 'REJECTED', 'RECHECK_QUEUED', 'HOLD_REJECTED', 'HOLD_BORROWER_DESIGNATED')
AGENT_QUERIES.update({
    'review_app_runs': f"""WITH runs AS (SELECT summary#>'{{effect,review_app}}' AS e FROM runtime.job_runs
 WHERE service_name='receipt-cycle' AND started_at>=now()-interval '24 hours'
  AND jsonb_typeof(summary#>'{{effect,review_app}}')='object'),
picks AS ({_effect_samples('pickups')})
SELECT coalesce(sum({_effect_number('accepted')}),0)::bigint, coalesce(sum({_effect_number('refused')}),0)::bigint,
 (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY x))::bigint FROM picks), (SELECT round(max(x))::bigint FROM picks)
FROM runs""",
    'review_app_instagram': f"""SELECT count(*) FROM runtime.partner_review_replies r JOIN runtime.ingress_messages m ON m.message_id=r.message_id
WHERE r.message_id NOT LIKE 'app:%' AND r.outcome IN ({','.join(repr(o) for o in REVIEW_APP_OUTCOMES)})
 AND m.captured_at>=extract(epoch FROM now())-86400""",
})


def agent_reader(config, since):
    """Run AGENT_QUERIES in one READ ONLY worker transaction on mw_agent, 8 s per statement.

    R166: each query runs in its own savepoint; a query that fails (a missing table, a timeout) gives None for its name
    only, so one failing source never blanks another (the recognizer's counts stay)."""
    from mw_integration_agent.state import transaction
    with transaction(config, readonly=True) as conn:
        conn.execute("SET LOCAL statement_timeout='8s'")
        out = {}
        for name, sql in AGENT_QUERIES.items():
            params = (since.get(name) or dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc),) if name in CURSOR_QUERIES else None
            try:
                with conn.transaction():
                    out[name] = [tuple(r.values()) if isinstance(r, dict) else tuple(r) for r in conn.execute(sql, params).fetchall()]
            except Exception:
                out[name] = None
        return out


def as_count(value):
    return value if type(value) is int and value >= 0 else None


GROUP_CHAT_SECTIONS = ('group_chat_heartbeat', 'group_chat_state', 'group_chat_runs', 'group_chat_error')
REVIEW_APP_SECTIONS = ('review_app_runs', 'review_app_instagram')


def empty_agent_snapshot():
    return {'recognizer': {}, 'recognizer_call': None, 'group_chat': dict.fromkeys(GROUP_CHAT_SECTIONS), 'group_chat_call': None,
            'review_app': dict.fromkeys(REVIEW_APP_SECTIONS)}


def agent_snapshot(config, last_points, reader=agent_reader):
    """Recognizer counts and the newest extraction; R166 the group chat summary sections and its slowest new model call.

    Returns {'recognizer': {...}, 'recognizer_call': (end, {...}) or None, 'group_chat': {section: rows or None},
    'group_chat_call': (end, {...}, cursor) or None, 'review_app': {section: rows or None}}; an unreadable agent database or query yields that section empty
    (None for a group chat section), and each section is parsed on its own.
    """
    since = {'recognizer_call': parse_iso(last_points.get('recognizer_call')),
             'group_chat_call': parse_iso(last_points.get('group_chat_summary_call'))}
    out = empty_agent_snapshot()
    try:
        rows = reader(config, since)
    except Exception:
        return out
    try:
        if rows.get('recognizer'):
            values = rows['recognizer'][0]
            out['recognizer'] = dict(zip(('extractions_24h', 'valid_24h', 'timeouts_24h', 'unreadable_24h'), map(as_count, values)))
    except Exception:
        pass
    try:
        if rows.get('recognizer_call'):
            ended, seconds = rows['recognizer_call'][0]
            if isinstance(ended, dt.datetime) and seconds is not None and float(seconds) >= 0:
                out['recognizer_call'] = (ended, {'seconds': int(round(float(seconds)))})
    except Exception:
        pass
    for name in GROUP_CHAT_SECTIONS:
        value = rows.get(name)
        out['group_chat'][name] = [tuple(row) for row in value] if isinstance(value, list) else None
    for name in REVIEW_APP_SECTIONS:  # R204
        value = rows.get(name)
        out['review_app'][name] = [tuple(row) for row in value] if isinstance(value, list) else None
    try:
        if rows.get('group_chat_call'):
            ended, seconds, newest = rows['group_chat_call'][0]
            if isinstance(ended, dt.datetime) and isinstance(newest, dt.datetime) and seconds is not None and float(seconds) >= 0:
                out['group_chat_call'] = (ended, {'seconds': int(round(float(seconds)))}, newest)
    except Exception:
        pass
    return out


def _number(value):
    """An int, float or Decimal as a float; None otherwise (bool is not a number here)."""
    if isinstance(value, bool) or value is None:
        return None
    try:
        return float(value) if isinstance(value, (int, float)) or type(value).__name__ == 'Decimal' else None
    except (TypeError, ValueError):
        return None


def _count(value):
    number = _number(value)
    return int(number) if number is not None and number >= 0 else 0


def _duration(value):
    """Seconds, or -1 when there is no sample (the dashboard shows None)."""
    number = _number(value)
    return int(round(number)) if number is not None and number >= 0 else -1


def group_chat_fields(config, sections, now):
    """(health, worker_timing fields) of the group chat summary.

    Health: 3 Paused (switch off), 4 unreadable, 0 no run for 10 minutes, 2 the oldest waiting group over 20 minutes,
    1 otherwise. Fields are explicit every run from a readable source: counts 0 and durations -1 when there is nothing;
    the fields of an unreadable source are left out (No report). last_error_at is 0 when no run of the last 7 days
    reported an error. oldest_wait_seconds is -1 when nothing waits and while Paused (the tile reads None)."""
    enabled = config.get('group_chat_summary_enabled') is True
    # The summariser always calls Claude: provider 3 and the configured model, for the dashboard's model tile.
    fields = {'provider': PROVIDER_CODES['claude'], **model_field(config, 'group_chat', {'group_chat': ('group_chat_summary_model', None)})}
    beat, state, runs, error = (sections.get(name) for name in GROUP_CHAT_SECTIONS)
    if beat is not None:
        row = beat[0] if beat else (None, None)
        fields['last_run_age_seconds'] = _duration(row[0])
        fields['last_run_seconds'] = _duration(row[1])
    if state is not None:
        waiting, oldest, backoff = state[0] if state else (0, None, 0)
        fields['waiting'] = _count(waiting)
        fields['oldest_wait_seconds'] = _duration(oldest) if fields['waiting'] else -1
        fields['backoff_groups'] = _count(backoff)
    if runs is not None:
        row = runs[0] if runs else (None,) * 12
        names = ('stored_24h', 'unchanged_24h', 'cleared_24h', 'deferred_24h', 'failed_24h', 'wait_median_seconds',
                 'wait_max_seconds', 'refresh_taps_24h', 'refresh_median_seconds', 'refresh_max_seconds', 'refresh_late_24h',
                 'refresh_failed_24h')
        for name, value in zip(names, row):
            fields[name] = _duration(value) if name.endswith('_seconds') else _count(value)
    if error is not None:
        fields['last_error_at'] = 0
        if error:
            finished, codes = error[0]
            if isinstance(finished, dt.datetime) and isinstance(codes, dict):
                fields['last_error_at'] = int(finished.timestamp())
                valid = sorted(((code, count) for code, count in codes.items()
                                if isinstance(code, str) and ERROR_CODE.fullmatch(code) and type(count) is int and count > 0),
                               key=lambda item: (-item[1], item[0]))
                # The value is the code's rank: 1 the most frequent (the dashboard shows it, and "+N" for the others).
                for rank, (code, _) in enumerate(valid[:GROUP_CHAT_ERROR_CODES], 1):
                    fields['last_error:' + code] = rank
    if not enabled:
        fields['oldest_wait_seconds'] = -1
        return 3, fields
    if beat is None or state is None:
        return 4, fields
    age = fields['last_run_age_seconds']
    if age < 0 or age > GROUP_CHAT_STALE_SECONDS:
        return 0, fields
    return (2 if fields['oldest_wait_seconds'] > GROUP_CHAT_BACKLOG_SECONDS else 1), fields


REVIEW_APP_FILES = {'status': 'review-app-status.json', 'watch': 'review-app-watch.json'}


def review_app_files(config, read=lambda path: path.read_text()):
    """The agent's two R204 state files as {'status': ..., 'watch': ...}: the parsed object, None when the file is
    missing, False when it cannot be read or is not an object."""
    out = {}
    for name, file in REVIEW_APP_FILES.items():
        try:
            value = json.loads(read(Path(config['state_directory']) / file))
            out[name] = value if isinstance(value, dict) else False
        except FileNotFoundError:
            out[name] = None
        except Exception:
            out[name] = False
    return out


def _waiting_snapshot(value, now):
    """(at, waiting, oldest or None) of a well-formed snapshot no older than REVIEW_APP_SNAPSHOT_SECONDS, else None."""
    if not isinstance(value, dict):
        return None
    at, waiting, oldest = _number(value.get('at')), value.get('waiting'), value.get('oldest')
    if at is None or type(waiting) is not int or waiting < 0 or (oldest is not None and _number(oldest) is None):
        return None
    return (at, waiting, _number(oldest)) if now - at <= REVIEW_APP_SNAPSHOT_SECONDS else None


def review_app_fields(config, sections, files, now):
    """(health, worker_timing fields) of the Review app (R204).

    Health: 3 Paused (review_app_enabled is not true), 4 Unknown (no readable status file: nothing pages during a
    deployment), 0 no completed projection for 10 minutes, 2 none for 2 minutes or an answer waiting over a minute,
    1 otherwise. With review_app_answers_enabled off, oldest_wait_seconds is -1 and waiting 0 (Paused). Fields from a
    readable source are explicit every run (counts 0, durations -1); the fields of an
    unreadable source are left out (No report). waiting and oldest_wait_seconds come from the newer of the cycle's and
    the watcher's snapshots, and only from one at most 2 minutes old."""
    fields = {}
    status, watch = files.get('status'), files.get('watch')
    pushed = _number(status.get('at')) if isinstance(status, dict) else None
    readable = pushed is not None and type(status.get('open')) is int and status['open'] >= 0
    if readable:
        fields['last_push_age_seconds'] = max(0, int(now - pushed))
        fields['items_open'] = status['open']
    # Without a readable status file (health Unknown) the watcher's snapshot alone exports nothing.
    fresh = [s for s in (_waiting_snapshot(status, now), _waiting_snapshot(watch, now)) if s] if readable else []
    if fresh:
        _, waiting, oldest = max(fresh, key=lambda s: s[0])
        fields['waiting'] = waiting
        fields['oldest_wait_seconds'] = max(0, int(now - oldest)) if waiting and oldest is not None else -1
    runs, instagram = (sections.get(name) for name in REVIEW_APP_SECTIONS)
    if runs is not None:
        row = runs[0] if runs else (None,) * 4
        for name, value in zip(('accepted_24h', 'refused_24h', 'pickup_median_seconds', 'pickup_max_seconds'), row):
            fields[name] = _duration(value) if name.endswith('_seconds') else _count(value)
    if instagram is not None:
        fields['instagram_24h'] = _count(instagram[0][0]) if instagram else 0
    if watch is None:  # the watcher has not checked yet (or is off): nothing, not No report
        fields['watch_checks_24h'] = fields['watch_wakes_24h'] = 0
    elif isinstance(watch, dict) and isinstance(watch.get('hours'), dict):
        current, checks, wakes = int(now // 3600), 0, 0
        for hour, pair in watch['hours'].items():
            try:
                if current - 24 <= int(hour) <= current:
                    seen, woke = pair
                    checks, wakes = checks + _count(seen), wakes + _count(woke)
            except (TypeError, ValueError, IndexError, KeyError):
                continue
        fields['watch_checks_24h'], fields['watch_wakes_24h'] = checks, wakes
    if config.get('review_app_enabled') is not True:
        fields['last_push_age_seconds'] = fields['oldest_wait_seconds'] = -1
        return 3, fields
    if readable and config.get('review_app_answers_enabled') is not True:
        # Answers are switched off: nothing is applied, so an answer left waiting is Paused, not late (it must not page).
        fields['waiting'], fields['oldest_wait_seconds'] = 0, -1
    if not readable:
        return 4, fields
    if fields['last_push_age_seconds'] > REVIEW_APP_STALE_SECONDS:
        return 0, fields
    late = fields['last_push_age_seconds'] > REVIEW_APP_LATE_SECONDS or fields.get('oldest_wait_seconds', -1) > REVIEW_APP_WAIT_SECONDS
    return (2 if late else 1), fields


def review_app_watch_health(config, job):
    """The Review watch lane: 3 Paused unless the three switches are on, else the watcher's timer (5 s) and service."""
    if not all(config.get(key) is True for key in ('review_app_enabled', 'review_app_answers_enabled', 'review_app_watch_enabled')):
        return 3
    return int(job('mw-review-app-watch', 60, 30))


def parse_iso(value):
    try:
        return dt.datetime.fromisoformat(value) if isinstance(value, str) else None
    except ValueError:
        return None


def load_points(path=STATE_FILE):
    try:
        value = json.loads(Path(path).read_text())
        return value if isinstance(value, dict) else {}
    except Exception:
        return {}


def save_points(points, path=STATE_FILE):
    """Atomic replace; saved before the export so a point is never written twice (a lost point is acceptable)."""
    target = Path(path)
    temporary = target.with_name(target.name + '.tmp')
    temporary.write_text(json.dumps(points, sort_keys=True))
    os.replace(temporary, target)


def timing_series(component, fields, resource, end_time):
    """INT64 worker_timing gauges; a missing (None) value is not exported, so the dashboard shows No report."""
    return [{'metric': {'type': WORKER_METRIC, 'labels': {'component': component, 'field': field}},
             'resource': resource, 'metricKind': 'GAUGE', 'valueType': 'INT64',
             'points': [{'interval': {'endTime': end_time}, 'value': {'int64Value': str(int(value))}}]}
            for field, value in fields.items() if value is not None and type(value) in (int, bool)]


def safely(future, fallback):
    try:
        return future.result()
    except Exception:
        return fallback


def receipt_snapshot(config, job, inspector=None):
    if not config.get('receipt_summary_enabled'):
        return {'status':3}
    try:
        if inspector is None:
            from mw_integration_agent.receipt_health import inspect
            inspector=inspect
        values=inspector(config)
        required=('status','pending_images','validated_receipts','held_receipts','pending_reviews',
                  'approved_payments','completed_payments','oldest_pending_seconds','stalled_jobs',
                  'unnotified_holds','unconfirmed_postings','undelivered_reviews','overdue_reviews','failed_notifications')
        if any(type(values.get(k)) is not int or values[k]<0 for k in required) or values['status'] not in (1,2):
            raise ValueError('Invalid queue snapshot')
    except Exception:
        values={'status':0,'inspection_failed':1}
    try:values['status']=combine([job('mw-receipt-summary',180,600),values['status']])
    except Exception:values['status']=0
    return values


def relay_snapshot(config, job, inspector=None):
    """An activating service cannot erase the last completed failure."""
    try:
        if inspector is None:
            from mw_integration_agent.relay_health import inspect
            inspector = inspect
        values = inspector(config)
        required = ('status','completed_at','completed_success','backlog',
                    'oldest_unexported_seconds','missing_intents','running','inspection_failed')
        if (any(type(values.get(k)) is not int or values[k] < 0 for k in required)
                or values['status'] not in (0,1,2,4) or values['completed_success'] not in (0,1)
                or values['running'] not in (0,1) or values['inspection_failed'] not in (0,1)
                or values['missing_intents'] > values['backlog']):
            raise ValueError('Invalid relay snapshot')
    except Exception:
        return {'status':0,'inspection_failed':1}
    try:
        values['status'] = combine([job('mw-audit-relay',180,180),values['status']])
    except Exception:
        values.update(status=0,inspection_failed=1)
    return values


def collect_r089(config, token, uptime, now, result, polling_timing, extras, reported_version, points,
                 metabase_collect, fetcher=bounded_fetch, props=None, origins_loader=load_origins, reader=agent_reader,
                 job=None, files=review_app_files):
    """R089 additions, network checks in the same concurrent block as the Metabase probes (each bounded to 10 s).

    Returns {'metabase', 'health', 'timing': [(component, fields, end_time or None)], 'points'}.
    `now` is epoch seconds; `result` holds this run's existing health codes (polling).
    """
    props = props or properties
    origins = origins_loader()
    # One worker per concurrent call (11 checks since R093 added the two chat probes, and keep_awake), so none waits for another.
    with ThreadPoolExecutor(max_workers=12) as pool:
        pool.submit(keep_awake, fetcher)
        metabase = pool.submit(metabase_collect)
        api = {c: pool.submit(pwa_api_status, c, origins, fetcher) for c in PWA_API_COMPONENTS}
        recognizer = pool.submit(recognizer_health, config, fetcher)
        backup = pool.submit(cloud_sql_backup, token, now, fetcher)
        snapshot = pool.submit(debian_snapshot, token, now, fetcher)
        agent = pool.submit(agent_snapshot, config, points, reader)
    health = {c: safely(f, 0) for c, f in api.items()}
    health['recognizer'] = safely(recognizer, 0)
    agent = safely(agent, empty_agent_snapshot())
    # R166: the group chat summary lane (not in debian-alert.jq; its backlog alert is the Grafana rule).
    group_status, group_fields = safely_call(lambda: group_chat_fields(config, agent['group_chat'], now), (4, {}))
    health['group_chat_summary'] = group_status
    # R204: the Review app lanes (not in debian-alert.jq; the two alerts are Grafana rules on worker_timing).
    review_status, review_fields = safely_call(
        lambda: review_app_fields(config, agent.get('review_app') or {}, safely_call(lambda: files(config), {}), now), (4, {}))
    health['review_app'] = review_status
    health['review_app_watch'] = safely_call(lambda: review_app_watch_health(config, job), 4)
    unit = lambda name: safely_call(lambda: props(name), None)
    timing = []
    recognizer_unit = unit('mw-receipt-recognition.service') or {}
    timing.append(('recognizer', recognizer_timing(config, recognizer_unit, uptime, agent['recognizer']), None))
    timing.append(('receipt_cycle', safely_call(lambda: receipt_cycle_timing(config), {}), None))
    notify, jobs = pwa_ops_fields((extras or {}).get('ops_health'), now)
    timing.append(('pwa_notify', notify, None))
    timing.append(('pwa_jobs', jobs, None))
    timing.append(('cloud_sql_backup', safely(backup, {}), None))
    timing.append(('debian_snapshot', safely(snapshot, {}), None))
    retention = unit('mw-audit-retention.service')
    timing.append(('audit_retention', audit_retention(retention, uptime, now) if retention else {}, None))
    stat, stat_state = pg_stat_fields((extras or {}).get('pg_stat'), points.get('pg_stat'), now)
    timing.append(('pg_stat', stat, None))
    timing.append(('webhook_local', {'code_version_match': code_version_match(config, reported_version)}, None))
    timing.append(('group_chat_summary', group_fields, None))
    timing.append(('review_app', review_fields, None))
    new_points = dict(points)
    if stat_state is not None:
        new_points['pg_stat'] = stat_state
    for component in ('recognizer_call',):
        if agent.get(component):
            ended, fields = agent[component]
            if now - ended.timestamp() <= 86400:
                timing.append((component, fields, ended.astimezone(dt.timezone.utc).isoformat()))
                new_points[component] = ended.isoformat()
    # R166: the slowest group chat model call since the last one sent; the cursor moves to the newest end seen.
    if agent.get('group_chat_call'):
        ended, fields, newest = agent['group_chat_call']
        if now - ended.timestamp() <= 86400:
            timing.append(('group_chat_summary_call', fields, ended.astimezone(dt.timezone.utc).isoformat()))
            new_points['group_chat_summary_call'] = newest.isoformat()
    return {'metabase': safely(metabase, {}), 'health': health, 'timing': timing, 'points': new_points}


def safely_call(fn, fallback):
    try:
        return fn()
    except Exception:
        return fallback


def main():
    config = json.loads(Path(CONFIG).read_text())
    result = {'heartbeat': 1}
    sql_uptime = {'status': 4}
    sql_observed = dt.datetime.now(dt.timezone.utc).isoformat()
    def check(name, fn):
        try:
            result[name] = int(fn())
        except Exception:
            result[name] = 4
    uptime = float(Path('/proc/uptime').read_text().split()[0])
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=7)))
    def job(name, idle, duration):
        return timer_status(properties(name+'.service'), properties(name+'.timer'), uptime, now, idle, duration)
    receipt_pipeline=receipt_snapshot(config,job)
    result['receipts']=receipt_pipeline['status']
    points = load_points()
    polling_timing = {'last_completion': 0, 'running': -1}
    polling_state = {'last_success': points.get('polling_last_success')}
    def polling():
        service = properties('mw-conversation-poll.service')
        timer = properties('mw-conversation-poll.timer')
        monotonic_now, epoch_now = time.monotonic(), time.time()
        polling_timing['last_completion'] = completion_epoch(service, monotonic_now, epoch_now)
        polling_timing['running'] = int(service.get('ActiveState') in ('active', 'activating'))
        saved = polling_state['last_success']
        journal = safely_call(lambda: journal_success_epoch('mw-conversation-poll.service'), None)
        status, polling_state['last_success'] = polling_status(
            service, timer, monotonic_now, epoch_now, saved if type(saved) is int else None, journal_success=journal)
        return status
    check('polling', lambda: polling() if config.get('conversation_poll_enabled') else 3)
    check('ig_token', lambda: ig_token_status(config['instagram_token_file'], time.time())
          if config.get('conversation_poll_enabled') else 3)
    audit_relay = relay_snapshot(config, job)
    result['audit_relay'] = audit_relay['status']
    check('daily_jobs', lambda: combine([job('mw-cash-statement', 90000, 3600),
                                     job('mw-cash-statement-email-retry', 600, 600)])
          if config.get('cash_statement_schedule_enabled') else 3)
    webhook = {'code_version': None}
    def webhook_local():
        status, webhook['code_version'] = readiness(fetch)
        return status
    check('webhook_local', lambda: webhook_local() if config.get('receiver_enabled') else 3)
    def tunnel():
        if properties('mw-cloudflared-instagram.service').get('ActiveState') != 'active':
            return 0
        metrics = fetch('http://127.0.0.1:20241/metrics')
        values = [float(line.split()[-1]) for line in metrics.splitlines()
                  if line.startswith('cloudflared_tunnel_ha_connections ')]
        return 4 if not values else (1 if values[0] >= 4 else (2 if values[0] > 0 else 0))
    check('tunnel', tunnel)
    def tailscale():
        p = run(['tailscale', 'status', '--json'])
        if p.returncode:
            return 4
        s = json.loads(p.stdout)
        if s.get('BackendState') != 'Running' or s.get('Self', {}).get('Online') is not True:
            return 0
        return 2 if s.get('Health') else 1
    check('tailscale_node', tailscale)
    extras = {}
    def database():
        nonlocal sql_uptime, sql_observed
        if properties('cloud-sql-auth-proxy.service').get('ActiveState') != 'active':
            return 0
        status, sample = database_probe(config, extras)
        if sample:
            sql_uptime, sql_observed = sample
        return status
    check('database', database)
    for environment in ('dev', 'prod'):
        check('pwa_hosting_' + environment, lambda environment=environment: hosting_status(environment))
    from metabase_probes import collect
    meta = {'Metadata-Flavor': 'Google'}
    instance = fetch('http://metadata.google.internal/computeMetadata/v1/instance/id', meta).strip()
    token = json.loads(fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', meta))['access_token']
    added = collect_r089(config, token, uptime, time.time(), result, polling_timing, extras, webhook['code_version'], points, collect, job=job)
    metabase = added['metabase']
    result.update(added['health'])
    timestamp = dt.datetime.now(dt.timezone.utc).isoformat()
    series = [{'metric': {'type': METRIC, 'labels': {'component': k}}, 'resource': {'type': 'gce_instance',
               'labels': {'project_id': PROJECT, 'instance_id': instance, 'zone': 'asia-southeast1-a'}},
               'metricKind': 'GAUGE', 'valueType': 'INT64',
               'points': [{'interval': {'endTime': timestamp}, 'value': {'int64Value': str(v)}}]} for k,v in result.items()]
    # Separate numeric metric avoids timestamp-valued labels and preserves alert identities.
    for field, value in dict(polling_timing, status=result['polling']).items():
        series.append({'metric': {'type': WORKER_METRIC, 'labels': {'component': 'polling', 'field': field}},
                       'resource': series[0]['resource'], 'metricKind': 'GAUGE', 'valueType': 'INT64',
                       'points': [{'interval': {'endTime': timestamp}, 'value': {'int64Value': str(value)}}]})
    for field,value in audit_relay.items():
        series.append({'metric': {'type': WORKER_METRIC, 'labels': {'component':'audit_relay','field':field}},
                       'resource':series[0]['resource'],'metricKind':'GAUGE','valueType':'INT64',
                       'points':[{'interval':{'endTime':timestamp},'value':{'int64Value':str(value)}}]})
    series.extend(sql_uptime_series(sql_uptime, sql_observed, series[0]['resource']))
    # One low-cardinality numeric snapshot; no borrower/payment identifiers or amounts.
    for field,value in dict(receipt_pipeline,status=result['receipts']).items():
        series.append({'metric': {'type':'custom.googleapis.com/mw_resource_monitoring/receipt_pipeline',
                       'labels':{'field':field}}, 'resource':series[0]['resource'],
                       'metricKind':'GAUGE','valueType':'INT64',
                       'points':[{'interval':{'endTime':timestamp},'value':{'int64Value':str(value)}}]})
    for component, fields in metabase.items():
        for field, value in fields.items():
            series.append({'metric': {'type': 'custom.googleapis.com/mw_resource_monitoring/metabase_probe',
                           'labels': {'component': component, 'field': field}},
                           'resource': series[0]['resource'], 'metricKind': 'GAUGE', 'valueType': 'INT64',
                           'points': [{'interval': {'endTime': timestamp}, 'value': {'int64Value': str(value)}}]})
    for component, fields, end_time in added['timing']:
        series.extend(timing_series(component, fields, series[0]['resource'], end_time or timestamp))
    if type(polling_state['last_success']) is int:
        added['points']['polling_last_success'] = polling_state['last_success']
    # Saved before the export: a point is never sent twice out of order (losing one is acceptable).
    try:
        save_points(added['points'])
    except Exception:
        pass
    req = urllib.request.Request(f'https://monitoring.googleapis.com/v3/projects/{PROJECT}/timeSeries',
          data=json.dumps({'timeSeries': series}).encode(), method='POST',
          headers={'Authorization': 'Bearer '+token, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=20) as response:
        response.read()
    print(json.dumps({'checkedAt': timestamp, 'health': result, 'receipt_pipeline':receipt_pipeline,
                     'audit_relay':audit_relay,'webhook_code_version':webhook['code_version'],'sql_uptime':sql_uptime,'sql_uptime_observed_at':sql_observed,
                     'timing':{c:f for c,f,_ in added['timing']},
                     'exported': True}))


if __name__ == '__main__':
    try:
        if len(sys.argv) == 3 and sys.argv[1] == '--hosting-probe' and sys.argv[2] in HOSTING_ORIGINS:
            print(json.dumps({'status': hosting_status(sys.argv[2], fetcher=hosting_fetch)}))
        elif len(sys.argv) == 1:
            main()
        else:
            raise ValueError('Unknown monitoring command')
    except Exception as exc:
        # Never serialize provider response bodies or private configuration.
        print(json.dumps({'exported': False, 'errorType': type(exc).__name__}))
        raise SystemExit(1)
