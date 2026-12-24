-- DB-CI-05 / DB-ACCESS-02: the migration-owned access matrix at the migration
-- head, in a disposable cluster created with Test-AgentAuditPrerequisites.sql,
-- Test-AppRolePrerequisites.sql and Test-IamRolePrerequisites.sql (the DEV IAM
-- database users exist before migrations, as in Cloud SQL). Operator-provisioned
-- DEV table grants to mw_app_dev are not migration-owned and are recorded live in
-- Environment_Inventory.md instead. A new migration that changes a grant must
-- update the expected lists below in the same change.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.am_diff(label text, unexpected text[], missing text[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF cardinality(unexpected)>0 OR cardinality(missing)>0 THEN
  RAISE EXCEPTION 'Access matrix % differs; unexpected: %; missing: %',label,coalesce(unexpected,'{}'),coalesce(missing,'{}');
 END IF;
END $$;
DO $$ BEGIN
 IF (SELECT count(*) FROM pg_roles WHERE rolname LIKE 'mw-credit-app-%-dev@clever-oasis-508610-n7.iam')<>5 THEN
  RAISE EXCEPTION 'Access matrix needs Test-IamRolePrerequisites.sql before migrations';
 END IF;
END $$;

-- 1. Table/view privileges held by any role other than the migration owner.
CREATE TEMP TABLE am_expected_tables(grantee text, relation text, privileges text) ON COMMIT DROP;
INSERT INTO am_expected_tables VALUES
  ('mw_agent_auditor','agent_audit.commits','SELECT'),
  ('mw_agent_auditor','agent_audit.exports','SELECT'),
  ('mw_agent_auditor','agent_audit.row_changes','SELECT'),
  ('mw_agent_relay','agent_audit.commits','SELECT'),
  ('mw_agent_relay','agent_audit.exports','INSERT,SELECT'),
  ('mw_agent_relay','agent_audit.row_changes','SELECT'),
  ('mw_app_dev_journal_owner','public.Cash Ledger','DELETE,INSERT,UPDATE'),
  ('mw_app_dev_journal_owner','public.pwa_payment_commands','INSERT,SELECT'),
  ('mw_app_dev_journal_owner','public.r008_cash_account_cutover','INSERT'),
  -- V137 (R129): the settlements are written by the journal owner's command only and read by the app and ledger owner.
  ('mw_app_dev_journal_owner','public.pwa_rebate_settlements','DELETE,INSERT,SELECT,UPDATE'),
  ('mw_app_dev','public.pwa_rebate_settlements','SELECT'),
  ('mw_ledger_owner_dev','public.pwa_rebate_settlements','SELECT'),
  -- V155 (R184): the allocations are inserted and deleted by the journal owner's command only (never updated), read by the app.
  ('mw_app_dev_journal_owner','public.pwa_rebate_settlement_allocations','DELETE,INSERT,SELECT'),
  ('mw_app_dev','public.pwa_rebate_settlement_allocations','SELECT'),
  ('mw_business_audit_owner','agent_audit.commits','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_changes_owner_dev','public.pwa_row_changes','DELETE,INSERT,SELECT'),
  ('mw_chat_owner_dev','public.pwa_chat_history','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_chat_owner_dev','public.pwa_chat_messages','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_chat_owner_dev','public.pwa_chat_proposals','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_chat_owner_dev','public.pwa_chat_threads','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_chat_owner_dev','public.pwa_chat_tool_calls','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_app_dev','public.pwa_row_changes','SELECT'),
  -- V146 (R146): the application role reads and writes the group chat summaries (the put runs with its rights).
  ('mw_app_dev','public.pwa_group_chat_summaries','DELETE,INSERT,SELECT,UPDATE'),
  -- V147 (R149): the application role reads and writes the group chat seen values (the mark function runs with its rights).
  ('mw_app_dev','public.pwa_group_chat_seen','DELETE,INSERT,SELECT,UPDATE'),
  -- V150 (R165): the application role reads and writes the refresh requests (both functions run with its rights).
  ('mw_app_dev','public.pwa_group_chat_refresh_requests','DELETE,INSERT,SELECT,UPDATE'),
  -- V158 (R202): the application role reads and writes the review items (the five functions run with its rights); the
  -- notify owner reads them (eligibility, content and the event insert).
  ('mw_app_dev','public.pwa_review_items','DELETE,INSERT,SELECT,UPDATE'),
  ('mw_notify_owner_dev','public.pwa_review_items','SELECT'),
  -- V162 (R211): the application role reads the payment account proposals (the borrower record); only the jobs owner's
  -- definer writes them.
  ('mw_app_dev','public.pwa_payment_account_proposals','SELECT'),
  -- V170 (R226): the application role reads and writes the Instagram accounts (the account routines run with its rights;
  -- the journal owner inherits them for the governed apply). metabase_borrower_reader's SELECT is PROD only.
  ('mw_app_dev','public.borrower_ig_accounts','DELETE,INSERT,SELECT,UPDATE'),
  ('mw_business_audit_owner','agent_audit.exports','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_business_audit_owner','agent_audit.row_changes','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_jobs_owner_dev','public.pwa_job_runs','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_ledger_owner_dev','public.Business Expenses','SELECT'),
  ('mw_ledger_owner_dev','public.Cash Accounts','SELECT'),
  ('mw_ledger_owner_dev','public.Cash Holders','SELECT'),
  ('mw_ledger_owner_dev','public.Cash Ledger','DELETE,INSERT,SELECT,UPDATE'),
  ('mw_ledger_owner_dev','public.Loans','SELECT'),
  ('mw_ledger_owner_dev','public.Payments','SELECT'),
  ('mw_ledger_owner_dev','public.Settlements','SELECT'),
  ('mw_ledger_owner_dev','public.r005_cash_cutover_sources','SELECT'),
  ('mw_ledger_owner_dev','public.r008_cash_account_cutover','SELECT'),
  ('mw_notify_owner_dev','public.pwa_notification_deliveries','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_notify_owner_dev','public.pwa_notification_events','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_notify_owner_dev','public.pwa_notification_preferences','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_notify_owner_dev','public.pwa_push_subscriptions','DELETE,INSERT,MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE'),
  ('mw_reviewer_dml','agent_audit.commits','SELECT'),
  ('mw_reviewer_dml','agent_audit.row_changes','SELECT');
CREATE TEMP VIEW am_actual_tables AS
 SELECT g.rolname::text AS grantee, n.nspname||'.'||c.relname AS relation, string_agg(a.privilege_type,',' ORDER BY a.privilege_type) AS privileges
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a JOIN pg_roles g ON g.oid=a.grantee
 WHERE n.nspname IN ('public','agent_audit','assessment_lab') AND c.relkind IN ('r','v','m','p','f') AND g.rolname<>'postgres'
 GROUP BY g.rolname,n.nspname,c.relname;
SELECT pg_temp.am_diff('table grants',
 ARRAY(SELECT format('%s %s %s',grantee,relation,privileges) FROM (SELECT * FROM am_actual_tables EXCEPT SELECT * FROM am_expected_tables) x ORDER BY 1),
 ARRAY(SELECT format('%s %s %s',grantee,relation,privileges) FROM (SELECT * FROM am_expected_tables EXCEPT SELECT * FROM am_actual_tables) x ORDER BY 1));

-- 2. EXECUTE: every non-owner grant, plus PUBLIC on pwa_* (other PUBLIC helpers
--    are PostgreSQL's default for trigger/internal functions and are not listed).
CREATE TEMP TABLE am_expected_routines(grantee text, routine text) ON COMMIT DROP;
INSERT INTO am_expected_routines VALUES
  ('PUBLIC','pwa_borrower_version_v2(text)'),
  ('PUBLIC','pwa_charge_version_v2(text)'),
  ('PUBLIC','pwa_effective_payment_plan_v2(text)'),
  ('PUBLIC','pwa_loan_version_v2(text)'),
  ('PUBLIC','pwa_lock_key_v1(text,text)'),
  ('PUBLIC','pwa_plan_effects_v83(jsonb)'),
  ('mw_app_dev','apply_loan_close_calculation_v83(text,date,text)'),
  ('mw_app_dev','default_recovery_drift_v1(text,text)'),
  ('mw_app_dev','default_recovery_expected(text,text)'),
  ('mw_app_dev','default_recovery_sync(text,text[],text,text)'),
  ('mw_app_dev','payment_crud_finish_core_v83("Payments","Payments",text)'),
  ('mw_app_dev','payment_crud_prepare_core_v83("Payments","Payments",text)'),
  ('mw_app_dev','pwa_cash_opening_basis_v2(text)'),
  ('mw_app_dev','pwa_expense_version_v2(text)'),
  ('mw_app_dev','pwa_native_inverse_permitted_v2(text)'),
  ('mw_app_dev','pwa_payment_correction_text_v2(jsonb)'),
  ('mw_app_dev','pwa_payment_head_v2(text)'),
  ('mw_app_dev','forecast_schedule_v1(jsonb,jsonb,date,date)'),
  ('mw_app_dev','pwa_next_projected_charge_v1(text,date)'),
  ('mw_app_dev','pwa_next_bookable_charge_v1(text,date)'),
  ('mw_app_dev','pwa_pay_forward_plan_v1(text,numeric,date,jsonb)'),
  ('mw_app_dev','pwa_referral_rebate_projection_v1(text,jsonb)'),
  ('mw_app_dev','referral_rebate_terms(text)'),
  -- V146 (R146): the group chat summary put.
  ('mw_app_dev','pwa_put_group_chat_summary_v1(text)'),
  -- V147 (R149): the group chat seen mark.
  ('mw_app_dev','pwa_mark_group_chat_seen_v1(jsonb,text,timestamp with time zone)'),
  -- V150 (R165): the group chat summary refresh request and its completion.
  ('mw_app_dev','pwa_request_group_chat_refresh_v1(jsonb,text)'),
  ('mw_app_dev','pwa_complete_group_chat_refresh_v1(text)'),
  -- V158 (R202): the review items put, read, answer, waiting list and outcome, and the put's notification event.
  ('mw_app_dev','pwa_put_review_items_v1(text)'),
  ('mw_app_dev','pwa_review_items_v1(jsonb,text)'),
  ('mw_app_dev','pwa_request_review_decision_v1(jsonb,text)'),
  ('mw_app_dev','pwa_waiting_review_decisions_v1()'),
  ('mw_app_dev','pwa_complete_review_decision_v1(text)'),
  ('mw_app_dev','pwa_notify_review_requested_v1(text)'),
  -- V162 (R211): the payment account proposal, the daily charge job's definer (generate_due_charges runs as the jobs owner).
  ('mw_jobs_owner_dev','pwa_propose_payment_accounts_v1(date)'),
  -- V167 (R220): the payment account proposal v2, which generate_due_charges calls now (v1 stays for rollback).
  ('mw_jobs_owner_dev','pwa_propose_payment_accounts_v2(date)'),
  -- V170 (R226): the Instagram account username rule, list version, helpers and Muse's observations; the governed apply
  -- for the journal owner only.
  ('mw_app_dev','pwa_ig_username_v1(text)'),
  ('mw_app_dev','pwa_ig_accounts_version_v1(text)'),
  ('mw_app_dev','pwa_ig_renumber_v1(text,text)'),
  ('mw_app_dev','pwa_ig_remove_v1(text)'),
  ('mw_app_dev','pwa_ig_observe_v1(jsonb)'),
  ('mw_app_dev_journal_owner','pwa_apply_ig_account_v1(text)'),
  -- V137 (R129): the rebate state reads and the settlement version.
  ('mw_app_dev','pwa_rebate_pending_v1(text)'),
  ('mw_app_dev','pwa_rebates_owed_v1(text)'),
  ('mw_app_dev','pwa_rebate_settlement_version_v1(text)'),
  -- V155 (R184): the offset plan of a rebate settlement (the preview read and, through the journal owner's membership, the command).
  ('mw_app_dev','pwa_rebate_offset_plan_v1(text,numeric,date)'),
  -- V138 (R136): the rollover quote (the preview read; the journal owner inherits it).
  ('mw_app_dev','loan_rollover_calculation_v1(text,date,numeric)'),
  -- V159 (R209): the one closing quote (the preview read and the Collection amount; the journal owner inherits it).
  ('mw_app_dev','loan_closing_quote_v1(text,date)'),
  ('mw_app_dev','pwa_payment_version_v2(text)'),
  -- V157 (R198): the batch version read of the offline dataset.
  ('mw_app_dev','pwa_payment_versions_v1(text[])'),
  ('mw_app_dev','pwa_preference_version_v2(text)'),
  ('mw_app_dev','sync_cash_ledger(text,text)'),
  ('mw_app_dev_journal_owner','pwa_agent_receipt_status_v1(uuid,text,text)'),
  ('mw_app_dev_journal_owner','pwa_apply_pay_forward_v1(jsonb,jsonb,date)'),
  ('mw_app_dev_journal_owner','pwa_apply_analytics_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_assessment_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_cash_opening_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_charge_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_expense_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_rebate_settlement_v1(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_loan_close_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_loan_create_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_loan_rollover_v1(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_loan_source_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_management_financial_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_management_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_payment_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_apply_preference_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_assessment_refresh_window_v2(date,date,date)'),
  ('mw_app_dev_journal_owner','pwa_cash_opening_basis_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_command_status_v1(uuid,text,text)'),
  ('mw_app_dev_journal_owner','pwa_management_financial_text_v2(text,jsonb)'),
  ('mw_app_dev_journal_owner','pwa_management_input_text_v2(text,jsonb)'),
  ('mw_app_dev_journal_owner','pwa_management_tools_text_v2(text,jsonb)'),
  ('mw_app_dev_journal_owner','pwa_operation_status_v2(uuid,text,text)'),
  ('mw_app_dev_journal_owner','pwa_submit_agent_receipt_v1(text)'),
  ('mw_app_dev_journal_owner','pwa_submit_operation_v2(text)'),
  ('mw_app_dev_journal_owner','pwa_submit_selected_charges_v1(text)'),
  ('mw_business_audit_owner','agent_audit.begin_operation(uuid,text,text,text,text,jsonb,text)'),
  ('mw_business_audit_owner','agent_audit.capture_change()'),
  ('mw_business_audit_owner','agent_audit.reject_rewrite()'),
  ('mw_changes_owner_dev','pwa_row_changes_prune_v1()'),
  ('mw_chat_api_dev','pwa_chat_message_v1(jsonb,uuid,uuid)'),
  ('mw_chat_api_dev','pwa_chat_thread_v1(jsonb,uuid)'),
  ('mw_chat_api_dev','pwa_notify_chat_reply_v1(jsonb,uuid,uuid,text)'),
  ('mw_chat_read_dev','pwa_job_status_v1(integer)'),
  ('mw_chat_api_dev','pwa_chat_messages_v1(jsonb,uuid,integer,integer)'),
  ('mw_chat_api_dev','pwa_chat_models_default_v1(jsonb)'),
  ('mw_chat_api_dev','pwa_chat_proposal_cancel_v1(jsonb,uuid,uuid,text)'),
  ('mw_chat_api_dev','pwa_chat_proposal_claim_v1(jsonb,uuid,uuid)'),
  ('mw_chat_api_dev','pwa_chat_proposal_create_v1(jsonb,uuid,jsonb)'),
  ('mw_chat_api_dev','pwa_chat_proposal_settle_v1(jsonb,uuid,uuid,jsonb)'),
  ('mw_chat_api_dev','pwa_chat_proposals_v1(jsonb,uuid,uuid,integer)'),
  ('mw_chat_api_dev','pwa_chat_thread_create_v1(jsonb,jsonb)'),
  ('mw_chat_api_dev','pwa_chat_thread_update_v1(jsonb,uuid,jsonb)'),
  ('mw_chat_api_dev','pwa_chat_threads_v1(jsonb,text,timestamp with time zone,integer)'),
  ('mw_chat_api_dev','pwa_chat_turn_begin_v1(jsonb,uuid,jsonb)'),
  ('mw_chat_api_dev','pwa_chat_turn_complete_v1(jsonb,uuid,jsonb,jsonb,jsonb)'),
  ('mw_chat_api_dev','pwa_chat_turn_presence_v1(jsonb,uuid,uuid,text)'),
  ('mw_chat_owner_dev','pwa_chat_actor_v1(jsonb)'),
  ('mw_chat_owner_dev','pwa_chat_immutable_v1()'),
  ('mw_chat_owner_dev','pwa_chat_iso_v1(timestamp with time zone)'),
  ('mw_chat_owner_dev','pwa_chat_message_json_v1(pwa_chat_messages)'),
  ('mw_chat_owner_dev','pwa_chat_message_v1(jsonb,uuid,uuid)'),
  ('mw_chat_owner_dev','pwa_chat_messages_v1(jsonb,uuid,integer,integer)'),
  ('mw_chat_owner_dev','pwa_chat_models_default_v1(jsonb)'),
  ('mw_chat_owner_dev','pwa_chat_proposal_cancel_v1(jsonb,uuid,uuid,text)'),
  ('mw_chat_owner_dev','pwa_chat_proposal_claim_v1(jsonb,uuid,uuid)'),
  ('mw_chat_owner_dev','pwa_chat_proposal_create_v1(jsonb,uuid,jsonb)'),
  ('mw_chat_owner_dev','pwa_chat_proposal_guard_v1()'),
  ('mw_chat_owner_dev','pwa_chat_proposal_json_v1(pwa_chat_proposals)'),
  ('mw_chat_owner_dev','pwa_chat_proposal_settle_v1(jsonb,uuid,uuid,jsonb)'),
  ('mw_chat_owner_dev','pwa_chat_proposals_v1(jsonb,uuid,uuid,integer)'),
  ('mw_chat_owner_dev','pwa_chat_thread_create_v1(jsonb,jsonb)'),
  ('mw_chat_owner_dev','pwa_chat_thread_json_v1(pwa_chat_threads)'),
  ('mw_chat_owner_dev','pwa_chat_thread_update_v1(jsonb,uuid,jsonb)'),
  ('mw_chat_owner_dev','pwa_chat_thread_v1(jsonb,uuid)'),
  ('mw_chat_owner_dev','pwa_chat_threads_v1(jsonb,text,timestamp with time zone,integer)'),
  ('mw_chat_owner_dev','pwa_chat_turn_begin_v1(jsonb,uuid,jsonb)'),
  ('mw_chat_owner_dev','pwa_chat_turn_complete_v1(jsonb,uuid,jsonb,jsonb,jsonb)'),
  ('mw_chat_owner_dev','pwa_chat_turn_presence_v1(jsonb,uuid,uuid,text)'),
  ('mw_changes_owner_dev','pwa_track_row_change()'),
  ('mw_jobs_dev','pwa_job_run_v1(text,date,text)'),
  ('mw_jobs_owner_dev','pwa_job_run_v1(text,date,text)'),
  ('mw_jobs_owner_dev','pwa_job_status_v1(integer)'),
  ('mw_jobs_owner_dev','pwa_row_changes_prune_v1()'),
  ('mw_jobs_owner_dev','pwa_worker_guard_v1(text)'),
  ('mw_ledger_owner_dev','sync_cash_ledger(text,text)'),
  ('mw_notify_api_dev','pwa_notify_history_content_v1(jsonb,uuid[])'),
  ('mw_notify_api_dev','pwa_notify_history_content_v2(jsonb,uuid[])'),
  ('mw_notify_api_dev','pwa_notify_history_v1(jsonb,timestamp with time zone,uuid)'),
  ('mw_notify_api_dev','pwa_notify_preference_v1(jsonb,boolean)'),
  ('mw_notify_api_dev','pwa_notify_revoke_v1(jsonb,uuid)'),
  ('mw_notify_api_dev','pwa_notify_status_v1(jsonb,text)'),
  ('mw_notify_api_dev','pwa_notify_subscribe_v1(jsonb,jsonb)'),
  ('mw_notify_api_dev','pwa_notify_target_v1(jsonb,uuid)'),
  ('mw_notify_dispatch_dev','pwa_claim_notifications_v1(integer,integer)'),
  ('mw_notify_dispatch_dev','pwa_notify_badge_v1(uuid,bigint)'),
  ('mw_notify_dispatch_dev','pwa_notify_candidates_v1(integer)'),
  ('mw_notify_dispatch_dev','pwa_notify_complete_v1(uuid,bigint,text)'),
  ('mw_notify_dispatch_dev','pwa_notify_content_v1(uuid,bigint)'),
  ('mw_notify_dispatch_dev','pwa_notify_content_v2(uuid,bigint)'),
  ('mw_notify_dispatch_dev','pwa_notify_content_v3(uuid,bigint)'),
  ('mw_notify_dispatch_dev','pwa_notify_content_v4(uuid,bigint)'),
  ('mw_notify_dispatch_dev','pwa_notify_content_v5(uuid,bigint)'),
  ('mw_notify_dispatch_dev','pwa_notify_enqueue_v1(uuid,uuid,bigint,boolean)'),
  ('mw_notify_dispatch_dev','pwa_notify_prepare_send_v1(uuid,bigint)'),
  ('mw_notify_dispatch_dev','pwa_notify_start_send_v1(uuid,bigint,bigint)'),
  ('mw_notify_owner_dev','pwa_capture_notification_v1()'),
  ('mw_notify_owner_dev','pwa_claim_notifications_v1(integer,integer)'),
  ('mw_notify_owner_dev','pwa_notify_actor_v1(jsonb)'),
  ('mw_notify_owner_dev','pwa_notify_badge_v1(uuid,bigint)'),
  ('mw_notify_owner_dev','pwa_notify_candidates_v1(integer)'),
  ('mw_notify_owner_dev','pwa_notify_chat_reply_v1(jsonb,uuid,uuid,text)'),
  ('mw_notify_owner_dev','pwa_notify_complete_v1(uuid,bigint,text)'),
  ('mw_notify_owner_dev','pwa_notify_content_v1(uuid,bigint)'),
  ('mw_notify_owner_dev','pwa_notify_content_v2(uuid,bigint)'),
  ('mw_notify_owner_dev','pwa_notify_content_v3(uuid,bigint)'),
  ('mw_notify_owner_dev','pwa_notify_content_v4(uuid,bigint)'),
  ('mw_notify_owner_dev','pwa_notify_content_v5(uuid,bigint)'),
  ('mw_notify_owner_dev','pwa_rebate_pending_v1(text)'),
  ('mw_notify_owner_dev','pwa_rebates_owed_v1(text)'),
  ('mw_notify_owner_dev','pwa_notify_eligible_v1(uuid,uuid)'),
  ('mw_notify_owner_dev','pwa_notify_enqueue_v1(uuid,uuid,bigint,boolean)'),
  ('mw_notify_owner_dev','pwa_notify_history_content_v1(jsonb,uuid[])'),
  ('mw_notify_owner_dev','pwa_notify_history_content_v2(jsonb,uuid[])'),
  ('mw_notify_owner_dev','pwa_notify_history_v1(jsonb,timestamp with time zone,uuid)'),
  ('mw_notify_owner_dev','pwa_notify_preference_v1(jsonb,boolean)'),
  ('mw_notify_owner_dev','pwa_notify_prepare_send_v1(uuid,bigint)'),
  ('mw_notify_owner_dev','pwa_notify_revoke_v1(jsonb,uuid)'),
  ('mw_notify_owner_dev','pwa_notify_review_requested_v1(text)'),
  ('mw_notify_owner_dev','pwa_notify_start_send_v1(uuid,bigint,bigint)'),
  ('mw_notify_owner_dev','pwa_notify_status_v1(jsonb,text)'),
  ('mw_notify_owner_dev','pwa_notify_subscribe_v1(jsonb,jsonb)'),
  ('mw_notify_owner_dev','pwa_notify_target_v1(jsonb,uuid)'),
  ('mw_notify_owner_dev','pwa_worker_guard_v1(text)'),
  ('mw_reviewer_dml','agent_audit.begin_operation(uuid,text,text,text,text,jsonb,text)'),
  ('mw_reviewer_dml','sync_cash_ledger(text,text)');
CREATE TEMP VIEW am_actual_routines AS
 SELECT coalesce(g.rolname::text,'PUBLIC') AS grantee, p.oid::regprocedure::text AS routine
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a LEFT JOIN pg_roles g ON g.oid=a.grantee
 WHERE n.nspname IN ('public','agent_audit') AND a.privilege_type='EXECUTE'
   AND coalesce(g.rolname::text,'PUBLIC')<>'postgres' AND (a.grantee<>0 OR p.proname LIKE 'pwa\_%');
SELECT pg_temp.am_diff('routine grants',
 ARRAY(SELECT format('%s %s',grantee,routine) FROM (SELECT * FROM am_actual_routines EXCEPT SELECT * FROM am_expected_routines) x ORDER BY 1),
 ARRAY(SELECT format('%s %s',grantee,routine) FROM (SELECT * FROM am_expected_routines EXCEPT SELECT * FROM am_actual_routines) x ORDER BY 1));

-- 3. Role memberships among application roles.
CREATE TEMP TABLE am_expected_members(member text, granted text, inherit_option boolean, set_option boolean) ON COMMIT DROP;
INSERT INTO am_expected_members VALUES
  ('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','mw_app_dev',true,false),
  ('mw-credit-app-chat-dev@clever-oasis-508610-n7.iam','mw_chat_api_dev',true,false),
  ('mw-credit-app-chat-dev@clever-oasis-508610-n7.iam','mw_chat_read_dev',false,true),
  ('mw_app_dev_journal_owner','mw_app_dev',true,true),
  ('postgres','mw_business_audit_owner',true,true);
CREATE TEMP VIEW am_actual_members AS
 SELECT r.rolname::text AS member, g.rolname::text AS granted, m.inherit_option, m.set_option
 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member JOIN pg_roles g ON g.oid=m.roleid
 WHERE r.rolname NOT LIKE 'pg\_%';
SELECT pg_temp.am_diff('memberships',
 ARRAY(SELECT format('%s>%s %s/%s',member,granted,inherit_option,set_option) FROM (SELECT * FROM am_actual_members EXCEPT SELECT * FROM am_expected_members) x ORDER BY 1),
 ARRAY(SELECT format('%s>%s %s/%s',member,granted,inherit_option,set_option) FROM (SELECT * FROM am_expected_members EXCEPT SELECT * FROM am_actual_members) x ORDER BY 1));

-- 4. Effective-privilege spot checks for the rules the review relied on.
DO $$ BEGIN
 -- The disposable postgres is a superuser; in Cloud SQL it is not, so check its ACL entry.
 IF EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE c.oid='public.pwa_notification_events'::regclass AND a.grantee='postgres'::regrole) THEN
  RAISE EXCEPTION 'postgres must not hold a direct grant on notification events'; END IF;
 IF has_function_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_claim_notifications_v1(integer,integer)','EXECUTE') THEN RAISE EXCEPTION 'command user must not claim notifications'; END IF;
 IF NOT has_function_privilege('mw_jobs_dev','public.pwa_job_run_v1(text,date,text)','EXECUTE') THEN RAISE EXCEPTION 'jobs role must run jobs'; END IF;
 IF has_function_privilege('mw-credit-app-read-dev@clever-oasis-508610-n7.iam','public.pwa_submit_operation_v2(text)','EXECUTE') THEN RAISE EXCEPTION 'read user must not submit operations'; END IF;
 -- V93 (DB-ACCESS-08): the ledger projection is the ledger owner's pinned definer; lock-only column
 -- grants (attacl, not listed in section 1) exist exactly where the design needs them; no
 -- migration-owned direct ledger write for the capability or the reviewer.
 IF NOT (SELECT prosecdef AND pg_get_userbyid(proowner)='mw_ledger_owner_dev' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid='public.sync_cash_ledger(text,text)'::regprocedure) THEN RAISE EXCEPTION 'sync_cash_ledger must be the ledger owner''s pinned definer'; END IF;
 IF has_function_privilege('mw-credit-app-read-dev@clever-oasis-508610-n7.iam','public.sync_cash_ledger(text,text)','EXECUTE') THEN RAISE EXCEPTION 'read user must not execute the ledger definer'; END IF;
 IF NOT has_column_privilege('mw_ledger_owner_dev','public."Cash Accounts"','Account Label','UPDATE') OR has_table_privilege('mw_ledger_owner_dev','public."Cash Accounts"','UPDATE')
  OR NOT has_column_privilege('mw_ledger_owner_dev','public."Cash Holders"','Holder Name','UPDATE') OR has_table_privilege('mw_ledger_owner_dev','public."Cash Holders"','UPDATE') THEN RAISE EXCEPTION 'ledger owner lock-only column grants differ'; END IF;
 IF NOT has_column_privilege('mw_ledger_owner_dev','public.r008_cash_account_cutover','Opening Balance','UPDATE') OR NOT has_column_privilege('mw_ledger_owner_dev','public.r008_cash_account_cutover','Notes','UPDATE')
  OR has_table_privilege('mw_ledger_owner_dev','public.r008_cash_account_cutover','UPDATE') OR has_any_column_privilege('mw_ledger_owner_dev','public.r008_cash_account_cutover','INSERT') THEN RAISE EXCEPTION 'ledger owner r008 opening restatement must be the two-column UPDATE only'; END IF;
 IF NOT has_column_privilege('mw_reviewer_dml','public."Cash Ledger"','Created At','UPDATE') OR has_table_privilege('mw_reviewer_dml','public."Cash Ledger"','UPDATE') THEN RAISE EXCEPTION 'reviewer must hold the lock-only Created At column grant and no table UPDATE'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['mw_app_dev','mw_reviewer_dml']) r CROSS JOIN unnest(ARRAY['INSERT','UPDATE','DELETE']) p WHERE has_table_privilege(r,'public."Cash Ledger"',p)) THEN RAISE EXCEPTION 'no migration-owned direct Cash Ledger write for the capability or the reviewer'; END IF;
 IF EXISTS(SELECT 1 FROM pg_auth_members WHERE member='mw_ledger_owner_dev'::regrole OR roleid='mw_ledger_owner_dev'::regrole) THEN RAISE EXCEPTION 'ledger owner must hold and grant no membership'; END IF;
 -- V97 (R078): both change-log functions are the change owner's pinned definers; only the definer writes the log.
 IF EXISTS(SELECT 1 FROM pg_proc WHERE oid IN ('public.pwa_track_row_change()'::regprocedure,'public.pwa_row_changes_prune_v1()'::regprocedure)
   AND NOT (prosecdef AND pg_get_userbyid(proowner)='mw_changes_owner_dev' AND 'search_path=pg_catalog, public'=ANY(proconfig))) THEN RAISE EXCEPTION 'change-log functions must be the change owner''s pinned definers'; END IF;
 IF EXISTS(SELECT 1 FROM pg_auth_members WHERE member='mw_changes_owner_dev'::regrole OR roleid='mw_changes_owner_dev'::regrole) THEN RAISE EXCEPTION 'change owner must hold and grant no membership'; END IF;
 -- V98: the capability (and the command user through it) reads the log and its sequence, SELECT only.
 IF NOT has_table_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_row_changes','SELECT') OR NOT has_sequence_privilege('mw_app_dev','public.pwa_row_changes_seq_seq','SELECT')
   OR has_sequence_privilege('mw_app_dev','public.pwa_row_changes_seq_seq','USAGE') OR has_sequence_privilege('mw_app_dev','public.pwa_row_changes_seq_seq','UPDATE') THEN RAISE EXCEPTION 'mw_app_dev must read pwa_row_changes and its sequence with SELECT only'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['mw_app_dev','mw_app_dev_journal_owner','mw_reviewer_dml','mw_jobs_owner_dev','mw_jobs_dev','mw_ledger_owner_dev','mw-credit-app-command-dev@clever-oasis-508610-n7.iam','mw-credit-app-read-dev@clever-oasis-508610-n7.iam']) r
   CROSS JOIN unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege(r,'public.pwa_row_changes',p)) THEN RAISE EXCEPTION 'no migration-owned direct pwa_row_changes write outside the change owner'; END IF;
 -- V99 (R080): the content facts RPC is the notify owner's pinned definer, executable only by the dispatch
 -- capability; the owner reads exactly the source columns it needs (column grants, attacl), no whole table.
 -- V100 (R081) adds "Borrowers" "Description", the English name for English-preference recipients.
 IF NOT (SELECT prosecdef AND pg_get_userbyid(proowner)='mw_notify_owner_dev' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid='public.pwa_notify_content_v1(uuid,bigint)'::regprocedure) THEN RAISE EXCEPTION 'pwa_notify_content_v1 must be the notify owner''s pinned definer'; END IF;
 IF EXISTS(SELECT 1 FROM (VALUES ('Partners','Language Preference'),('Payments','Row ID'),('Payments','Ref Borrower'),('Payments','Amount Received'),
   ('Loans','Row ID'),('Loans','Ref Borrowers'),('Loans','Principal Amount'),('Borrowers','Row ID'),('Borrowers','Borrower Name'),('Borrowers','Description')) v(t,c) WHERE NOT has_column_privilege('mw_notify_owner_dev',format('public.%I',t),c,'SELECT'))
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['Partners','Payments','Loans','Borrowers']) t WHERE has_table_privilege('mw_notify_owner_dev',format('public.%I',t),'SELECT'))
  OR has_column_privilege('mw_notify_owner_dev','public."Partners"','Partner Name','SELECT')
  OR has_column_privilege('mw_notify_owner_dev','public."Payments"','Notes','SELECT') OR has_column_privilege('mw_notify_owner_dev','public."Borrowers"','Borrower Note','SELECT') THEN RAISE EXCEPTION 'notify owner source column grants differ'; END IF;
 -- V132 (R118): content v3 is the same pinned definer; the owner reads only "Ref Payment" and "Late Charge Paid" of Repayments.
 IF NOT (SELECT prosecdef AND pg_get_userbyid(proowner)='mw_notify_owner_dev' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid='public.pwa_notify_content_v3(uuid,bigint)'::regprocedure)
  OR NOT has_column_privilege('mw_notify_owner_dev','public."Repayments"','Ref Payment','SELECT') OR NOT has_column_privilege('mw_notify_owner_dev','public."Repayments"','Late Charge Paid','SELECT')
  OR has_table_privilege('mw_notify_owner_dev','public."Repayments"','SELECT') OR has_column_privilege('mw_notify_owner_dev','public."Repayments"','Interest Paid','SELECT') THEN
  RAISE EXCEPTION 'pwa_notify_content_v3 must be the notify owner''s pinned definer reading two Repayments columns'; END IF;
 -- V134 (R119): content v4 is the same pinned definer over the same column grants (no new grant).
 IF NOT (SELECT prosecdef AND pg_get_userbyid(proowner)='mw_notify_owner_dev' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid='public.pwa_notify_content_v4(uuid,bigint)'::regprocedure) THEN
  RAISE EXCEPTION 'pwa_notify_content_v4 must be the notify owner''s pinned definer'; END IF;
 -- V103 (R089): the history content RPC is the notify owner's pinned definer over the same column grants (no new grant).
 IF NOT (SELECT prosecdef AND pg_get_userbyid(proowner)='mw_notify_owner_dev' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid='public.pwa_notify_history_content_v1(jsonb,uuid[])'::regprocedure) THEN RAISE EXCEPTION 'pwa_notify_history_content_v1 must be the notify owner''s pinned definer'; END IF;
 -- V104 (R090): the chat owner owns the four tables and every pwa_chat_* routine and is NOLOGIN with no membership;
 -- the API role executes the eight RPCs and reads no table; the SQL-tool role (operator grants outside Git) holds
 -- nothing on a chat table or RPC; the PROD default-privilege role gets no chat EXECUTE; the definer reads its columns.
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('mw_chat_owner_dev','mw_chat_api_dev','mw_chat_read_dev') AND (rolcanlogin OR rolsuper OR rolbypassrls))
  OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member='mw_chat_owner_dev'::regrole OR roleid='mw_chat_owner_dev'::regrole) THEN RAISE EXCEPTION 'chat owner must be closed, holding and granting no membership'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['mw_chat_api_dev','mw_chat_read_dev','mw-credit-app-chat-dev@clever-oasis-508610-n7.iam']) r
   CROSS JOIN unnest(ARRAY['public.pwa_chat_threads','public.pwa_chat_messages','public.pwa_chat_history','public.pwa_chat_tool_calls','public.pwa_chat_proposals']) t
   CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege(r,t,p)) THEN RAISE EXCEPTION 'no direct chat table privilege outside the chat owner'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'pwa\_chat\_%' AND (has_function_privilege('mw_chat_read_dev',p.oid,'EXECUTE')
   OR (EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mw_integration_agent') AND has_function_privilege('mw_integration_agent',p.oid,'EXECUTE')))) THEN RAISE EXCEPTION 'the SQL-tool and agent roles must not execute a chat routine'; END IF;
 IF NOT has_function_privilege('mw-credit-app-chat-dev@clever-oasis-508610-n7.iam','public.pwa_chat_turn_begin_v1(jsonb,uuid,jsonb)','EXECUTE')
  OR has_function_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_chat_turn_begin_v1(jsonb,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'only the chat user executes the chat RPCs'; END IF;
 -- V105 (R090 batch 2): the notify owner reads exactly four thread columns by column grant (the only cross-owner grant);
 -- the API role executes exactly ten routines (nine chat RPCs and the reply event), the SQL-tool role only the job
 -- status from the migration chain; the agent role executes neither new routine and reads no job run.
 IF (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x WHERE a.attrelid='public.pwa_chat_threads'::regclass AND x.grantee='mw_notify_owner_dev'::regrole AND x.privilege_type='SELECT')
   IS DISTINCT FROM ARRAY['id','partner_id','status','title'] OR has_table_privilege('mw_notify_owner_dev','public.pwa_chat_threads','SELECT')
   OR EXISTS(SELECT 1 FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x WHERE a.attrelid='public.pwa_chat_threads'::regclass AND x.grantee<>'mw_notify_owner_dev'::regrole) THEN
  RAISE EXCEPTION 'pwa_chat_threads column grants must be the notify owner''s four columns only'; END IF;
 -- V118 (R106): five proposal RPCs more (16); the SQL-tool role still only the job status.
 IF (SELECT count(*) FROM am_actual_routines WHERE grantee='mw_chat_api_dev')<>16 OR (SELECT count(*) FROM am_actual_routines WHERE grantee='mw_chat_read_dev')<>1 THEN
  RAISE EXCEPTION 'chat API role must execute 16 routines and the SQL-tool role 1 from the migration chain'; END IF;
 -- V118: the chat owner reads Partners by column grant only ("AI Reviewer" added for the reviewer gate).
 IF NOT (SELECT bool_and(has_column_privilege('mw_chat_owner_dev','public."Partners"',c,'SELECT')) FROM unnest(ARRAY['Row ID','Login Email','Language Preference','AI Reviewer']) c)
  OR has_table_privilege('mw_chat_owner_dev','public."Partners"','SELECT') OR has_column_privilege('mw_chat_owner_dev','public."Partners"','Partner Role','SELECT') THEN
  RAISE EXCEPTION 'the chat owner must read exactly its Partners columns'; END IF;
 IF (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x WHERE a.attrelid='public.pwa_chat_messages'::regclass AND x.grantee='mw_notify_owner_dev'::regrole AND x.privilege_type='SELECT')
   IS DISTINCT FROM ARRAY['id','thread_id'] OR has_table_privilege('mw_notify_owner_dev','public.pwa_chat_messages','SELECT') THEN
  RAISE EXCEPTION 'the notify owner must read exactly pwa_chat_messages (id, thread_id) by column grant'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mw_integration_agent') AND (has_function_privilege('mw_integration_agent','public.pwa_job_status_v1(integer)','EXECUTE')
   OR has_function_privilege('mw_integration_agent','public.pwa_notify_chat_reply_v1(jsonb,uuid,uuid,text)','EXECUTE')) THEN RAISE EXCEPTION 'the agent role must not execute the V105 routines'; END IF;
 IF NOT has_column_privilege('postgres','public.pwa_chat_messages','text','SELECT') OR EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) x WHERE c.oid='public.pwa_chat_messages'::regclass AND x.grantee='postgres'::regrole) THEN
  RAISE EXCEPTION 'the Cost page definer reads its chat columns by column grant only'; END IF;
END $$;
-- R091 V107: the agent native command route is retired; its V90 function is gone and the command journal stays.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_proc WHERE proname='pwa_submit_agent_operation_v1') THEN RAISE EXCEPTION 'V107: pwa_submit_agent_operation_v1 must not exist'; END IF;
 IF to_regprocedure('public.pwa_submit_operation_v2(text)') IS NULL OR to_regclass('public.pwa_payment_commands') IS NULL THEN RAISE EXCEPTION 'V107 must leave the command submit route and its journal'; END IF;
END $$;
-- V109 (R094): the agent's SELECT on the notification, push and jobs tables is revoked by their owners. The disposable
-- chain never grants it (the tables predate the CI default-privilege fixture), so the PROD state is seeded here: the
-- role (when absent) and SELECT granted by each owner, as the pre-R085 public default left it after the owner change,
-- plus the same grant on pwa_row_changes, which V109 must keep. V109 then runs again (it is re-runnable) and must
-- leave exactly the five revoked and everything else, default privileges included, unchanged.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mw_integration_agent') THEN CREATE ROLE mw_integration_agent NOLOGIN NOINHERIT; END IF;
END $$;
CREATE TEMP TABLE am_v109_defaults ON COMMIT DROP AS SELECT defaclrole,defaclnamespace,defaclobjtype,defaclacl::text AS acl FROM pg_default_acl;
SET LOCAL ROLE mw_notify_owner_dev;
GRANT SELECT ON public.pwa_notification_events,public.pwa_notification_preferences,public.pwa_notification_deliveries,public.pwa_push_subscriptions TO mw_integration_agent;
RESET ROLE;
SET LOCAL ROLE mw_jobs_owner_dev;
GRANT SELECT ON public.pwa_job_runs TO mw_integration_agent;
RESET ROLE;
DO $$
DECLARE owner text:=(SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.pwa_row_changes'::regclass);
BEGIN
 EXECUTE format('SET LOCAL ROLE %I',owner);
 GRANT SELECT ON public.pwa_row_changes TO mw_integration_agent;
 RESET ROLE;
 IF NOT (has_table_privilege('mw_integration_agent','public.pwa_notification_events','SELECT') AND has_table_privilege('mw_integration_agent','public.pwa_job_runs','SELECT')) THEN
  RAISE EXCEPTION 'V109 fixture: the seeded owner grants are missing'; END IF;
END $$;
\ir ../../database/migrations/V109__revoke_agent_select_pwa_state.sql
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['pwa_notification_events','pwa_notification_preferences','pwa_notification_deliveries','pwa_push_subscriptions','pwa_job_runs']) n
   WHERE has_table_privilege('mw_integration_agent',format('public.%I',n),'SELECT') OR has_any_column_privilege('mw_integration_agent',format('public.%I',n),'SELECT')) THEN
  RAISE EXCEPTION 'V109: mw_integration_agent must not read the notification, push and jobs tables'; END IF;
 IF NOT has_table_privilege('mw_integration_agent','public.pwa_row_changes','SELECT') THEN RAISE EXCEPTION 'V109 must not touch pwa_row_changes'; END IF;
 IF EXISTS(SELECT defaclrole,defaclnamespace,defaclobjtype,defaclacl::text FROM pg_default_acl EXCEPT SELECT * FROM am_v109_defaults)
  OR EXISTS(SELECT * FROM am_v109_defaults EXCEPT SELECT defaclrole,defaclnamespace,defaclobjtype,defaclacl::text FROM pg_default_acl) THEN
  RAISE EXCEPTION 'V109 must not change default privileges'; END IF;
END $$;
-- V110 (R095): the agent's SELECT on pwa_row_changes (still seeded above) and postgres's public SELECT ON TABLES default
-- for it go; the public EXECUTE default, other roles' defaults and the cash statement's reads stay. Seeded as PROD has
-- them after R091, then V110 runs again (re-runnable).
GRANT SELECT ON public."Partners",public."Cash Accounts",public."Borrowers",public.cash_statement_account_effects,public.r008_cash_account_cutover TO mw_integration_agent;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO mw_integration_agent;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON ROUTINES TO mw_integration_agent;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO mw_app_dev;
\ir ../../database/migrations/V110__revoke_agent_default_select.sql
DO $$
DECLARE agent_defaults text;
BEGIN
 IF has_table_privilege('mw_integration_agent','public.pwa_row_changes','SELECT') THEN RAISE EXCEPTION 'V110: the agent must not read pwa_row_changes'; END IF;
 SELECT string_agg(d.defaclobjtype::text||':'||a.privilege_type,',' ORDER BY d.defaclobjtype,a.privilege_type) INTO agent_defaults
 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
 WHERE d.defaclrole='postgres'::regrole AND d.defaclnamespace='public'::regnamespace AND a.grantee='mw_integration_agent'::regrole;
 IF agent_defaults IS DISTINCT FROM 'f:EXECUTE' THEN RAISE EXCEPTION 'V110: the agent''s public defaults must be the EXECUTE one only, got %',agent_defaults; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a WHERE d.defaclrole='postgres'::regrole
   AND d.defaclnamespace='public'::regnamespace AND d.defaclobjtype='r' AND a.grantee='mw_app_dev'::regrole AND a.privilege_type='SELECT') THEN
  RAISE EXCEPTION 'V110 must keep other roles'' table defaults'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['public."Partners"','public."Cash Accounts"','public."Borrowers"','public.cash_statement_account_effects','public.r008_cash_account_cutover']) r
   WHERE NOT has_table_privilege('mw_integration_agent',r::regclass,'SELECT')) THEN RAISE EXCEPTION 'V110 must keep the cash statement''s reads'; END IF;
END $$;
-- A table postgres creates now is not readable by the agent.
CREATE TABLE public.v110_probe(id integer);
DO $$ BEGIN
 IF has_table_privilege('mw_integration_agent','public.v110_probe','SELECT') THEN RAISE EXCEPTION 'V110: a new public table must not reach the agent by default'; END IF;
END $$;
-- V111 (R095): the agent reads the borrower payer name ("Communication Name") through its kept whole-table SELECT and
-- writes nothing; the two command functions keep their journal owner and no PUBLIC EXECUTE.
DO $$ BEGIN
 IF NOT has_column_privilege('mw_integration_agent','public."Borrowers"','Communication Name','SELECT') THEN RAISE EXCEPTION 'V111: the agent must read the payer name'; END IF;
 IF has_table_privilege('mw_integration_agent','public."Borrowers"','INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_any_column_privilege('mw_integration_agent','public."Borrowers"','INSERT,UPDATE') THEN RAISE EXCEPTION 'V111: the agent must not write borrowers'; END IF;
 IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.pwa_submit_agent_receipt_v1(text)'::regprocedure)<>'mw_app_dev_journal_owner'
  OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.pwa_submit_selected_charges_v1(text)'::regprocedure)<>'mw_app_dev_journal_owner'
  OR has_function_privilege('public','public.pwa_submit_agent_receipt_v1(text)','EXECUTE') OR has_function_privilege('public','public.pwa_submit_selected_charges_v1(text)','EXECUTE') THEN
  RAISE EXCEPTION 'V111 changed a command function owner or PUBLIC access'; END IF;
END $$;
-- V123 (R111): the pay-forward booking helper is the journal owner's only; the application role calling it is refused
-- (no EXECUTE, and the body's own guard refuses any other current_user, as a reconcile grant would otherwise allow).
DO $$ BEGIN
 IF has_function_privilege('mw_app_dev','public.pwa_apply_pay_forward_v1(jsonb,jsonb,date)','EXECUTE') OR has_function_privilege('public','public.pwa_apply_pay_forward_v1(jsonb,jsonb,date)','EXECUTE') THEN RAISE EXCEPTION 'V123: the application role executes the booking helper'; END IF;
 IF obj_description('public.pwa_apply_pay_forward_v1(jsonb,jsonb,date)'::regprocedure,'pg_proc') NOT LIKE 'mw-access:governance%' THEN RAISE EXCEPTION 'V123: the booking helper must carry the governance comment'; END IF;
END $$;
SAVEPOINT v123_probe;
GRANT EXECUTE ON FUNCTION public.pwa_apply_pay_forward_v1(jsonb,jsonb,date) TO mw_app_dev;
SET LOCAL ROLE mw_app_dev;
DO $$ BEGIN
 PERFORM public.pwa_apply_pay_forward_v1('[]'::jsonb,'[]'::jsonb,current_date);
 RAISE EXCEPTION 'V123: the application role ran the booking helper';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;
ROLLBACK TO SAVEPOINT v123_probe;
-- V137 (R129): content v5 is the notify owner's pinned definer; the owner reads the settlement's four columns and two more
-- expense columns by column grant; no PUBLIC or agent EXECUTE on the new functions; the legacy conversion and the trigger
-- functions are their owner's only; the DEV reconcile keeps the table read-only for the app role (app-role-policy.mjs).
DO $$ BEGIN
 IF NOT (SELECT prosecdef AND pg_get_userbyid(proowner)='mw_notify_owner_dev' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid='public.pwa_notify_content_v5(uuid,bigint)'::regprocedure) THEN
  RAISE EXCEPTION 'pwa_notify_content_v5 must be the notify owner''s pinned definer'; END IF;
 IF (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x WHERE a.attrelid='public.pwa_rebate_settlements'::regclass AND x.grantee='mw_notify_owner_dev'::regrole AND x.privilege_type='SELECT')
   IS DISTINCT FROM ARRAY['amount','id','payee_borrower_id','settlement_date'] OR has_table_privilege('mw_notify_owner_dev','public.pwa_rebate_settlements','SELECT')
  OR NOT has_column_privilege('mw_notify_owner_dev','public."Business Expenses"','Rule Version','SELECT') OR NOT has_column_privilege('mw_notify_owner_dev','public."Business Expenses"','Ref Rebate Settlement','SELECT')
  OR has_table_privilege('mw_notify_owner_dev','public."Business Expenses"','SELECT') THEN RAISE EXCEPTION 'V137: notify owner column grants differ'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['pwa_rebate_pending_v1(text)','pwa_rebates_owed_v1(text)','pwa_rebate_settlement_version_v1(text)','pwa_apply_rebate_settlement_v1(text)',
   'pwa_convert_legacy_rebate_v1(text)','rebate_settlement_cash_source()','rebate_settlement_row_guard()','pwa_notify_content_v5(uuid,bigint)']) r
   WHERE has_function_privilege('public',('public.'||r)::regprocedure,'EXECUTE')
    OR (EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mw_integration_agent') AND has_function_privilege('mw_integration_agent',('public.'||r)::regprocedure,'EXECUTE'))) THEN
  RAISE EXCEPTION 'V137: PUBLIC or the agent executes a new function'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['mw_app_dev','mw_app_dev_journal_owner','mw_notify_owner_dev','mw_ledger_owner_dev','mw-credit-app-command-dev@clever-oasis-508610-n7.iam']) r
   WHERE has_function_privilege(r,'public.pwa_convert_legacy_rebate_v1(text)','EXECUTE')) THEN RAISE EXCEPTION 'V137: only postgres may run the legacy rebate conversion'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege('mw_app_dev','public.pwa_rebate_settlements',p)) THEN
  RAISE EXCEPTION 'V137: the application role must read pwa_rebate_settlements only'; END IF;
END $$;
-- V155 (R184): the notify owner reads two columns of the allocations (push v5 calls the pending rules) and nothing of the
-- settlement's new column; the plan runs with the caller's rights, no PUBLIC or agent execution; the application role reads
-- the allocations only (app-role-policy.mjs) and nobody but the table owner may update or truncate them.
DO $$ BEGIN
 IF (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x WHERE a.attrelid='public.pwa_rebate_settlement_allocations'::regclass AND x.grantee='mw_notify_owner_dev'::regrole AND x.privilege_type='SELECT')
   IS DISTINCT FROM ARRAY['amount','expense_id'] OR has_table_privilege('mw_notify_owner_dev','public.pwa_rebate_settlement_allocations','SELECT')
  OR has_column_privilege('mw_notify_owner_dev','public.pwa_rebate_settlements','offset_payment_id','SELECT') THEN RAISE EXCEPTION 'V155: notify owner column grants differ'; END IF;
 IF (SELECT prosecdef OR provolatile<>'s' FROM pg_proc WHERE oid='public.pwa_rebate_offset_plan_v1(text,numeric,date)'::regprocedure)
  OR has_function_privilege('public','public.pwa_rebate_offset_plan_v1(text,numeric,date)','EXECUTE')
  OR (EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mw_integration_agent') AND has_function_privilege('mw_integration_agent','public.pwa_rebate_offset_plan_v1(text,numeric,date)','EXECUTE')) THEN
  RAISE EXCEPTION 'V155: pwa_rebate_offset_plan_v1 must be a stable invoker function without PUBLIC or agent execution'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege('mw_app_dev','public.pwa_rebate_settlement_allocations',p))
  OR EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE c.oid='public.pwa_rebate_settlement_allocations'::regclass AND a.grantee<>c.relowner AND a.privilege_type IN ('UPDATE','TRUNCATE')) THEN
  RAISE EXCEPTION 'V155: the allocations are read-only for the application role and never updated'; END IF;
END $$;
-- V146 (R146): the group chat summary put runs with the caller's rights (owner postgres, pinned search_path, no PUBLIC
-- execution); only the application role (and the command login through it) writes the table; the reader login, the chat
-- roles, the other owner roles and the reviewer hold nothing from the migration.
DO $$ BEGIN
 IF NOT (SELECT NOT prosecdef AND pg_get_userbyid(proowner)='postgres' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid='public.pwa_put_group_chat_summary_v1(text)'::regprocedure)
  OR (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.pwa_group_chat_summaries'::regclass)<>'postgres' THEN RAISE EXCEPTION 'V146: the put must be postgres''s invoker-rights function over postgres''s table'; END IF;
 IF NOT has_function_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_put_group_chat_summary_v1(text)','EXECUTE')
  OR NOT has_table_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_group_chat_summaries','INSERT') THEN RAISE EXCEPTION 'V146: the command login stores group chat summaries through mw_app_dev'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['mw-credit-app-read-dev@clever-oasis-508610-n7.iam','mw-credit-app-chat-dev@clever-oasis-508610-n7.iam','mw_chat_read_dev','mw_chat_api_dev','mw_reviewer_dml',
    'mw_jobs_owner_dev','mw_notify_owner_dev','mw_ledger_owner_dev','mw_changes_owner_dev']) r
   WHERE has_function_privilege(r,'public.pwa_put_group_chat_summary_v1(text)','EXECUTE') OR has_any_column_privilege(r,'public.pwa_group_chat_summaries','SELECT')
    OR EXISTS(SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege(r,'public.pwa_group_chat_summaries',p))) THEN
  RAISE EXCEPTION 'V146: no migration-owned group chat summary access outside the application role'; END IF;
 IF has_table_privilege('mw_app_dev','public.pwa_group_chat_summaries','TRUNCATE') THEN RAISE EXCEPTION 'V146: the application role must not truncate the summaries'; END IF;
END $$;
-- V147 (R149): the seen mark runs with the caller's rights (owner postgres, pinned search_path, no PUBLIC execution); only
-- the application role (and the command login through it) writes the table; nobody else holds anything from the migration.
DO $$ BEGIN
 IF NOT (SELECT NOT prosecdef AND pg_get_userbyid(proowner)='postgres' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid='public.pwa_mark_group_chat_seen_v1(jsonb,text,timestamptz)'::regprocedure)
  OR (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.pwa_group_chat_seen'::regclass)<>'postgres' THEN RAISE EXCEPTION 'V147: the mark must be postgres''s invoker-rights function over postgres''s table'; END IF;
 IF NOT has_function_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_mark_group_chat_seen_v1(jsonb,text,timestamptz)','EXECUTE')
  OR NOT has_table_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_group_chat_seen','INSERT') THEN RAISE EXCEPTION 'V147: the command login records seen values through mw_app_dev'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['mw-credit-app-read-dev@clever-oasis-508610-n7.iam','mw-credit-app-chat-dev@clever-oasis-508610-n7.iam','mw_chat_read_dev','mw_chat_api_dev','mw_reviewer_dml',
    'mw_jobs_owner_dev','mw_notify_owner_dev','mw_ledger_owner_dev','mw_changes_owner_dev']) r
   WHERE has_function_privilege(r,'public.pwa_mark_group_chat_seen_v1(jsonb,text,timestamptz)','EXECUTE') OR has_any_column_privilege(r,'public.pwa_group_chat_seen','SELECT')
    OR EXISTS(SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege(r,'public.pwa_group_chat_seen',p))) THEN
  RAISE EXCEPTION 'V147: no migration-owned group chat seen access outside the application role'; END IF;
 IF has_table_privilege('mw_app_dev','public.pwa_group_chat_seen','TRUNCATE') THEN RAISE EXCEPTION 'V147: the application role must not truncate the seen values'; END IF;
END $$;
-- V150 (R165): both refresh functions run with the caller's rights (owner postgres, pinned search_path, no PUBLIC execution);
-- only the application role (and the command login through it) writes the table; the reader, the chat roles and the
-- closed owners hold nothing from the migration (the reader's column grant is the operator's step).
DO $$ DECLARE fn text; BEGIN
 FOREACH fn IN ARRAY ARRAY['public.pwa_request_group_chat_refresh_v1(jsonb,text)','public.pwa_complete_group_chat_refresh_v1(text)'] LOOP
  IF NOT (SELECT NOT prosecdef AND pg_get_userbyid(proowner)='postgres' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid=fn::regprocedure) THEN
   RAISE EXCEPTION 'V150: % must be postgres''s invoker-rights function',fn; END IF;
  IF NOT has_function_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam',fn,'EXECUTE') THEN RAISE EXCEPTION 'V150: the command login runs % through mw_app_dev',fn; END IF;
 END LOOP;
 IF (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.pwa_group_chat_refresh_requests'::regclass)<>'postgres'
  OR NOT has_table_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_group_chat_refresh_requests','INSERT') THEN RAISE EXCEPTION 'V150: postgres''s table, written by the command login through mw_app_dev'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['mw-credit-app-read-dev@clever-oasis-508610-n7.iam','mw-credit-app-chat-dev@clever-oasis-508610-n7.iam','mw_chat_read_dev','mw_chat_api_dev','mw_reviewer_dml',
    'mw_jobs_owner_dev','mw_notify_owner_dev','mw_ledger_owner_dev','mw_changes_owner_dev']) r
   WHERE has_function_privilege(r,'public.pwa_request_group_chat_refresh_v1(jsonb,text)','EXECUTE') OR has_function_privilege(r,'public.pwa_complete_group_chat_refresh_v1(text)','EXECUTE')
    OR has_any_column_privilege(r,'public.pwa_group_chat_refresh_requests','SELECT')
    OR EXISTS(SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege(r,'public.pwa_group_chat_refresh_requests',p))) THEN
  RAISE EXCEPTION 'V150: no migration-owned group chat refresh access outside the application role'; END IF;
 IF has_table_privilege('mw_app_dev','public.pwa_group_chat_refresh_requests','TRUNCATE') THEN RAISE EXCEPTION 'V150: the application role must not truncate the refresh requests'; END IF;
END $$;
-- V158 (R202): the five review functions run with the caller's rights (owner postgres, pinned search_path, no PUBLIC
-- execution); the event insert is the notify owner's pinned definer for the application role only; only the application
-- role (and the command login through it) writes the table and the notify owner reads it; the notify owner reads the two
-- reviewer flags of Partners by column grant; the reader, the chat roles and the other closed owners hold nothing.
DO $$ DECLARE fn text; fns text[]:=ARRAY['public.pwa_put_review_items_v1(text)','public.pwa_review_items_v1(jsonb,text)','public.pwa_request_review_decision_v1(jsonb,text)',
  'public.pwa_waiting_review_decisions_v1()','public.pwa_complete_review_decision_v1(text)']; BEGIN
 FOREACH fn IN ARRAY fns LOOP
  IF NOT (SELECT NOT prosecdef AND pg_get_userbyid(proowner)='postgres' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid=fn::regprocedure) THEN
   RAISE EXCEPTION 'V158: % must be postgres''s invoker-rights function',fn; END IF;
 END LOOP;
 IF NOT (SELECT prosecdef AND pg_get_userbyid(proowner)='mw_notify_owner_dev' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid='public.pwa_notify_review_requested_v1(text)'::regprocedure)
  OR obj_description('public.pwa_notify_review_requested_v1(text)'::regprocedure,'pg_proc') NOT LIKE 'mw-access:governance%' THEN
  RAISE EXCEPTION 'V158: the review event insert must be the notify owner''s pinned definer with the governance comment'; END IF;
 FOREACH fn IN ARRAY fns||'public.pwa_notify_review_requested_v1(text)'::text LOOP
  IF NOT has_function_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam',fn,'EXECUTE') THEN RAISE EXCEPTION 'V158: the command login runs % through mw_app_dev',fn; END IF;
  IF EXISTS(SELECT 1 FROM unnest(ARRAY['mw-credit-app-read-dev@clever-oasis-508610-n7.iam','mw-credit-app-chat-dev@clever-oasis-508610-n7.iam','mw_chat_read_dev','mw_chat_api_dev','mw_reviewer_dml',
     'mw_jobs_owner_dev','mw_ledger_owner_dev','mw_changes_owner_dev','mw_notify_api_dev','mw_notify_dispatch_dev']) r WHERE has_function_privilege(r,fn,'EXECUTE'))
   OR (fn NOT LIKE '%pwa_notify_review_requested_v1%' AND has_function_privilege('mw_notify_owner_dev',fn,'EXECUTE')) THEN
   RAISE EXCEPTION 'V158: no execution of % outside the application role',fn; END IF;
 END LOOP;
 IF (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.pwa_review_items'::regclass)<>'postgres'
  OR NOT has_table_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.pwa_review_items','INSERT') THEN RAISE EXCEPTION 'V158: postgres''s table, written by the command login through mw_app_dev'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['mw-credit-app-read-dev@clever-oasis-508610-n7.iam','mw-credit-app-chat-dev@clever-oasis-508610-n7.iam','mw_chat_read_dev','mw_chat_api_dev','mw_reviewer_dml',
    'mw_jobs_owner_dev','mw_ledger_owner_dev','mw_changes_owner_dev','mw_notify_api_dev','mw_notify_dispatch_dev']) r
   WHERE has_any_column_privilege(r,'public.pwa_review_items','SELECT')
    OR EXISTS(SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege(r,'public.pwa_review_items',p))) THEN
  RAISE EXCEPTION 'V158: no migration-owned review item access outside the application role and the notify owner'; END IF;
 IF has_table_privilege('mw_app_dev','public.pwa_review_items','TRUNCATE') THEN RAISE EXCEPTION 'V158: the application role must not truncate the review items'; END IF;
 IF NOT has_table_privilege('mw_notify_owner_dev','public.pwa_review_items','SELECT')
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege('mw_notify_owner_dev','public.pwa_review_items',p)) THEN
  RAISE EXCEPTION 'V158: the notify owner reads the review items and writes nothing'; END IF;
 IF NOT has_column_privilege('mw_notify_owner_dev','public."Partners"','AI Reviewer','SELECT') OR NOT has_column_privilege('mw_notify_owner_dev','public."Partners"','IG Integration Enabled','SELECT')
  OR has_table_privilege('mw_notify_owner_dev','public."Partners"','SELECT') OR has_column_privilege('mw_notify_owner_dev','public."Partners"','Partner Name','SELECT') THEN
  RAISE EXCEPTION 'V158: the notify owner reads the reviewer flags of Partners by column grant only'; END IF;
 IF EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.pwa_review_items'::regclass AND NOT t.tgisinternal) THEN RAISE EXCEPTION 'V158: the review items are not in the change log'; END IF;
END $$;
-- V133 (R118): column-grant parity. A role that reads an interest column column by column also reads its late-charge
-- sibling (V132 added the late columns; a column-level grant does not cover a new column, which broke the DEV jobs owner).
-- Every grantee but the relation owner and superusers, reader IAM logins included.
DO $$
DECLARE missing text;
BEGIN
 SELECT string_agg(format('%s %s.%s',r.rolname,v.r,v.l),', ' ORDER BY r.rolname,v.r,v.l) INTO missing
 FROM (VALUES
  ('public."Charges"','Interest Due','Late Charge Due'),('public."Charges"','Interest Paid','Late Charge Paid'),('public."Charges"','Interest Remaining','Late Charge Remaining'),
  ('public."Payment Allocations"','Allocated Interest','Allocated Late Charge'),('public."Repayments"','Interest Paid','Late Charge Paid'),
  ('public.olap_charges_analytics','Interest Due','Late Charge Due'),('public.olap_charges_analytics','Interest Paid','Late Charge Paid'),('public.olap_charges_analytics','Interest Remaining','Late Charge Remaining'),
  ('public.olap_repayments_analytics','Interest Paid','Late Charge Paid'),('public.oltp_upcoming_charge_events_v1','Interest Remaining','Late Charge Remaining'),
  ('public.reporting_income_statement','Principal Write-offs MTD','Late Charges Received MTD'),('public.reporting_income_monthly','Principal Write-offs','Late Charges Received'),
  ('public.reporting_income_daily','Principal Write-offs','Late Charges Received'),('public.reporting_income_events','Principal Write-offs','Late Charges Received')) v(r,s,l)
 JOIN pg_attribute a ON a.attrelid=v.r::regclass AND a.attname=v.s
 JOIN pg_class c ON c.oid=a.attrelid
 CROSS JOIN LATERAL aclexplode(a.attacl) x
 JOIN pg_roles r ON r.oid=x.grantee
 WHERE x.privilege_type='SELECT' AND x.grantee<>c.relowner AND NOT r.rolsuper
   AND NOT has_column_privilege(r.oid,v.r::regclass,v.l,'SELECT');
 IF missing IS NOT NULL THEN RAISE EXCEPTION 'V133: a role reads an interest column without its late-charge sibling: %',missing; END IF;
 IF NOT has_column_privilege('mw_jobs_owner_dev','public."Repayments"','Late Charge Paid','SELECT') THEN RAISE EXCEPTION 'V133: the jobs owner reads "Repayments"."Late Charge Paid"'; END IF;
END $$;
-- The DEV defect itself: with the reviewed R053 Repayments columns, the jobs owner's sum("Interest Paid"+"Late Charge Paid")
-- reads; without V133's grant this was "permission denied for table Repayments".
SAVEPOINT v133_probe;
GRANT SELECT ("Ref Loans","Ref Charges","Principal Paid","Interest Paid","Payment Date") ON public."Repayments" TO mw_jobs_owner_dev;
SET LOCAL ROLE mw_jobs_owner_dev;
DO $$ BEGIN PERFORM sum("Interest Paid"::numeric+"Late Charge Paid"::numeric) FROM public."Repayments"; END $$;
RESET ROLE;
ROLLBACK TO SAVEPOINT v133_probe;
-- V165 (R216): the refresh's gross interest reads "Repayments"."Row ID" and "Ref Payment" (the write-off predicate's
-- inputs). The jobs owner holds them by column, nothing more on "Repayments" than the reviewed R053 columns, V133 and V165.
DO $$ BEGIN
 IF NOT (has_column_privilege('mw_jobs_owner_dev','public."Repayments"','Row ID','SELECT') AND has_column_privilege('mw_jobs_owner_dev','public."Repayments"','Ref Payment','SELECT'))
  OR has_table_privilege('mw_jobs_owner_dev','public."Repayments"','SELECT') THEN
  RAISE EXCEPTION 'V165: the jobs owner reads "Repayments"."Row ID" and "Ref Payment" by column only'; END IF;
END $$;
-- V170 (R226): the account routines run with the caller's rights, the two "Borrowers" triggers as postgres's definers (V171)
-- (owner postgres, pinned search_path, no PUBLIC execution); the command login reaches the table, the helpers and the observe function through mw_app_dev, the apply only
-- through the canonical gate; the reader, the chat roles, the agent and the closed owners hold nothing.
DO $$ DECLARE fn text; BEGIN
 FOREACH fn IN ARRAY ARRAY['public.pwa_ig_username_v1(text)','public.pwa_ig_accounts_version_v1(text)','public.pwa_ig_renumber_v1(text,text)','public.pwa_ig_remove_v1(text)',
   'public.pwa_ig_observe_v1(jsonb)','public.pwa_apply_ig_account_v1(text)','public.pwa_ig_sync_borrower_v1()','public.pwa_ig_borrower_delete_v1()'] LOOP
  -- The two "Borrowers" triggers are postgres's definers since V171 (every writer of "Borrowers" keeps the mirror); the others run as the caller.
  IF NOT (SELECT prosecdef=(fn IN ('public.pwa_ig_sync_borrower_v1()','public.pwa_ig_borrower_delete_v1()')) AND pg_get_userbyid(proowner)='postgres' AND 'search_path=pg_catalog, public'=ANY(proconfig) FROM pg_proc WHERE oid=fn::regprocedure) THEN
   RAISE EXCEPTION 'V170: % must be postgres''s function with its security mode and pinned search_path',fn; END IF;
  IF has_function_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam',fn,'EXECUTE')<>(fn NOT IN ('public.pwa_apply_ig_account_v1(text)','public.pwa_ig_sync_borrower_v1()','public.pwa_ig_borrower_delete_v1()')) THEN
   RAISE EXCEPTION 'V170: unexpected command login access to %',fn; END IF;
 END LOOP;
 IF (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.borrower_ig_accounts'::regclass)<>'postgres'
  OR NOT has_table_privilege('mw-credit-app-command-dev@clever-oasis-508610-n7.iam','public.borrower_ig_accounts','INSERT')
  OR NOT has_table_privilege('mw_app_dev_journal_owner','public.borrower_ig_accounts','UPDATE') THEN RAISE EXCEPTION 'V170: postgres''s table, written by the command login and the journal owner through mw_app_dev'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['mw-credit-app-read-dev@clever-oasis-508610-n7.iam','mw-credit-app-chat-dev@clever-oasis-508610-n7.iam','mw_chat_read_dev','mw_chat_api_dev','mw_reviewer_dml',
    'mw_jobs_owner_dev','mw_notify_owner_dev','mw_ledger_owner_dev','mw_changes_owner_dev']) r
   WHERE has_function_privilege(r,'public.pwa_ig_observe_v1(jsonb)','EXECUTE') OR has_function_privilege(r,'public.pwa_apply_ig_account_v1(text)','EXECUTE')
    OR has_function_privilege(r,'public.pwa_ig_sync_borrower_v1()','EXECUTE') OR has_function_privilege(r,'public.pwa_ig_borrower_delete_v1()','EXECUTE')
    OR has_any_column_privilege(r,'public.borrower_ig_accounts','SELECT')
    OR EXISTS(SELECT 1 FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege(r,'public.borrower_ig_accounts',p))) THEN
  RAISE EXCEPTION 'V170: no migration-owned Instagram account access outside the application role'; END IF;
 IF has_table_privilege('mw_app_dev','public.borrower_ig_accounts','TRUNCATE') THEN RAISE EXCEPTION 'V170: the application role must not truncate the Instagram accounts'; END IF;
 IF to_regrole('mw_integration_agent') IS NOT NULL AND has_table_privilege('mw_integration_agent','public.borrower_ig_accounts','SELECT') THEN RAISE EXCEPTION 'V170: the agent must not read the Instagram accounts'; END IF;
END $$;
-- The refresh as the jobs owner, with the reviewed R053 dependencies (table SELECT on its other sources, column SELECT on
-- "Repayments", INSERT and UPDATE on the two snapshot tables), over a date with a df10: loss pair: it runs and writes the
-- gross interest; without V165's two columns it is "permission denied for table Repayments".
SAVEPOINT v165_probe;
GRANT SELECT ("Ref Loans","Ref Charges","Principal Paid","Interest Paid","Payment Date") ON public."Repayments" TO mw_jobs_owner_dev;
GRANT SELECT ON public."Borrowers",public."Loans",public."Charges",public."Cash Pool Contributions",public."Partners",public."Business Expenses",
 public."Settlements",public."Cash Ledger",public."Cash Accounts",public.r008_cash_account_cutover,public.olap_repayments_analytics,
 public."Daily Analytics",public."Cash Account Daily Analytics" TO mw_jobs_owner_dev;
GRANT INSERT,UPDATE ON public."Daily Analytics",public."Cash Account Daily Analytics" TO mw_jobs_owner_dev;
SET LOCAL timezone='Asia/Bangkok';
INSERT INTO public."Cash Accounts"("Row ID","Ref Cash Holder","Account Label","Bank Name") VALUES ('AM165-CASH','ch:lisa','Synthetic AM165','Synthetic') ON CONFLICT ("Row ID") DO NOTHING;
INSERT INTO public."Borrowers"("Row ID","Borrower Name") VALUES('AM165-B','Synthetic V165');
INSERT INTO public."Partners"("Row ID","Partner Role") VALUES('AM165-A','A');
INSERT INTO public."Cash Pool Contributions"("Row ID","Ref Partner","Contribution Date","Transaction Type","Amount") VALUES('AM165-FUND','AM165-A',current_date-1,'Contribution',1000::money);
INSERT INTO public."Loans"("Ref Disbursed From Cash Account","Row ID","Ref Borrowers","Loan Date","Principal Amount","Loan Type","Loan Status","Auto Charge Enabled","Current Daily Interest")
 VALUES ('AM165-CASH','AM165-L','AM165-B',current_date-1,40::money,'ดอกเบี้ยรายวัน','ยังไม่ปิดยอด',false,0::money);
UPDATE public."Loans" SET "Auto Charge Enabled"=true WHERE "Row ID"='AM165-L';
UPDATE public."Loans" SET "Defaulted"=true,"Close Date"=current_date,"Closed By"='synthetic@example.invalid' WHERE "Row ID"='AM165-L';
SET CONSTRAINTS ALL IMMEDIATE;
SET LOCAL ROLE mw_jobs_owner_dev;
DO $$ BEGIN
 IF public.refresh_daily_analytics(current_date-1,current_date)<>2 THEN RAISE EXCEPTION 'V165: the jobs owner refresh wrote an unexpected row count'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT "Interest Received"<>(SELECT coalesce(sum("Interest Paid"::numeric+"Late Charge Paid"::numeric) FILTER(WHERE NOT starts_with("Row ID",'df10:')),0)::money
   FROM public."Repayments" WHERE "Payment Date"=current_date) FROM public."Daily Analytics" WHERE "Snapshot Date"=current_date) THEN
  RAISE EXCEPTION 'V165: the jobs owner refresh did not write the gross interest'; END IF;
END $$;
REVOKE SELECT ("Ref Payment") ON public."Repayments" FROM mw_jobs_owner_dev;
SET LOCAL ROLE mw_jobs_owner_dev;
DO $$ BEGIN
 BEGIN PERFORM public.refresh_daily_analytics(current_date-1,current_date);
 EXCEPTION WHEN insufficient_privilege THEN RETURN; END;
 RAISE EXCEPTION 'V165: the refresh must need "Repayments"."Ref Payment" (the probe proves nothing otherwise)';
END $$;
RESET ROLE;
ROLLBACK TO SAVEPOINT v165_probe;
SELECT 'Access matrix regression passed' AS result;
ROLLBACK;
