# Change notes — chat relay contract test races, 4 December 2026

## Purpose
`tests/test_chat_relay.py` (`ContractTests`) failed at random: it failed the Agent tests job on PR #429 (R205) and passed on re-run. Two timing races in the tests, not in the relay; owner instruction of 4 December 2026: "Go ahead and fix it". Test-only; no runtime, catalogue or deployment change.

## Changes
- **Audit read too early.** The relay answers first and audits and reports afterwards on its handler thread, so a test reading `self.audits` right after the answer could see no row (`IndexError`) or the previous request's row (for example `'RELAY_SCOPE_DENIED' != 'UPSTREAM_529'`). The test server now wraps the handler's `report` (its last step, after the audit) with a counter, and `post()` waits, at most 10 s, until the relay has reported the request before returning.
- **Broken pipe on the size limit.** The relay rejects a body over `MAX_BYTES` from its `Content-Length` header with 413 and closes without reading the body; sending a real oversized body raced that close (`BrokenPipeError` before the answer was read). The test now sends the request line and headers with `Content-Length: MAX_BYTES + 1` and reads the answer, and also asserts the reason `too_large`.
- No assertion removed or loosened.

## Checks
| Command | Result |
| --- | --- |
| `PYTHONPATH=src:tests python3 -m unittest test_chat_relay`, 8 copies at once, 5 rounds, before the change | 9 failed of 40 (audit races in `test_upstream_status_mapping` and `test_upstream_401_reexchanges_once_then_fails`) |
| The same, 8 rounds, after the change | 0 failed of 64 |
| Size test with the relay's limit temporarily doubled (source restored afterwards) | Fails (time-out waiting for the answer), so the test still catches a lost limit |
| `ruff check --no-cache tests/test_chat_relay.py` | All checks passed |

## Not run
The broken-pipe case did not occur locally before the change (seen once in CI on PR #429); the new size test no longer sends a body, so it cannot occur.

## Recovery
Revert this commit; tests only.

## Open questions
With a real oversized body, a client can see the connection reset instead of the 413 answer, because the relay closes with unread data. The only caller (the chat service) sends far less than 1 MB, so this is not changed here.

## Remaining work
None.
