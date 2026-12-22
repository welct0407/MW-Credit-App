# Change notes — R235 from and to accounts on every slip, 22 December 2026

## Purpose
Owner instruction of 22 December 2026: "for every slip, we expect two accounts: from & to. if any reading failed to recognize two accounts and segregate them into from & to, re-process the slip with a higher resolution. only when the 2nd round still missing info, follow your recommendation, ask me (send to review)". It closes the gap recorded in the R234 note: a transfer of ours whose sender number was not read could be booked as a payment. Batch state: Released to PROD on 22 December 2026 (PR #498, merged as `d6c236fb`), under the owner's "Release R235 to PROD"; the switch is on.

## Changes
- `receipt_image.py`, `receipt_provider_claude.py`, `receipt_provider_gemini.py`: with `receipt_two_accounts_enabled` the receipt cycle also reads `from_account` and `to_account`. The PWA recognizer keeps its prompt, schema and result keys. The second reading enlarges a small picture (up to 2400 pixels, at most three times): most slips are about 1400 pixels tall, so the first reading already had every pixel.
- `receipt_rules.py`, `receipt_run.py`: a missing side, the same number on both sides, or a sender number that fits an account of ours without the certain holder name causes one second reading. It is used only for the same date, amount and reference and when it contradicts no side already read. A doubt that is left goes to the Reviewer. Only the to account can be the receiving account. The payer-name second reading (R234) uses the same reading, so a slip is read twice at most; a second reading the provider could not give is tried again with the job's retries.
- `receipt_reconsider.py`: a slip an operator reads afresh may get a second reading again.
- `receipt_hold.py`, `hold_reply.py`: the holds `ACCOUNTS_UNREADABLE` and `OWN_ACCOUNT_SENDER`, in English and Thai; naming the borrower confirms the payment (R179).
- `receipt_identity.py`, `config.py`, `config.example.json`, `cli.py`: the kept reading (`accounts_read`), the switch (default off; needs the Claude provider and `receipt_outgoing_ignore_enabled`) and its `check` line. No migration, catalogue revision or PWA change.
- PROD data, separate owner approval ("3. OK"): one payer line removed from `"Communication Name"` of one borrower at 15:00:15Z (the name belongs to the borrower they pay for); exact before-value guard, one row changed, triggers on.
- Tests: `tests/test_receipt_two_accounts.py` (new).
- Documents: Receipts, Partner review, Operations, agent README, Development changes, Release tracker.

## Checks
| Command | Result |
| --- | --- |
| All 73 agent test modules (`python -m unittest`, in parallel) | Pass: 1,435 tests, 85 skipped (they need PostgreSQL and run in CI) |
| 152 archived PROD slips, one or two per payer and account since October, read with the new fields (read only, in memory) | 152 of 152 show both accounts, each usable |
| The new code on 24 archived PROD slips on the agent host (read only, in memory) | 24 settled in one reading; our own transfer recognised |
| 16 of those slips reduced to about 150 by 200 pixels | 13 settled in one reading; 3 read again: the enlarged picture showed both accounts, the other facts differed, so all 3 go to the Reviewer |
| Independent check by Chase (about 360 malformed readings, restarts, retries, switch off, web reader contract) | Pass after two fixes: a slip that first showed a borrower's name is never ignored on the second reading alone; an outage no longer uses up the second reading |

## Not run
No Playwright: no PWA file changes. No live slip had arrived when PROD was checked after activation; the installed package was run on six archived slips instead (record below).

## Recovery
`config-only-change.py restore --tag r235-accounts` turns the switch off; `deploy-runtime.py rollback --commit d6c236fba4e59fffd23ac0fa4a59e36b06ba2701` returns the package to R234. Payments already posted stay posted. The removed payer line is in the session's private folder and in the row audit.

## Open questions
None.

## Remaining work
- Observe the first live slip read with both accounts; owner acceptance of R235.

## PROD promotion record (main session, 22 December 2026 UTC)
Integration agent only (code and one configuration key). Schema V173, read, command, chat, notify, jobs and PWA Hosting unchanged; no DEV step (DEV has no agent).
- Freeze: `main` `d6c236fba4e59fffd23ac0fa4a59e36b06ba2701` (PR #498, tested head `2319a272`); baseline R234 `2add2949`.
- CI evidence on `2319a272`: `Development checks result`, agent `test` and `lab` success; lint, check, e2e and terraform skipped (not affected).
- Agent on `vm-mw-credit-agent`: R234 `2add2949` to R235 `d6c236fb`; catalogue revision 51 and agent schema V16 unchanged; no unit changed. Freeze 15:22:54Z (rollback runtime `runtime-20261222T152255351426Z`), install 15:23:00Z, activate 15:23:26Z to 15:23:38Z.
- Configuration: `config-only-change.py apply --tag r235-accounts`, 15:23:48Z to 15:25:01Z; only `receipt_two_accounts_enabled` differs; `check` true, receiver, recognizer and chat relay R235.
- Verification: the installed package and live configuration read six archived slips (read only): three incoming payments with the right receiving account, three transfers of ours recognised as ours. `mw-resource-health` 15:25:38Z all healthy; conversation-poll, audit-relay, group-chat-summary and email-retry heartbeats COMPLETED on `d6c236f`; no application error in the host log.
- R234 on live slips: the first two real slips under the people rules (14:30Z and 14:35Z) were posted automatically to the right borrowers.
- No forced notification, mail or DM.

## Tag record
Tag `R235` on `d6c236fba4e59fffd23ac0fa4a59e36b06ba2701`, created by the Release tag workflow ([run 51095419319](https://github.com/welct0407/MW-Credit-App/actions/runs/51095419319)).

## Closure records
R235 Released, R236 Open, next unused R237. Deleted under the retention rule: `Change Logs/CHANGE_NOTES_R232_LOGO_AND_THEME_BANNER_2026-12-21.md` (links now point to commit `d6c236fb`). Component versions rendered from the tag.
