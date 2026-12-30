# Change notes — R250 no alerts for chasing, 30 December 2026

## Purpose
On the first full day of group alerts (R249) the owner got 16. Seven of them, within four minutes, only said that the partner was chasing a borrower who had not answered. Owner choice of 30 December 2026: "Stop chase alerts". Batch state: built and tested, not in PROD yet.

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
| `npm run check:docs` | Pass, 0 failures |

## Not run
- The configured model on the eleven chats (`--call` on the VM, about US$0.35): it needs the owner's go-ahead and is the first step of the release.
- The other agent suites and the PostgreSQL suites: CI runs them on the pull request.
- Real chats: the agent stores no chat text, so the seven messages of 30 December cannot be replayed.

## Recovery
`deploy-runtime.py rollback --commit <R250 commit>` returns to the R249 agent; nothing in the data differs.

## Open questions
None.

## Remaining work
- The model test, then the agent deployment, on the owner's release instruction.
