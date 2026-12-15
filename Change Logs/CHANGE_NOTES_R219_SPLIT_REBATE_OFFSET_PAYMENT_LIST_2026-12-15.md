# Change notes — split rebate offset amount on loan payment lists, 15 December 2026

## Purpose
A referral rebate offset split across two of the referrer's loans listed its whole amount (100 baht) in each loan's payment list, although each loan received only its share and the interest totals reconcile (seen by Chase in live DEV during the R218 check). This batch shows each loan's own share. Display only.

Authority: owner request of 15 December 2026 (Asia/Bangkok), "Fix split rebate offset amount on payment lists" (owner: "Do this task here"). Production promotion is not yet authorized. Team: Byte (implementation), Dewey (records); Chase has not yet reviewed. Status: in development, baseline `8f0dd46f`; not released.

## Changes
- Root cause: `services/business/loan-related.mjs` (the loan payments query) listed a payment's whole `Amount Received` on every loan its repayments touched.
- Server, `services/business/loan-related.mjs`: a payment that also paid another loan's charges shows this loan's share (principal, interest and late charge) as `amount` and carries the full total as the new `paymentAmount`. A one-loan payment is unchanged (`paymentAmount` null).
- Device, `apps/pwa/src/own-write-apply.ts`: the optimistic insert after an own write splits by allocation the same way.
- Screen, `apps/pwa/src/LoanRelated.tsx`: a secondary line "of ฿100 payment" (Thai "จากยอดรับชำระ ฿100") under a split share.
- Offline dataset, `services/business/offline-dataset-delta.mjs`: shape raised from `business-offline-v20` to `business-offline-v21`, so every installed bundle downloads once more.
- Database: no migration; the stored payment, totals and Cash Ledger are unchanged.
- Coverage: split rebate offsets, Lump Sum, selected charges across loans and pay-forward. Loan close and rollover settlement pay only their target loan. Borrower-level lists keep the full amount, which is correct there.
- Not changed: the rebate expense and the Referrers pages still label an offset with its first loan next to the full amount, a rebate-level figure.
- Tests: `tests/unit/collection-read.test.mjs`, `offline-dataset-delta.test.mjs`, `own-write-apply.test.mjs`, `proposed-account.test.mjs`, `tests/integration/collection-postgres.test.mjs`, `rebate-offset-independent.test.mjs`, `tests/e2e/back-consumers-independent.spec.ts`.
- Records: this note, `project/Documents/Development_Changes.md` and `Release_Tracker.md` (R219 rows), `docs/Development_Read_Service.md` (R219 paragraph) and the Data Dictionary `systems/pwa/human-api.yaml` (`payment_share`), the last two written by Byte. No other current document describes the payment list or dataset v20 as current (the R211 mentions are history).

## Checks
| Command | Result |
| --- | --- |
| lint | Pass, 0 errors, Byte, uncommitted tree on `8f0dd46f` |
| typecheck | Pass, Byte |
| `npm test` | Pass, 1578 pass, 0 fail, 1 skipped, Byte |
| collection-postgres integration | Pass, 30/30, Byte |
| rebate-offset-independent | Pass, 17/17, Byte |
| back-consumers-independent e2e | Pass, 4/4 on desktop-chromium and mobile-webkit, Byte |
| `npm run check:docs` | Pass, 0 failures, 0 warnings, Dewey |
| Chase adversarial review | Pass, no blocking defect: unit 1578 pass; `rebate-offset-independent` 17/17 and `collection-postgres` 30/30 on disposable PostgreSQL 18 at V166; `back-consumers-independent` 106/106 on desktop-chromium and mobile-webkit (Thai row fits at 320 px). Probed: Lump Sum split with a leftover (120 + 160 of 300), single-loan overpayment unchanged, negative and zero shares, null amount or date, paging walk with limit 3 (same order, no gaps or duplicates), v20 bundle walks once. Low, not blocking: a payment targeting loan X with repayments only on loan Y now shows 0 of the total on X (not seen in normal flows; watch in DEV); the optimistic row shows the whole amount until the next read when the other loan's charge is not cached. Not run: `phase6-management-independent` (needs the Phase 5 fixture cluster) |
| PR `Development checks` | Pending |

## Not run
No DEV or PROD check, deployment or read. The wide browser suite is left to the pull request's `Development checks`. Not verified: the corrected list against a real split offset in DEV or PROD.

## Recovery
Revert the R219 code commit. No database change was made. Installed bundles that took shape v21 walk once more after a revert.

## Open questions
None.

## Remaining work
- Chase review; the pull request's `Development checks`.
- DEV then PROD deployment (read, command and chat images and PWA Hosting) once the owner authorizes promotion.
- Owner acceptance of R219.
