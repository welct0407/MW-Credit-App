# Change notes — R199 Collection outstanding principal and recent-payment lights, 3 December 2026

## Purpose
The owner asked on 3 December 2026: "In the collection page, I want to add more info: 1. Add one more number after the existing 3: outstanding principal. Make the 4 numbers aligned nicely 2. Below the 4 numbers, add recent payment payment status (traffic light), same logic and style like the one in Metabase dashboard borrower details page, add date below the lights. Add the same traffic like in borrower detail page. Ask echo to make it look nicely in UI UX. PUSH TO DEV to let me verify the look". DEV only; no PROD authority is given or implied.

Team: Archie (design), Byte (implementation), Chase (verification), Echo (UI/UX spec and local visual check), Forge (DEV deploy, after the pull request's CI), Dewey (records).

## Changes
Status: Open, in development; DEV review by the owner pending.

- Read service (`services/business/payment-lights.mjs` new, `borrowers.mjs`): `GET /api/borrower-records/:id` gains `details.paymentLights` = `[{date, status}]`, `status` one of `overdue`, `late`, `on_time`, oldest to newest, at most 7. Rule is Metabase question 369 on `public.reporting_charge_payment_health_v1`: the latest 7 distinct `history_eligible` due dates; a date is red (`overdue`) if any charge due that date is overdue, else orange (`late`) if any was paid late, else green (`on_time`). The key is omitted when the reader cannot SELECT the view (no new grant, no fallback query).
- Offline (`offline-dataset-chunks.mjs`, `offline-dataset-delta.mjs`, `payment-lights.mjs`): the records walk and the targeted delta read the lights in one batched query per page; `OFFLINE_DATASET_SHAPE` moves from `business-offline-v15` to `business-offline-v16`, so every installed bundle walks the records once after deployment.
- PWA (`apps/pwa/src/PaymentLights.tsx`, `payment-lights.ts` new; `CollectionRecords.tsx`, `BorrowerRecord.tsx`, `live-style.css`): the Collection detail shows four numbers (Amount due, Collected today, Remaining to collect, Outstanding principal / เงินต้นคงเหลือ), 2×2 at 600 px and below and four across from 601 px, then a "Recent payments / การชำระล่าสุด" lights row with the date under each light and a legend. The Borrower page shows the same lights row at the top of its summary. Echo UX codes: COL-NUM-1..5, LT-1..9, COL-LT-1, BOR-LT-1..2.
- Tests (Byte): `tests/unit/payment-lights.test.mjs`, `tests/unit/collection-read.test.mjs`, `tests/unit/offline-dataset-delta.test.mjs`, `tests/integration/payment-lights-lab.test.mjs`, `tests/e2e/collection-read.spec.ts`.
- Design (Archie): no SQL migration, table, column or grant; the view and the reader's SELECT on it already exist.
- Records (Dewey): [Read service](../docs/Development_Read_Service.md), the PWA [human API dictionary](../project/Documents/Data%20Dictionary/systems/pwa/human-api.yaml), [Release tracker](../project/Documents/Release_Tracker.md), [Development changes](../project/Documents/Development_Changes.md).

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | Unit, integration lab and e2e files above; `npm run lint`; `npm run typecheck`; `npm test` | Pending (Byte to report) | Pending |
| Chase | Verification report (rule parity with question 369, omission without SELECT, offline walk and delta, responsive layout) | Pending | Pending |
| Echo | Spec and local visual check (COL-NUM, LT, COL-LT, BOR-LT) | Pending | Pending |
| CI | Pull request `Development checks` | Pending | Pending |
| Forge | DEV deployment and read-only verification | Pending (after the pull request's CI) | Pending |
| Dewey | `npm run check:docs` | Pending (run at the end of the batch) | Pending |

## Not run
Pending. PROD is not authorized and nothing is run there.

## Recovery
Revert the R199 commits (baseline R198, tag `R198`). No migration or grant was added, so no database step; an older offline bundle simply walks the records again.

## Open questions
- Owner verification of the look in DEV, then whether to promote.

## Remaining work
Chase, Echo, CI and DEV deployment evidence; DEV review by the owner.
