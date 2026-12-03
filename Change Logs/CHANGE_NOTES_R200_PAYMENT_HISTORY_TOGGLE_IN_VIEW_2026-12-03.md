# Change notes — R200 Payment history toggle kept in view after paging, 3 December 2026

## Purpose
After the owner asked about the payment-history toggle item found during R199 CI (after paging the Collection borrower detail's payment history, the toggle hid under the sticky top bar; it predates R199), the owner said on 3 December 2026: "Fix it and push to prod in R200". That covers DEV, then PROD and the R200 closure.

Team: Archie (not applicable, no design ambiguity), Byte (implementation), Echo and Chase (checking), Forge (DEV then PROD Hosting), Dewey (records).

## Changes
Status: Open; in development.

- `apps/pwa/src/PaymentHistory.tsx`: new `revealBelowTopBar`. After Next or Previous payment history page on the Collection borrower detail, the header row (name, chat, toggle) scrolls into view 8 px below the sticky top bar instead of the panel heading; on the desktop split (1200 px and wider) it comes to the top of the detail panel. The panel heading keeps the focus (PH-UX-09).
- `tests/e2e/payment-history.spec.ts`: a `pagedInView` check after each page change and a 320x568 test; the R199 setup line that placed the toggle below the bar is removed.
- Hosting only: no SQL, image, Terraform or agent change; no API or offline shape change.
- Records (Dewey): [Release tracker](../project/Documents/Release_Tracker.md), [Development changes](../project/Documents/Development_Changes.md), [Solution design](../project/Documents/Solution_Design.md) (the R182 paging sentence).

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint`; `npm run typecheck`; `npm test` | Lint and typecheck pass; `npm test` 1515 pass | Byte's run (base `2076ecb`) |
| Byte | payment-history spec on mobile-chromium, desktop-chromium, mobile-webkit, tablet-webkit-portrait and tablet-webkit-landscape | 25/25 on each; 50/50 with repeat-each 2; the new tests fail on the old code | Byte's run |
| Echo | UX check | Pending | Pending |
| Chase | Verification | Pending | Pending |
| CI | Pull request `Development checks` | Pending | Pending |
| Forge | DEV Hosting deployment and read-only verification | Pending | Pending |
| Forge | PROD Hosting promotion and read-only verification | Pending | Pending |
| Dewey | `npm run check:docs` | Pending (run at the end of the batch) | Pending |

## Not run
Pending. A device check and an authenticated PROD read are not planned.

## Recovery
Git baseline R199 `9a2d2e51` (tag `R199`); revert the R200 commit and redeploy Hosting to the previous version recorded in the Environment inventory. No SQL, image or configuration change.

## Open questions
Owner acceptance of R195 to R200.

## Remaining work
Echo and Chase checks, CI, DEV then PROD deployment, closure.
