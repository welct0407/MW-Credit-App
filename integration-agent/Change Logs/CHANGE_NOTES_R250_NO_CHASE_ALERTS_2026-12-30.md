# Change notes — R250 no alerts for chasing, 30 December 2026

## Purpose
On the first full day of group alerts (R249) the owner got 16. Seven of them, within four minutes, only said that the partner was chasing a borrower who had not answered. Owner choice of 30 December 2026: "Stop chase alerts". Batch state: Released to PROD on 30 December 2026 (PR #535, tag `R250`).

## Changes
- `group_alerts.py`, the alert rules for Claude: the partner or a referrer chasing a borrower who has not answered is no reason for an alert. That covers a bare ping, "where is the payment", "answer me", and "pay" or "clear the balance", also today or by a time, also repeated or firmer. Still an alert: the borrower's answer (with what they were asked for), a threat, terms that differ from paying what is due, and a question or request to MW Credit.
- The category `chase` is no longer offered to Claude. Agent V18 still allows it, so older rows stay valid and still go to Claude as earlier alerts. No migration.
- Wording: a borrower's แฟน may be called boyfriend or girlfriend too (R249's open flaw).
- `scripts/try-group-alerts.py`: eleven invented chats instead of six. New: a bare ping, a demand, a firmer demand, the answer to a demand, a question to us. The chase must now stay silent.
- Tests in `test_group_alerts.py`; the rules in `docs/CONVERSATION_POLL.md`.

No setting, table, service, unit, catalogue revision, Muse, app or Grafana change. The app's group summary still shows that the partner is waiting for an answer.

## Checks
| Command | Result |
| --- | --- |
| `python -m unittest tests.test_group_alerts tests.test_group_chat_summary tests.test_conversation_poll` | OK, 252 tests |
| `ruff check --no-cache integration-agent` | Pass |
| Wording: a separate Claude agent answered the real requests of the eleven chats, formatted by the real code | 11 of 11 as intended: 6 alerts, 5 silent. It saw all chats in one file with their labels, so this is weaker than separate calls. The definition of a threat and the แฟน wording were made clearer after it |
| Wording with the configured PROD model and effort, on the VM from a temporary folder, eleven invented chats, no live state, before the merge | 11 of 11 as expected: 6 alerts, 5 silent; 52,721 input and 5,128 output tokens (about US$0.31) |
| PR #535: Agent tests 52732228393 and `Development checks` 52732228365 | Pass; no app stage needed |
| `npm run check:docs` | Pass, 0 failures |

## Not run
- Real chats: the agent stores no chat text, so the seven messages of 30 December cannot be replayed.

## Recovery
`deploy-runtime.py rollback --commit 691a1ddd4cda1d00311ef21c5eb4323645050f0a` returns to the R249 agent; nothing in the data differs.

## Open questions
None.

## Remaining work
- Watch the next days: a chase alert that still comes, or an answer, threat or question that is missed.
- Owner acceptance.

## PROD promotion record (main session, 30 December 2026 UTC)
Owner instruction: "Release R250 to PROD", including the wording test. Integration agent only: no SQL, service, Hosting, Grafana, setting, financial write, forced notification or job run.
- Freeze: `main` `691a1ddd4cda1d00311ef21c5eb4323645050f0a` (PR #535, tested head `792966b5`, identical tree); baseline R249 `4482c4ed`.
- Dry run on `vm-mw-credit-agent`: only `group_alerts.py` differs; agent schema V18 applied, no drift; no unit change.
- Agent: freeze 10:39:35Z, install 10:39:36Z, activate 10:39:41Z to 10:39:45Z (workers paused about 10 s).
- Verification at 10:39:55Z: `/ready` and `/healthz` R250; only `code_release` and `code_version` changed in the configuration; catalogue equal; ten timers and paths active; no failed unit or warning; the installed file equals the released one; the first poll and summary runs finished without errors.
- Not verified yet: a real chase after the deployment. The agent stores no chat text, so the seven messages of 30 December cannot be replayed.
- Evidence (private): `promotion-packages/r250p/` in the operator bucket; receipt `promotion-receipts/R250-prod-receipt.json`.

## Tag record
Tag `R250` on `691a1ddd4cda1d00311ef21c5eb4323645050f0a`, created by the Release tag workflow ([run 52732905337](https://github.com/welct0407/MW-Credit-App/actions/runs/52732905337)).

## Closure records
R250 Released, R251 Open, next unused R252. Component versions rendered from the tag. Deleted, outside the retention window, with links repointed to `691a1ddd`: `Change Logs/CHANGE_NOTES_R247_MUSE_SENDS_SPLIT_2026-12-25.md`.
