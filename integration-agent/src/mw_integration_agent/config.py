from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any
from uuid import UUID


BOOLEAN_FLAGS = (
    "processing_enabled",
    "sending_enabled",
    "writes_enabled",
    "daily_briefing_enabled",
    "cash_statement_schedule_enabled",
    "email_fallback_enabled",
    "receiver_enabled",
    "database_enabled",
)

# Business database per environment (ALL-ARCH-02).
DATABASES = {'prod': 'loan_manager_prod', 'dev': 'loan_manager_dev'}
# Cloud SQL Auth Proxy listeners (ALL-ARCH-03): database_port/agent_database_port stay
# on the password listener (5432) for the roles that still sign in with password files;
# IAM sign-in (worker, relay, integration agent, and the receipt projector under
# receipt_projector_auth = 'iam') uses the auto-iam-authn listener on iam_database_port
# (5433 only) and SET ROLE to the target role.
PASSWORD_PORT = 5432
IAM_PORT = 5433
AUTH_MODES = ('password', 'iam')
IAM_USER = r'[a-z][a-z0-9-]*@clever-oasis-508610-n7\.iam'
# R144 component versioning: the release (code_release, written by deploy-runtime.py --release) and commit
# (code_version) a process reports on /ready and /healthz; anything malformed reads as null, never echoed.
RELEASE_PATTERN = re.compile(r'R[0-9]{3}')
COMMIT_PATTERN = re.compile(r'[0-9a-f]{7,40}')


def build_identity(config: dict[str, Any] | None) -> dict[str, str | None]:
    config = config if isinstance(config, dict) else {}
    release, commit = config.get('code_release'), config.get('code_version')
    return {'release': release if isinstance(release, str) and RELEASE_PATTERN.fullmatch(release) else None,
            'commit': commit if isinstance(commit, str) and COMMIT_PATTERN.fullmatch(commit) else None}


# R091 (owner instruction of 23 October 2026): the Instagram Partner conversation, its native command
# API, reviewer DML and the conversation providers are retired. A configuration that still carries one
# of their keys is refused (fail closed), so the live file is cleaned deliberately (deploy-runtime.py
# activation drops every retired key; R094 added the three inert keys R091 left); the receipt providers keep
# codex_executable, codex_home, gemini_project and gemini_location, and every conversation_poll_* key stays.
RETIRED_KEYS = frozenset({
    'partner_conversations_enabled', 'conversation_writes_enabled', 'reviewer_dml_enabled', 'reviewer_delete_enabled',
    'native_delete_enabled', 'conversation_provider', 'conversation_sql_read_enabled', 'conversation_grounding',
    'conversation_timeout_seconds', 'partner_conversation_cutoff', 'reviewer_dml_cutoff', 'conversation_api_enabled',
    'conversation_api_environment', 'conversation_api_origin', 'conversation_api_audience',
    'conversation_api_manifest_sha256', 'conversation_api_probe_partner_id',
    # R094: the three inert keys R091 left on the VM (the retired conversation's schema pin and its backup path).
    'conversation_schema_file', 'conversation_schema_sha256', 'partner_conversation_backup'})
# gemini_conversation_* and claude_* (the two providers' settings) and database_dml_* (the reviewer DML sign-in).
RETIRED_PREFIXES = ('gemini_conversation_', 'claude_', 'database_dml_')
# R091 catalogue revision 32: the services the conversation and its native API needed.
RETIRED_SERVICES = frozenset({
    'persistent_codex_conversation', 'gemini_partner_conversation', 'claude_partner_conversation', 'conversation_sql_read',
    'operational_data_api', 'reviewer_database_dml', 'operational_data_read'})


def retired_keys(config: dict[str, Any]) -> list[str]:
    """Keys of the retired conversation in this configuration, sorted."""
    return sorted(k for k in config if k in RETIRED_KEYS or k.startswith(RETIRED_PREFIXES))


class ConfigurationError(ValueError):
    pass


def load_json(path: str | Path) -> dict[str, Any]:
    target = Path(path)
    try:
        value = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ConfigurationError(f"cannot read valid JSON: {target}") from exc
    if not isinstance(value, dict):
        raise ConfigurationError(f"top-level JSON value must be an object: {target}")
    return value


def aware_cutoff(config: dict[str, Any], key: str, message: str | None = None) -> datetime:
    """The configured ISO cutoff as a timezone-aware datetime; naive or missing values fail closed."""
    try:
        value = datetime.fromisoformat(config[key])
        if value.tzinfo is None:
            raise ValueError()
    except (KeyError, TypeError, ValueError):
        raise ConfigurationError(message or key + ' must include timezone') from None
    return value


def cutoff_ts(config: dict[str, Any], key: str) -> float:
    """POSIX timestamp of a configured cutoff, for comparison with journal timestamps."""
    return aware_cutoff(config, key).timestamp()


def environment(config: dict[str, Any]) -> str:
    """'prod' or 'dev' from database_name; any other name is not an approved target."""
    for name, database in DATABASES.items():
        if config.get('database_name') == database:
            return name
    raise ConfigurationError('database_name must identify an approved business database')


def auth_mode(config: dict[str, Any], prefix: str) -> str:
    """'password' (default) or 'iam' for the connection family named by prefix.

    Prefixes: 'database_' (reporting reads), 'agent_database_' (mw_agent state) and
    'receipt_projector_' (receipt evidence projector).
    """
    mode = config.get(prefix + 'auth', 'password')
    if mode not in AUTH_MODES:
        raise ConfigurationError(prefix + 'auth must be password or iam')
    return mode


def iam_user(config: dict[str, Any]) -> str:
    """The VM service account's IAM database user; any other login name fails closed."""
    value = config.get('database_iam_user')
    if not isinstance(value, str) or not re.fullmatch(IAM_USER, value):
        raise ConfigurationError('database_iam_user must be the VM service account IAM database user')
    return value


def iam_port(config: dict[str, Any]) -> int:
    """Local port of the proxy's auto-iam-authn listener; only the fixed second listener is approved."""
    if config.get('iam_database_port', IAM_PORT) != IAM_PORT:
        raise ConfigurationError(f'iam_database_port must be {IAM_PORT}')
    return IAM_PORT


def load_controls(config_path: str | Path, catalogue_path: str | Path) -> tuple[dict[str, Any], dict[str, Any]]:
    """Validated runtime configuration and service catalogue, in that order."""
    config = load_json(config_path)
    validate_config(config)
    catalogue = load_json(catalogue_path)
    validate_catalogue(catalogue)
    return config, catalogue


def validate_config(config: dict[str, Any]) -> None:
    retired = retired_keys(config)
    if retired:
        raise ConfigurationError('retired conversation configuration keys present: ' + ', '.join(retired))
    from .receipt_api import validate as validate_receipt_api
    validate_receipt_api(config)
    from .receipt_recognition_api import validate as validate_receipt_recognition
    validate_receipt_recognition(config)
    from .chat_relay_api import validate as validate_chat_relay
    validate_chat_relay(config)
    if type(config.get('receipt_archive_enabled',False)) is not bool:
        raise ConfigurationError('receipt_archive_enabled must be boolean')
    if config.get('receipt_archive_enabled'):
        from .receipt_storage import BUCKET
        if config.get('receipt_bucket')!=BUCKET or config.get('receipt_environment') not in ('dev','prod'):
            raise ConfigurationError('UNAPPROVED_RECEIPT_STORAGE')
        aware_cutoff(config, 'receipt_archive_cutoff', 'receipt_archive_cutoff required')
        if type(config.get('receipt_spool_limit_bytes',536870912)) is not int or config.get('receipt_spool_limit_bytes',536870912)<12_000_000:
            raise ConfigurationError('INVALID_RECEIPT_SPOOL_LIMIT')
    for flag,cutoff,identity in (
            ('receipt_auto_payment_enabled','receipt_auto_payment_cutoff','receipt_auto_actor_partner_id'),
            ('receipt_forwarding_enabled','receipt_forwarding_cutoff','receipt_forwarder_partner_id')):
        if type(config.get(flag,False)) is not bool:raise ConfigurationError(flag+' must be boolean')
        if config.get(flag):
            aware_cutoff(config, cutoff, cutoff + ' required')
            if not config.get(identity):raise ConfigurationError(identity+' required')
            if not config.get('partner_review_enabled'):raise ConfigurationError('receipt automation requires review flow')
    if config.get('receipt_auto_payment_enabled') and not config.get('partner_review_execution_enabled'):
        raise ConfigurationError('automatic payment requires execution enabled')
    if config.get('receipt_forwarding_enabled') and not config.get('receipt_group_account_username'):
        raise ConfigurationError('forwarding requires group account username')
    if config.get('state_backend', 'sqlite') not in ('sqlite','postgres'):
        raise ConfigurationError('unknown state backend')
    if config.get('state_backend') == 'postgres':
        mode = auth_mode(config, 'agent_database_')
        if (config.get('agent_database_host') not in ('127.0.0.1','::1') or
                config.get('agent_database_port') != PASSWORD_PORT or config.get('agent_database_name') != 'mw_agent'):
            raise ConfigurationError('unapproved agent database')
        if mode == 'iam':
            iam_user(config)
            iam_port(config)
        else:
            _validate_secret_path(config, 'agent_database_worker_password_file')
            _validate_secret_path(config, 'agent_database_relay_password_file')
        try:
            UUID(config['state_generation'])
        except (KeyError, TypeError, ValueError):
            raise ConfigurationError('state generation and timezone cutover required') from None
        aware_cutoff(config, 'state_cutover_at', 'state generation and timezone cutover required')
    # The receipt projector has its own sign-in switch (ALL-ARCH-03 part 2b), separate from database_auth.
    if auth_mode(config, 'receipt_projector_') == 'iam':
        iam_user(config)
        iam_port(config)
    for name,default,low,high in (('receipt_cycle_image_budget_seconds',60,10,180),('receipt_archive_alert_seconds',3600,600,86400)):
        value=config.get(name,default)
        if type(value) is not int or not low<=value<=high:raise ConfigurationError(f'{name} must be {low}..{high}')
    for flag in ('partner_review_enabled','partner_review_execution_enabled'):
        if type(config.get(flag,False)) is not bool:raise ConfigurationError(flag+' must be boolean')
    if config.get('partner_review_execution_enabled') and not config.get('partner_review_enabled'):
        raise ConfigurationError('review execution requires review flow')
    if config.get('partner_review_enabled'):
        aware_cutoff(config, 'partner_review_cutoff', 'partner_review_cutoff required')
    # R112: the pay-forward options reply (default off). On, it needs the review execution and the business database
    # it reads the server's plan from; anything but true or false is refused.
    if type(config.get('pay_forward_options_enabled',False)) is not bool:
        raise ConfigurationError('pay_forward_options_enabled must be boolean')
    if config.get('pay_forward_options_enabled') and not (config.get('partner_review_execution_enabled') and config.get('database_enabled')):
        raise ConfigurationError('pay forward options require review execution and the database')
    # R177: auto-post arrears (default off). A slip up to every unpaid charge dated on or before its date is an ordinary
    # Lump Sum, so the switch needs the automatic payment it feeds; anything but true or false is refused.
    if type(config.get('receipt_arrears_auto_enabled',False)) is not bool:
        raise ConfigurationError('receipt_arrears_auto_enabled must be boolean')
    if config.get('receipt_arrears_auto_enabled') and config.get('receipt_auto_payment_enabled') is not True:
        raise ConfigurationError('receipt_arrears_auto_enabled requires receipt_auto_payment_enabled')
    # R177: our own outgoing transfers are IGNORED (default off). The payer lines of each cash account's holder (as printed
    # on the slip; private configuration, never in Git) are required when on; malformed lines are refused either way.
    if type(config.get('receipt_outgoing_ignore_enabled',False)) is not bool:
        raise ConfigurationError('receipt_outgoing_ignore_enabled must be boolean')
    senders=config.get('receipt_outgoing_senders',{})
    from .payer_name import lines as payer_lines, valid_lines
    if not isinstance(senders,dict) or any(not isinstance(k,str) or not k.strip() or not isinstance(v,str) or not valid_lines(payer_lines(v))
                                           or len(payer_lines(v))!=len([line for line in v.split('\n') if line.strip()])
                                           for k,v in senders.items()):
        raise ConfigurationError('receipt_outgoing_senders must map cash account ids to payer lines')
    if config.get('receipt_outgoing_ignore_enabled') and not senders:
        raise ConfigurationError('receipt_outgoing_ignore_enabled requires receipt_outgoing_senders')
    # R234: group slips are decided by who the people are (receipt_people; default off). It reads the borrowers' linked
    # accounts, so migration V173 must be applied first.
    for key in ('receipt_people_rules_enabled','receipt_unhandled_review_enabled','receipt_second_read_enabled'):
        if type(config.get(key,False)) is not bool:raise ConfigurationError(key+' must be boolean')
    for key in ('receipt_forwarder_partner_ids','receipt_service_usernames'):
        value=config.get(key,[])
        if not isinstance(value,list) or any(not isinstance(v,str) or not v.strip() for v in value):
            raise ConfigurationError(key+' must be a list of names')
    if config.get('receipt_people_rules_enabled') and not (config.get('receipt_forwarding_enabled') is True and config.get('payer_name_cutoff')):
        raise ConfigurationError('receipt_people_rules_enabled requires receipt_forwarding_enabled and payer_name_cutoff')
    if config.get('receipt_unhandled_review_enabled') and config.get('receipt_people_rules_enabled') is not True:
        raise ConfigurationError('receipt_unhandled_review_enabled requires receipt_people_rules_enabled')
    if config.get('receipt_second_read_enabled') and not (config.get('payer_name_cutoff') and config.get('receipt_extraction_provider')=='claude'):
        raise ConfigurationError('receipt_second_read_enabled requires payer_name_cutoff and the claude extraction provider')
    if config.get('receipt_second_read_effort','high') not in ('low','medium','high'):
        raise ConfigurationError('receipt_second_read_effort must be low, medium or high')
    # R235 (owner, 22 December 2026): every slip needs a from and a to account, else a second reading, else a Reviewer.
    if type(config.get('receipt_two_accounts_enabled',False)) is not bool:
        raise ConfigurationError('receipt_two_accounts_enabled must be boolean')
    if config.get('receipt_two_accounts_enabled') and not (config.get('receipt_extraction_provider')=='claude' and config.get('receipt_outgoing_ignore_enabled') is True):
        raise ConfigurationError('receipt_two_accounts_enabled requires the claude extraction provider and receipt_outgoing_ignore_enabled')
    # R192 (owner, 30 November 2026): a short printed mask ('x-9702') fits an account whose number ends with its digits
    # (receipt_rules.account_tail; default off, no dependencies); anything but true or false is refused.
    if type(config.get('receipt_short_account_mask_enabled',False)) is not bool:
        raise ConfigurationError('receipt_short_account_mask_enabled must be boolean')
    # R179: a Reviewer's Reply with the borrower's name to a borrower-identity hold (default off). It acts on hold
    # replies and on the payer name's saved extraction, so it needs both cutoffs; anything but true or false is refused.
    if type(config.get('receipt_hold_designation_enabled',False)) is not bool:
        raise ConfigurationError('receipt_hold_designation_enabled must be boolean')
    if config.get('receipt_hold_designation_enabled') and not (config.get('receipt_hold_reply_cutoff') and config.get('payer_name_cutoff')):
        raise ConfigurationError('receipt_hold_designation_enabled requires receipt_hold_reply_cutoff and payer_name_cutoff')
    # R179 (owner, 21 November 2026: "Yes remember the name"): learn a designated slip's payer name (default off).
    if type(config.get('receipt_hold_designation_learn_enabled',False)) is not bool:
        raise ConfigurationError('receipt_hold_designation_learn_enabled must be boolean')
    if config.get('receipt_hold_designation_learn_enabled') and config.get('receipt_hold_designation_enabled') is not True:
        raise ConfigurationError('receipt_hold_designation_learn_enabled requires receipt_hold_designation_enabled')
    # R181: close choices (code 4) in the pay-forward options request (default off). On, it needs the options switch and the
    # shared receipt payment API (the Loan Close quote of each loan, the schemaVersion 11 command); strict boolean.
    if type(config.get('loan_settle_options_enabled',False)) is not bool:
        raise ConfigurationError('loan_settle_options_enabled must be boolean')
    if config.get('loan_settle_options_enabled') and not (config.get('pay_forward_options_enabled') is True and config.get('receipt_payment_api_enabled') is True):
        raise ConfigurationError('loan_settle_options_enabled requires pay_forward_options_enabled and receipt_payment_api_enabled')
    # R128: the Instagram-approved Loan Close (default off). On, it needs the review execution and the shared receipt
    # payment API, whose agent route serves the close quote and the close command; anything but true or false is refused.
    if type(config.get('loan_close_execution_enabled',False)) is not bool:
        raise ConfigurationError('loan_close_execution_enabled must be boolean')
    if config.get('loan_close_execution_enabled') and not (config.get('partner_review_execution_enabled') and config.get('receipt_payment_api_enabled')):
        raise ConfigurationError('loan close execution requires review execution and the receipt payment API')
    # R202: the Review page (default off). The agent projects its open review items to the command service and, with the
    # answers switch, applies the answers Reviewers give in the app. Strict booleans; the projection needs the partner
    # review, the shared receipt payment API and its own activation cutoff, the answers need the projection.
    for key in ('review_app_enabled','review_app_answers_enabled','review_app_watch_enabled'):
        if type(config.get(key,False)) is not bool:
            raise ConfigurationError(key+' must be boolean')
    if config.get('review_app_enabled'):
        if not (config.get('partner_review_enabled') is True and config.get('receipt_payment_api_enabled') is True):
            raise ConfigurationError('review_app_enabled requires partner_review_enabled and receipt_payment_api_enabled')
        aware_cutoff(config, 'review_app_cutoff')
    elif config.get('review_app_cutoff') is not None:
        aware_cutoff(config, 'review_app_cutoff')
    if config.get('review_app_answers_enabled') and config.get('review_app_enabled') is not True:
        raise ConfigurationError('review_app_answers_enabled requires review_app_enabled')
    # R203: the 5-second watcher that wakes the receipt cycle when an app answer is waiting (default off).
    if config.get('review_app_watch_enabled') and config.get('review_app_answers_enabled') is not True:
        raise ConfigurationError('review_app_watch_enabled requires review_app_answers_enabled')
    if type(config.get('conversation_poll_enabled',False)) is not bool:
        raise ConfigurationError('conversation_poll_enabled must be boolean')
    if config.get('conversation_poll_enabled'):
        aware_cutoff(config, 'conversation_poll_cutoff')
    # R119: the poll's recheck of ignored and held slips after a borrower-master change (default off); it runs inside
    # the poll, so it needs the poll on.
    if type(config.get('conversation_poll_recheck_enabled',False)) is not bool:
        raise ConfigurationError('conversation_poll_recheck_enabled must be boolean')
    if config.get('conversation_poll_recheck_enabled') and not config.get('conversation_poll_enabled'):
        raise ConfigurationError('conversation_poll_recheck_enabled requires conversation_poll_enabled')
    # R146: the group chat summary (default off); on, it needs the poll, the shared receipt API and the PROD federation rule.
    from .group_chat_summary import validate as validate_group_chat_summary
    validate_group_chat_summary(config)
    if type(config.get('receipt_summary_enabled', False)) is not bool:
        raise ConfigurationError('receipt_summary_enabled must be boolean')
    # R095 payer_name_cutoff: jobs created from it on compare and resolve the slip payer name (receipt_identity).
    for notice_cutoff in ('partner_notice_cutoff','receipt_hold_notice_cutoff','receipt_hold_reply_cutoff','review_resend_cutoff',
                          'payer_name_cutoff'):
        if config.get(notice_cutoff):
            aware_cutoff(config, notice_cutoff)
    if config.get('receipt_summary_enabled'):
        aware_cutoff(config, 'receipt_activation_cutoff')
        if not config.get('receiver_enabled') or not config.get('database_enabled'):
            raise ConfigurationError('receipt summaries require receiver and database')
    for flag in BOOLEAN_FLAGS:
        if not isinstance(config.get(flag), bool):
            raise ConfigurationError(f"{flag} must be boolean")

    for flag in ("processing_enabled", "writes_enabled", "daily_briefing_enabled"):
        if config.get(flag) is not False:
            raise ConfigurationError(f"unimplemented capability requires {flag}=false")

    # Codex sign-in paths are needed by the Codex receipt providers only.
    codex = (config.get('receipt_extraction_provider', 'codex') == 'codex'
             or (config.get('receipt_recognition_enabled') and config.get('receipt_recognition_provider', 'gemini') == 'codex'))
    for key in ("state_directory", "secrets_directory", "codex_executable", "codex_home"):
        value = config.get(key)
        if key.startswith('codex_') and not codex and value is None:
            continue
        if not isinstance(value, str) or not PurePosixPath(value).is_absolute():
            raise ConfigurationError(f"{key} must be an absolute POSIX path")

    if config.get("listen_host") not in {"127.0.0.1", "::1"}:
        raise ConfigurationError("scaffold listener must be loopback-only")
    port = config.get("listen_port")
    if not isinstance(port, int) or not 1 <= port <= 65535:
        raise ConfigurationError("listen_port must be an integer from 1 to 65535")

    if config.get("receiver_enabled") or config.get("sending_enabled"):
        if not re.fullmatch(r"\d+", str(config.get("instagram_account_id", ""))):
            raise ConfigurationError("instagram_account_id must contain digits")
        if not re.fullmatch(r"v\d+\.\d+", str(config.get("instagram_api_version", ""))):
            raise ConfigurationError("instagram_api_version is invalid")
        secret_root = PurePosixPath(config["secrets_directory"])
        for key in ("instagram_token_file", "meta_app_secret_file", "webhook_verify_token_file"):
            value = config.get(key)
            if not isinstance(value, str) or not PurePosixPath(value).is_absolute():
                raise ConfigurationError(f"{key} must be an absolute POSIX path")
            if ".." in PurePosixPath(value).parts:
                raise ConfigurationError(f"{key} must not contain parent traversal")
            try:
                PurePosixPath(value).relative_to(secret_root)
            except ValueError as exc:
                raise ConfigurationError(f"{key} must be under secrets_directory") from exc

    # Retain false as a compatible retirement marker; native runtime needs no legacy fields.
    if config.get("appsheet_enabled", False) is not False:
        raise ConfigurationError("AppSheet transport is retired; appsheet_enabled must be false or absent")

    if config.get("database_enabled"):
        if config.get("database_host") not in {"127.0.0.1", "::1"}:
            raise ConfigurationError("database_host must be loopback")
        mode = auth_mode(config, 'database_')
        if config.get("database_port") != PASSWORD_PORT:
            raise ConfigurationError("database_port must be 5432")
        environment(config)
        if config.get("database_user") != "mw_integration_agent":
            raise ConfigurationError("database_user must be the dedicated least-privilege role")
        if mode == 'iam':
            iam_user(config)
            iam_port(config)
        else:
            _validate_secret_path(config, "database_password_file")

    if config.get("email_fallback_enabled") or config.get("cash_statement_schedule_enabled") or config.get('receipt_summary_enabled'):
        if not re.fullmatch(r"[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+", str(config.get("email_sender", ""))):
            raise ConfigurationError("email_sender is invalid")
        _validate_secret_path(config, "email_oauth_file")


def load_secret(config: dict[str, Any], key: str) -> str:
    path = Path(config[key]).resolve()
    try:
        path.relative_to(Path(config["secrets_directory"]).resolve())
        value = path.read_text(encoding="utf-8-sig").strip()
    except (KeyError, OSError, ValueError) as exc:
        raise ConfigurationError(f"credential unavailable: {key}") from exc
    if not value:
        raise ConfigurationError(f"credential is empty: {key}")
    return value


def _validate_secret_path(config: dict[str, Any], key: str) -> None:
    value = config.get(key)
    if not isinstance(value, str) or not PurePosixPath(value).is_absolute():
        raise ConfigurationError(f"{key} must be an absolute POSIX path")
    path = PurePosixPath(value)
    if ".." in path.parts:
        raise ConfigurationError(f"{key} must not contain parent traversal")
    try:
        path.relative_to(PurePosixPath(config["secrets_directory"]))
    except (KeyError, ValueError) as exc:
        raise ConfigurationError(f"{key} must be under secrets_directory") from exc


def validate_catalogue(catalogue: dict[str, Any]) -> None:
    if catalogue.get("default_policy") != "deny":
        raise ConfigurationError("service catalogue must default to deny")
    services = catalogue.get("services")
    if not isinstance(services, dict) or not services:
        raise ConfigurationError("service catalogue must define services")
    for name, service in services.items():
        if name in RETIRED_SERVICES:
            raise ConfigurationError(f"retired service: {name}")
        if name not in {"signed_webhook_ingress", "partner_authentication", "database_connectivity", "partner_oltp_gui",
                        "instagram_delivery", "email_fallback", "daily_briefing", "pattaya_weather", "daily_cash_statement",
                        "receipt_summary", "conversation_poll", "partner_receipt_review", "receipt_evidence",
                        "shared_receipt_payment_api", "audit_relay", "receipt_recognition_api",
                        "chat_messages_relay", "group_chat_summary", "review_app"}:
            raise ConfigurationError(f"unknown service: {name}")
        if not isinstance(service, dict):
            raise ConfigurationError(f"invalid service entry: {name}")
        if any(type(service.get(key)) is not bool for key in ("enabled", "implemented")):
            raise ConfigurationError(f"invalid service flags: {name}")
        if service.get("enabled") and not service.get("implemented"):
            raise ConfigurationError(f"enabled service is not implemented: {name}")
