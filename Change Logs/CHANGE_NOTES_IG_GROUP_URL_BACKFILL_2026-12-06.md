# Change notes — IG Group URL backfill for six borrowers, 6 December 2026

## Purpose
Owner instruction (6 December 2026, Asia/Bangkok): "I want to update the borrowers master for those borrowers who has ig invite link without IG Group URL, to fill it the IG Group URL. Try to find a way to get the URL and update the borrowers master table". For the two ambiguous borrowers the owner chose "Active group (Recommended)". This is a PROD data correction outside any release; no tracker change.

## Changes
- Data only: `"Borrowers"."IG Group URL"` set on six PROD rows (Donut2, Tang, Baifern, Oey, Orgrand, Bell2) that had an invite link and no URL. No schema change, no code change, no other column. Details in the data correction record below.
- Method to find the URLs (read-only, run by the orchestrator on vm-mw-credit-agent as `mwagent` through the agent's own read-only connections; no audit side effect, no Instagram call, no browser): `runtime.group_chat_summary_state` (agent V12 and V13) holds each eligible group's Graph API `conversation_id` and `member_borrower_ids`. The `conversation_id` is base64 with Meta's Z-escaping (`ZA` to `Z`, `ZB` to `+`, `ZC` to `/`, `ZD` to `=`) of `ig_dm:<39-digit legacy thread id>` (starting `340282366841710301`). The id in the owner's `https://www.instagram.com/direct/t/<id>/` URLs equals the legacy thread id modulo 2^64 (15 to 17 digits). This was verified on 20 of 20 of the owner's hand-entered URLs (the identity and other transforms matched 0 of 20).
- Scope found: 56 borrowers with groups in the agent state, 42 groups, 20 with a URL and 26 with an invite link; six had an invite link and no URL.
- Certainty: Donut2, Tang, Baifern and Oey are in exactly one group each, and the URL is used by no other borrower (certain). Orgrand and Bell2 are in two groups each (one silent since 13 November 2026, one active on 3 December 2026; Orgrand's active group also holds their referrer Ying). The owner chose the active group. This is most likely right but not proven, because an invite link cannot be mapped to a thread id.
- Reuse and limit: only groups that have had a substantive text since R146 are in the agent state. The same read can fill future rows; the scripts are kept privately, not in Git. No Row IDs or URLs are recorded here.
- Records: the "PROD data (IG Group URL backfill)" row of the [environment inventory](../project/Documents/Environment_Inventory.md).

## Checks
| Command | Result |
| --- | --- |
| Transform check against the owner's entered URLs (orchestrator, read-only) | 20 of 20 match; identity and other transforms 0 of 20 |
| Forge's guarded update and read-back | See the data correction record below: dry run 6, updated 6, invite links and all other columns unchanged |
| `npm run check:docs` (Dewey) | 0 failures, 0 warnings |

## Not run
- No Instagram call or browser check that the six URLs open the intended groups.
- The Orgrand and Bell2 groups were not proven against the invite links.
- The PWA was not opened on a device to see the new URLs.

## Recovery
Private `promotion-packages/ig-group-url-backfill-20261206/undo.sql` (with `undo.csv`; local `/root/.mw-private/MW-Credit-App/…` and the private bucket) sets the six rows back to NULL in one transaction as `postgres`, only where the backfilled URL is still present, expecting exactly 6. A restore from the backup below is the fallback.

## Open questions
- None. If a chosen group for Orgrand or Bell2 is wrong, the owner edits the URL in the PWA.

## Remaining work
none

## Data correction record (Forge, 6 December 2026 UTC)
Owner instruction (6 December 2026): fill "IG Group URL" for borrowers with an invite link and no URL. The owner chose "Active group" for Orgrand and Bell2: each was in two groups, and the one active on 3 December was used. That choice is most likely, not proven, because an invite link cannot be mapped to a thread id. Target `loan_manager_prod` on `mw-credit-pg-20261017` (schema 164). Only "IG Group URL" changed; no notification, job, payment or Instagram send.

| Step | Result |
| --- | --- |
| Backup | `prod-promotion-90cb441113fa463ea59341d325f4ee65` at V164 (08:45:38Z to 08:48:19Z, dump `53fa842a…9b8e`, 45 tables, test restore and fingerprints passed; its approval reference says 4 rows because it was taken before the scope grew to 6) |
| List | 6 ids: URL empty, invite link set, CHECK satisfied, each URL used by no other borrower |
| Statement | sha256 `294a567a…9866` (full `294a567ae5abefd804cc652232aa8d48101bb0dca737f8d39fb5901643909866`), as `postgres`, direct guarded UPDATE (R205 method; the borrower command path needs the owner's sign-in), one transaction: dry run 6 (rolled back), then 08:48:46Z to 08:48:50Z listed 6, updated 6, committed |
| Checks | 6 URLs set, invite links unchanged, all other columns unchanged, 6 borrower versions changed (a client editing one of these with an older version gets one conflict and re-reads), 6 Borrowers rows in `pwa_row_changes` (PWA picks it up on next sync), notification events unchanged at 957, 0 candidates left |

Undo: private `promotion-packages/ig-group-url-backfill-20261206/undo.sql` (with `undo.csv`; local `/root/.mw-private/MW-Credit-App/…` and the private bucket) sets the 6 rows back to NULL in one transaction as `postgres`, only where the backfilled URL is still present, expecting exactly 6.
