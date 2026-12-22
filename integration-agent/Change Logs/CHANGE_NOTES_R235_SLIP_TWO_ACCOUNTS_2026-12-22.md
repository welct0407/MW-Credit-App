# Change notes — R235 from and to accounts on every slip, 22 December 2026

## Purpose
Owner instruction of 22 December 2026: "for every slip, we expect two accounts: from & to. if any reading failed to recognize two accounts and segregate them into from & to, re-process the slip with a higher resolution. only when the 2nd round still missing info, follow your recommendation, ask me (send to review)". It closes the gap recorded in the R234 note: a transfer of ours whose sender number was not read could be booked as a payment. Batch state: source complete, not deployed; the switch is off.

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
No Playwright: no PWA file changes. No live slip has been processed with the switch on.

## Recovery
Nothing is deployed. After activation: set `receipt_two_accounts_enabled` to false (configuration only); payments already posted stay posted. The removed payer line is in the session's private folder and in the row audit.

## Open questions
None.

## Remaining work
- Owner: approval to release to PROD (the agent has no DEV host).
- Then: deploy the package, turn the switch on as a configuration-only change, verify, tag and close.
