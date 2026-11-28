# Change notes — R190 Long overdue by charge age and late-days tile wording, 28 November 2026

## Purpose
Owner report of 28 November 2026 with a Collection board screenshot: why one borrower with a new loan paid every 7 days was categorized Long overdue, and a proposed solution; then "Shall we standardize wording into something like 'overdue xx day late'?"; then "Go ahead and push to prod" (DEV first, then PROD). Status: Open; [PENDING Forge: promotion state].

Finding (PROD, read-only through the Metabase reader): the borrower's last cash payment was 16 November on a loan closed that day; a new loan of 20 November is charged every 7 days ("Interest Payment Interval" 7); its day-one charge was netted off at disbursement, which R137 does not count as a payment; the first weekly charge of 27 November was unpaid, so on 28 November the charge was 1 day late and the borrower was 12 days from the last payment, which R137 (8 or more days) classes as Long overdue. The 8-day limit assumes a daily payment: a 7-day loan turns Long overdue on its first late day, 3-day and 5-day loans get a shortened Overdue stage, and the never-paid branch has the same flaw. Open auto-charge loans in PROD on 28 November by interval: 1 day 35, 3 days 4, 5 days 2, 7 days 2.

Production instruction: "Go ahead and push to prod" covers the pull request and its merge, the DEV deploy and then PROD promotion, the tag and the closure pull request ([Release workflow](../project/Documents/Rules/Release_Workflow.md#promotion)). It does not cover financial writes, forced notifications or unrelated changes. Components at promotion: SQL V156 (view only), the read and command images (the generic roles decide chat, notify and jobs) and Hosting; no Metabase write, no infrastructure change.

Team: Archie (design), Byte (implementation), Echo (UX review), Chase (review and tests), Dewey (records), Forge (deployment).

## Changes
Baseline `main` `2509b46` (R189 closed). Scope:
- Rule (Archie): Long overdue is the oldest unpaid past-due charge at least 7 days past its date AND 8 or more days since the last cash payment (never paid: since the first charge); the rest of R137 is unchanged. `LONG_OVERDUE_CHARGE_DAYS = 7` in `services/api/collection-read-contract.mjs`.
- SQL: `database/migrations/V156__long_overdue_charge_seven_days_late.sql`, view only, one counted replacement of `collection_long_overdue` in `olap_borrowers_analytics` by the V140 method; no table or column. Test: `scripts/database/Test-LongOverdue.sql` (Chase).
- API: `sinceLastPaymentDays` and `neverPaid` on every Overdue and Long overdue row with a count of 0 or more (Overdue was 0 to 7 only), null otherwise. The Overdue group is ordered by days since the last payment without the R183 cap, rows without a count take the sentinel 2147483647 and come last. Board cursor version 7: a version 6 cursor is refused and the offline walk restarts. Offline dataset shape unchanged.
- PWA tile wording (Echo, COL-LATE-01 to 07): every Overdue and Long overdue tile reads `<status> · N days late · <last payment>`, parts joined with " · ", N the days since the oldest unpaid charge fell due (`overdueDays`). English: Overdue / Long overdue, "1 day late" / "N days late", "paid today", "paid yesterday", "paid N days ago", "never paid". Thai: เกินกำหนด / เกินกำหนดนาน, ช้า N วัน, ชำระล่าสุดวันนี้, ชำระล่าสุดเมื่อวาน, ชำระล่าสุด N วันก่อน, ยังไม่เคยชำระ.
  - COL-LATE-02: Long overdue rows use the short form "paid Nd ago" (ชำระ N วันก่อน), Overdue rows the full form, fixed by status, not width (WebKit, iPhone 17 Pro Max profile, 440 px, 290 px available: the full Long overdue form 309 px wraps, the short form 283 px fits). Accepted limit: three digits on both counts (294 px) may wrap.
  - COL-LATE-03: each part is a `collection-tile-status-part` span with `white-space:nowrap`; on phones of 390 px and narrower the line wraps only at the separators.
  - A row without a usable payment count shows `<status> · N days late`; a row without `overdueDays` leaves out the late part.
  - COL-LATE-04: the R182 e2e expectations change with the strings. COL-LATE-05 and 06: the borrower detail header (name only) is not affected; search results and offline viewed records use the same tile; the dashboard shows no per-borrower line.
  - COL-LATE-07 (known limitation, not done): the sample-data preview app in `apps/pwa/src/main.tsx` translates Overdue as "เลยกำหนด" while the live app uses "เกินกำหนด".
- Known consequences the owner was told: a borrower whose payment covered days ahead stays Overdue until a charge is 7 days late; the groups stay ordered by days since the last payment while the tile leads with days late.
- Records (Dewey): [Solution design](../project/Documents/Solution_Design.md) R190 clause and pointers in the R102, R182 and R183 clauses; [Database README](../database/README.md) V156 entry; [Read service](../docs/Development_Read_Service.md) ordering sentence and R190 clause; [Development changes](../project/Documents/Development_Changes.md) R190 row; the data dictionary page `systems/pwa/human-api.yaml` (`overdue_since_last_payment`, `overdue_order`); the rule comment in `project/scripts/metabase/CollectionMonitor.mjs`. Checked and unchanged: `services/chat/assets/schema-digest.json` (column names and types only, no view text, so V156 does not change it), the Release tracker (the Open row stands until closure), the PWA data model, the environment inventory (pins only at promotion).
- Pending: the dictionary relation `public-olap-borrowers-analytics` definition is regenerated from a PROD capture after the V156 apply (the dictionary records `loan_manager_prod` only).

## Checks
Each check once; rows are filled from the evidence.

| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | [PENDING Byte: lint, typecheck, unit and integration tests] | | |
| Chase | [PENDING Chase: `scripts/database/Test-LongOverdue.sql`, e2e specs, adversarial review] | | |
| Echo | Tile width measured in WebKit (iPhone 17 Pro Max profile, 440 px) by swapping text into the current tile with the container's fonts (Inter, Loma): full Long overdue form 309 px wraps, short form 283 px fits, three digits 294 px | Measured, not the built tile or iPhone fonts; [PENDING Echo: one check of the built tile] | |
| CI | [PENDING: pull request `Development checks` run and database migrations run] | | |
| Dewey | `npm run check:docs` | [PENDING: run after the last record edit] | |

## Not run
- A real iPhone and the iPhone Home Screen app; Echo's measurement used container fonts. [PENDING Echo/Chase: confirm.]
- An authenticated PROD read of the board after promotion: owner acceptance. [PENDING Forge.]

## Recovery
Git baseline `main` `2509b46` (R189 closed). Revert the batch for the code, tile wording and cursor. V156 is a view-only migration: rollback is a later migration restoring the V140 view text (prefer a forward fix); no table or column to undo. PROD needs a verified restorable backup first. Cloud Run activation files and Hosting versions for rollback: [PENDING Forge].

## Open questions
- Owner acceptance of R190 in PROD, written into the next release's closure or product pull request.
- Thai strings: Echo's drafts for the owner's or Lisa's check.

## Remaining work
Promotion to DEV and PROD, the tag and closure; the dictionary relation regeneration after the PROD apply; owner acceptance.

## DEV deployment record (Forge)
[PENDING Forge]

## PROD promotion record (Forge)
[PENDING Forge]
