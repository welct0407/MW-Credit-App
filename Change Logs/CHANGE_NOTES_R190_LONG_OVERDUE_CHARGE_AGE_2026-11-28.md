# Change notes — R190 Long overdue by charge age and late-days tile wording, 28 November 2026

## Purpose
Owner report of 28 November 2026 with a Collection board screenshot: why one borrower with a new loan paid every 7 days was categorized Long overdue, and a proposed solution; then "Shall we standardize wording into something like 'overdue xx day late'?"; then "Go ahead and push to prod" (DEV first, then PROD). Status: Open; code and records committed on the branch (Byte `8aa9714` and `b6939d3`, Chase `e68c9b8`); promotion state [PENDING Forge].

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
- Code layout (Byte): the status words and the status line live in the new module `apps/pwa/src/collection-status-text.ts`; `CollectionRecords.tsx` renders each part as a `.collection-tile-status-part` span. `services/chat/assets/schema-digest.json` changes only its `migration` number, 155 to 156 (a unit test requires the digest to match the migration head). `tests/unit/search-query.test.mjs` moved to cursor v7 with a v6 refusal. `tests/e2e/collection-read.spec.ts` and `scripts/database/Test-LongOverdue.sql` are Chase's.
- Design summary (Archie): the rule predicate above; V156 is one counted replacement; the two fields ride every rank 2 and 3 row with a count of 0 or more; the sort drops the R183 cap, with sentinel 2147483647 for rows without a count; cursor v7; offline shape unchanged. One deviation by Byte: the projector checks `overdue_days` (Long overdue 7 or more, Overdue 1 or more) even when a row has no payment fields; Chase confirmed the SQL always meets it.
- Test plan correction: case 4 (weekly loan, charge 7 days late, Long overdue) needs a prior cash payment 14 or more days ago; a never-paid weekly borrower 7 days late counts 7 days from the first charge and stays Overdue.
- Echo's check of the built tile (WebKit, iPhone 17 Pro Max profile at 440, 390 and 320 px, English and Thai, commit `8aa9714`): COL-LATE-01 and 02 pass, including Overdue rows with 8 or more days since payment ("Overdue · 1 day late · paid 12 days ago" 253 px of 290; "Overdue · 6 days late · paid 125 days ago" 272 px); only a three-digit late count with a three-digit payment count wraps at 440 px, at a separator. COL-LATE-03 defect, Thai only: a wrapped line could start with "·"; fixed in `b6939d3` by rendering the separator as a no-break space, the dot and an ordinary space, proven by Chase's e2e. COL-LATE-07 stays out: `apps/pwa/src/main.tsx` loads only in synthetic mode.
- Corrections after the first CI run (pull request #398, run 46164919600 on `b80955d`, failed; see Checks):
  - Failure A, ours, a real defect: `tests/e2e/phase5-final-ui-independent.spec.ts:377` (pull to refresh across workspaces). Its catch-all fixture answers `/api/collection` with a row without `status`; the new `collectionStatusText` threw `TypeError: undefined is not iterable` for an unknown status and the Collection screen unmounted (the pre-R190 lookup rendered an empty label). Fix `cf4e47c6` (Byte): `collectionStatusText` returns the word only for a string that is an own key of the table, else ''; `collectionStatusParts` returns `['']` for a non-object row; unit cases for undefined, null, '', 'unknown', 'toString', '__proto__', 'constructor', 3, a row without `status` and non-object rows. Remaining visible differences from the old code: an unknown status shows nothing (the old tile showed the literal "undefined"); a fractional day count drops the payment part.
  - Failure B, not caused by R190, a test race present on `main`: `tests/e2e/chat.spec.ts:592` CWR-13 on `mobile-chromium` expected "Saving 41 of 100…" after a reload, a state that lasts only until the card's first read-back returns. The diff touches no chat code. Fix `72fc01ce` (Chase), test only, nothing weakened: the stub holds the proposal read behind a `readGate` until the first state and the missing Confirm button are asserted, then releases it.
- Known consequences the owner was told: a borrower whose payment covered days ahead stays Overdue until a charge is 7 days late; the groups stay ordered by days since the last payment while the tile leads with days late.
- Records (Dewey): [Solution design](../project/Documents/Solution_Design.md) R190 clause and pointers in the R102, R182 and R183 clauses; [Database README](../database/README.md) V156 entry; [Read service](../docs/Development_Read_Service.md) ordering sentence and R190 clause; [Development changes](../project/Documents/Development_Changes.md) R190 row; the data dictionary page `systems/pwa/human-api.yaml` (`overdue_since_last_payment`, `overdue_order`); the rule comment in `project/scripts/metabase/CollectionMonitor.mjs`. Checked: `services/chat/assets/schema-digest.json` holds column names and types only, no view text, so V156 changes only its migration number (Byte), the Release tracker (the Open row stands until closure), the PWA data model, the environment inventory (pins only at promotion).
- Pending: the dictionary relation `public-olap-borrowers-analytics` definition is regenerated from a PROD capture after the V156 apply (the dictionary records `loan_manager_prod` only).

## Checks
Each check once.

| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npx biome lint` | Exit 0 | `8aa9714` |
| Byte | `npm run typecheck` | Exit 0 | `8aa9714` |
| Byte | `npm test` | 1450 tests, 1449 pass, 0 fail, 1 skipped (needs `MW_CHAT_DIGEST_PORT`) | `8aa9714` |
| Byte | `node --test tests/integration/collection-postgres.test.mjs` | 29/29 | `8aa9714` |
| Byte | `node --test tests/integration/collection-prepaid-source-independent.test.mjs` | 5/5 | `8aa9714` |
| Byte | Flyway 155 to 156 and validate on a disposable cluster | Pass | `8aa9714` |
| Byte | `mw-db-ci -Group migrations` | Exit 0 | `8aa9714` |
| Byte | `build-schema-digest.mjs` | Only the migration number changed | `8aa9714` |
| Byte | Lint, type check, `tests/unit/collection-receiving-display.test.mjs` and `tests/unit/group-chat-refresh.test.mjs` after the separator fix | Lint 0, type check 0, 20/20 | `b6939d3` |
| Chase | Adversarial review of `2509b46..8aa9714` | Pass, no defects | `8aa9714` |
| Chase | `Test-MigrationsCloud.py --pre-target 155` on a disposable cluster | V156 only applied, validate OK, second migrate 0, checksum tamper rejected | `8aa9714` |
| Chase | Replay of V156 | Refused by the preflight ("olap_borrowers_analytics is already patched") | `8aa9714` |
| Chase | `pg_get_viewdef` of the view | `"Charge Date" <= (ctx.d - 7)` exactly once | `8aa9714` |
| Chase | `scripts/database/Test-LongOverdue.sql` (final file) | Pass, all R190 cases and portfolio deltas | `e68c9b8` |
| Chase | Negative control at V155 only | The old blocks pass and the first R190 status assertion fails (it stops there, so each case is not shown failing individually) | `e68c9b8` |
| Chase | `npx playwright test tests/e2e/collection-read.spec.ts -g "R190\|board child pages"` on `mobile-chromium`, and on `mobile-webkit` (`PLAYWRIGHT_WEBKIT=1`) | 3/3 and 3/3, including Thai wrapping at 320 px with no line starting with "·" | `b6939d3` |
| Echo | Built tile in WebKit, iPhone 17 Pro Max profile at 440, 390 and 320 px, English and Thai | COL-LATE-01 and 02 pass; COL-LATE-03 defect fixed in `b6939d3` (container fonts Inter and Loma, not iPhone fonts) | `8aa9714` |
| CI | Pull request #398 `Development checks`, run 46164919600 | Failed. Green: lint, check, the four database groups (`rebuild (migrations)`, `(phase5)`, `(phase8)`, `(receiving)`), `test`, `lab`, and the WebKit shards that finished. Failed: `e2e (shard 2 of 3)` (371 passed, 2 failed, 2 skipped) and `e2e (shard 3 of 3)` (363 passed, 1 failed, 16 skipped), so `Development checks result` failed. Cause: failures A and B under Changes | `b80955d` |
| Byte | Lint, type check, `tests/unit/collection-receiving-display.test.mjs` and `tests/unit/group-chat-refresh.test.mjs` after fix A | Lint 0, type check 0, 20/20 | `cf4e47c6` |
| Chase | Failure A reproduced: `phase5-final-ui-independent.spec.ts:377` | Branch 0 of 3, `main` `2509b46` 3 of 3 | `b80955d` |
| Chase | Re-verification after fix A: test 377 on `desktop-chromium` and `mobile-chromium` (`--retries=0`); changed tests of `collection-read.spec.ts` on `mobile-chromium` | 1 each passed; 3/3 | `cf4e47c6` |
| Chase | Failure B reproduced on `main` `2509b46` (`--repeat-each=12 --workers=6 --retries=0`) | 10 passed, 2 failed | `2509b46` |
| Chase | Same load with fix B (`chat.spec.ts:592`) | 12 of 12 | `72fc01ce` |
| CI | Second `Development checks` run on the pushed head | [PENDING: run id and result] | |
| Dewey | `npm run check:docs` | 0 failures, 0 warnings (rerun if a record changes again) | records commit |

## Not run
- The wide e2e suite locally: the pull request's `Development checks` is the one broad run.
- Coverage limit: `chat.spec.ts` and `phase5-final-ui-independent.spec.ts` skip on WebKit (`test.skip(browserName==='webkit', …)` at line 6 of each), so the WebKit shards never ran those two tests and their green result says nothing about them.
- A real iPhone and the iPhone Home Screen app; iPad, desktop and VoiceOver. Echo's measurements used Inter and Loma, not iPhone fonts.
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
