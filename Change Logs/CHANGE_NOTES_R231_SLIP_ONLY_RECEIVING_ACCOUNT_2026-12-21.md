# Change notes — R231 slip-only receiving account, 21 December 2026

## Purpose
Stop the receiving account from prefilling from the borrower's "Preferred receiving cash account", after Puifai2's 800 payment sent to Lisa was recorded under SCB (already corrected by the owner). Owner request of 21 December 2026. Batch state: Released to DEV and PROD on 21 December 2026 (owner: "Push all the way to prod"); package `e470362b` (PR #489), baseline R230 `66b85ba`.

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
| PR #489 `Development checks` [run 50773136456](https://github.com/welct0407/MW-Credit-App/actions/runs/50773136456) on `60809e69` (the fix commit) | Every job green, iPhone and iPad WebKit included |
| `npm run check:docs` (Dewey) | Pass; the one warning is an older note, not R231 |

## Not run
PostgreSQL integration and the iPad projects (left to the pull request's `Development checks`). Wide local browser suites (the pull request's `Development checks` run is the broad run). No DEV or PROD action, deployment or live data write.

## Recovery
Git baseline `66b85ba` (R230); revert the R231 commit. The promotion record lists the rollback tfvars and Hosting versions. No schema, data or configuration changed, so nothing else needs restoring.

## Open questions
- Stored preferred receiving accounts stay as they are. Nulling them is a live data write that needs owner authority; decide whether it is wanted.

## Remaining work
Owner acceptance of R231 on a device; owner decision on the stored values.

## PROD promotion record (Forge, 21 December 2026 UTC)
Owner authority: "Push all the way to prod" (Will, 21 December 2026, Asia/Bangkok; relayed by the orchestrator), DEV first, then PROD. No SQL, backup, migration, notify, jobs, agent or Terraform source change; no payment, forced notification, job run or authenticated PROD write. Pins live in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Freeze: `main` `e470362bef92cb9d5bc687f1f812bf7dc2e5b81f` (PR #489, head `60809e69`); baseline R230 `260ad3da` (runner-derived highest tag); schema 172 unchanged (read-only Flyway verify on `loan_manager_prod` 10:44:03Z: version 172, validation successful, nothing pending).
- Changed components (`component-versions derive`, the runner's role rule): PWA, read, command and chat (`services/payment-command/draft.mjs` reaches read and command; `services/chat/*` reaches chat). Notify and jobs stay on R228.
- CI evidence: Development checks run 50773136456 on `60809e69` (every job green, iPhone and iPad WebKit included); terraform by evidence artifact from run 50714877222; Database migrations run 50770650028 on `2b581a0c` (guards input-equivalent, rebuilds by evidence artifact). The runner's CI gate passed with the new iPhone job names present (closes the R230 open item).
- DEV: Cloud Build `f9d2cf68` (`_MW_RELEASE=R231`), image `1baf61f1…`; Terraform 0/3/0 image only, applied 10:40:22Z to 10:40:57Z (read `00134-8gc`, command `00152-5dc`, chat `00103-5xr`; notify and jobs unchanged); Hosting `8d8475a8c3029a99` (release `1797849716488000`, build-version R231, eight settings equal to the live bundle, env file shredded).
- PROD services: Cloud Build `b2ceed18`, image `api@sha256:13b03efefb7c514c05bf6d38acab6c147e0a6e802b5a1ac210092cbeee666a18`; saved plan 0/3/0 (`read.image`, `command.image`, `chat.image`, sha256 `8d3ab62a…`) applied 10:45:46Z to 10:46:21Z; revisions read `00101-pp2`, command `00107-jth`, chat `00085-zkf`; notify `00037-j6j` and jobs `00037-v2l` unchanged. Re-plans in DEV and PROD clean.
- Hosting PROD (generic-v1, runtime-workers-frontend): `89d4e65dd055b420` to `4908a71871cda4e2` (release `1797850053680000`; public version `ba937a9364f5047e394e2712`; 19 files; package sha256 `0d71e0e8…`), 10:47Z.
- Rollback: `production.activation.before-r231.tfvars` (read, command and chat `3d3b2a7d…`, revisions `00100-tvc`, `00106-6w4`, `00084-fwv`) with a 0/3/0 plan, and Hosting `89d4e65dd055b420` (release `1797817648678000`); DEV `dev.activation.before-r231.tfvars` and Hosting `448506843d19cf59`. No data to restore.
- Verification (read-only, DEV and PROD): `/health` R231 `e470362b` on read, command and chat; 401 without a token; build-version R231 on the three origins of each environment and `sw.js` no-store; cpu-throttling true on PROD command and chat; no ERROR log on the ten services since 10:39Z; PROD notify dispatch kept returning 200 each minute. Drift: DEV matches R231; PROD shows only the four R231 components until the tag exists.
- Not verified: a signed-in check of the slip-only account on a device (DEV or PROD).
- Evidence (private, by path only): `gs://mw-credit-operator-private-737787224638/promotion-packages/r231p/`; receipt `promotion-receipts/R231-prod-receipt.json`.

## Tag record (Dewey, 21 December 2026)
Tag `R231` (annotated, object `fd7f3634c1e1c0a65041ee26125afab53a11aec4`) on `e470362bef92cb9d5bc687f1f812bf7dc2e5b81f`, created by the Release tag workflow [run 50784170023](https://github.com/welct0407/MW-Credit-App/actions/runs/50784170023); GitHub Release published.

## Closure records (Dewey)
- Component versions (`derive --release R231`): changed PWA frontend, API read, API command and chat; unchanged notify and jobs (R228), schema V172 (R228) and integration agent (R227). `render --write` ok.
- Release tracker: R231 Released, R232 Open with no items, next unused R233. Environment inventory: pins by Forge, component versions block re-rendered.
- Prune (21 December 2026): deleted the four R228 change notes (`CHANGE_NOTES_R228_B1_CLOSED_APP_BADGE_2026-12-20.md`, `CHANGE_NOTES_R228_B2_INSTANT_DUES_BAR_2026-12-20.md`, `CHANGE_NOTES_R228_B3_SIDEBAR_ORDER_2026-12-20.md` and `CHANGE_NOTES_R228_B4_DRAFT_CANCEL_2026-12-20.md`); R228 fell out of the three most recent Released releases R231, R230 and R229. Their links point to commit `e470362b`.
