# Change notes — R231 slip-only receiving account, 21 December 2026

## Purpose
Stop the receiving account from prefilling from the borrower's "Preferred receiving cash account", after Puifai2's 800 payment sent to Lisa was recorded under SCB (already corrected by the owner). Owner request of 21 December 2026. Batch state: in development, uncommitted over baseline `66b85ba` (R230).

## Changes
- Receipt-recognition screens (`apps/pwa/src/SelectedCharges.tsx` for Receive payment, `apps/pwa/src/LoanClose.tsx`, `apps/pwa/src/close-recognition.ts`, `apps/pwa/src/live-style.css`): the account and the bank reference start empty and are filled only by a matched slip read. An unmatched, ambiguous, failed or unconfirmed read leaves them empty with a per-field alert note and a "Not read: ..." summary. Attaching or replacing a slip clears both. Review is disabled while a slip is being read. The confirmation notes an account chosen by hand. Receive payment drafts save `accountChosen`; a draft saved before R231 restores with the account blank. Method stays Bank Transfer; the date stays the business date.
- Borrower profile (`apps/pwa/src/BorrowerRecord.tsx`, `apps/pwa/src/OfflineViewedRecord.tsx`): the "Preferred receiving cash account" field is hidden in view, edit and the offline view; an edit resends the stored value. The column `Ref Preferred Receiving Cash Account` is kept, unused. No SQL, no migration.
- `services/payment-command/draft.mjs`: both draft reads stop returning `preferredReceivingAccountId`.
- `services/chat/payment-plan.mjs` and `services/chat/assets/command-catalogue.json`: a payment without `cashAccountId` asks for the account (`MISSING_FIELD:cashAccountId`) instead of falling back to the borrower's; the catalogue marks the preferred-account fields hidden and the account required.
- Review fixes: Chase's adversarial review found no path that sets an account without a matched read or a user choice; defect D1 (Remove Receipt kept a slip-filled account) is fixed on both forms: removal clears what the read filled unless it was hand-picked or typed. Echo's iPhone WebKit pass applied OCR-UX-16..20 (the hand-chosen note sits beside the account row in warning tone; the unread-reference note is neutral, not invalid; the summary says "Account chosen by hand" in neutral tone after a pick; the Loan Close placeholder is "Select account"; the Thai account note uses each screen's label); OCR-UX-21 needed no change.
- Tests (Byte): `tests/unit/chat-payment-plan.test.mjs`, `chat-proposals.test.mjs`, `close-recognition.test.mjs`, `collection-receiving-display.test.mjs`, `offline-dataset-delta.test.mjs`, `receipt-recognition-timing.test.mjs`; `tests/e2e/unified-receiving-independent.spec.ts`, `receipt-recognition-independent.spec.ts`, `payment-command.spec.ts`, `phase5-borrower-independent.spec.ts`, `back-consumers-independent.spec.ts`.
- Records: `project/Documents/Solution_Design.md` (receipt recognition paragraph), `project/Documents/Development_Changes.md` and `project/Documents/Release_Tracker.md` (R231 rows).
- Known leftover, not changed: the SQL function `public.receiving_cash_account` (V23) reads the column but nothing calls it.

## Checks
| Command | Result |
| --- | --- |
| Biome lint (Byte, final uncommitted tree over `66b85ba`) | Same findings as the baseline |
| Typecheck (Byte, same tree) | Exit 0 |
| Node unit tests (Byte, same tree) | 1709 pass |
| Chromium Playwright: unified-receiving and receipt-recognition (Byte, same tree) | 31 pass |
| Chromium Playwright: back-consumers R231 cases (Byte, same tree) | 3 pass |
| mobile-webkit (iPhone) unified-receiving and receipt-recognition (Byte, same tree) | 31 pass (30 pass before the D1 and OCR-UX-16..20 fixes) |
| Chromium Playwright: payment-command and phase5-borrower (Byte, earlier round, files unchanged since) | 48 pass, 1 iPad-only skip |
| Chase adversarial review | No unmatched-read path sets an account; D1 found and fixed |
| PR #489 `Development checks` [run 50770676366](https://github.com/welct0407/MW-Credit-App/actions/runs/50770676366) on `2b581a0` | Every job green except `back-consumers-independent.spec.ts:244` (offline receiver) on e2e shard 1 and iPhone WebKit w3: it picked the account before attaching the slip, which R231 now clears. Fixed by picking the account after attaching (back-consumers full file 55 pass locally on desktop-chromium and mobile-webkit). The list-return R225 B9 cash-holder test was flaky (passed on retry, unrelated). |
| `Development checks` re-run on the fix commit | Pending |
| `npm run check:docs` (Dewey) | Pass; the one warning is an older note, not R231 |

## Not run
PostgreSQL integration and the iPad projects (left to the pull request's `Development checks`). Wide local browser suites (the pull request's `Development checks` run is the broad run). No DEV or PROD action, deployment or live data write.

## Recovery
Git baseline `66b85ba` (R230); revert the R231 commit. No schema, data or configuration changed, so nothing else needs restoring.

## Open questions
- Stored preferred receiving accounts stay as they are. Nulling them is a live data write that needs owner authority; decide whether it is wanted.

## Remaining work
Commit, push and the pull request's `Development checks`; owner decision on promotion and on the stored values.
