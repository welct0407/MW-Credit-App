# Change notes — R194 PWA shows a net expense credit as +฿100, 1 December 2026

## Purpose
Owner request of 1 December 2026 (Asia/Bangkok, verbatim): "make the expense credit show as +฿100". PROD's only December expense is a manual -฿100 "Balance adjustment" credit, so the Dashboard "Income MTD" card showed Gross ฿1,950, Expenses "-฿100", Write-offs ฿5,000 and Net -฿2,950; the minus read like a ฿100 cost and the card looked as if it did not add up. The figures and the view formula (`income - expenses - write-offs`) are correct; only the sign presentation changes. Status: implemented on the branch `claude/clever-hawking-5i6bml` (baseline `d8b6efd`), not deployed.

No deployment or production instruction is part of this note; a later release instruction covers delivery.

Team: Byte (implementation), Chase (verification), Echo (UX review), Dewey (records). Archie and Forge are not applicable (no design ambiguity beyond the stated rule; UI only).

## Changes
PWA display only; no SQL, API, service, infrastructure, dictionary or wording change. For the expense cost lines, expressed as a cost amount (positive is a cost):
- Cost above zero is unchanged: "฿100" in red `#b3261e`. A cost that rounds to zero is unchanged: "฿0" in `#222`.
- Cost below zero, that is, the period's expenses net to a credit, now reads "+฿100" in the profit green `#188038` instead of "-฿100" in red.
- Surfaces: Expenses MTD on the Dashboard "Income MTD" card, on the Cash page "Cash dashboard" card and on the Analytics data card; Analytics "Total Business Expenses" follows the same rule because it shares the code path.
- Unchanged: principal write-off lines, Net Profit, withdrawals, and every stored or computed value.
- Files (Byte):
  - `apps/pwa/src/display-money.ts`: shared helpers `costBaht` (text) and `costTone` (colour).
  - `apps/pwa/src/Dashboard.tsx`: Income MTD card Expenses MTD uses the helpers on the negated statement amount; `expensesMtd` removed from the colour map; R116 comment updated.
  - `apps/pwa/src/CashWorkspace.tsx`: Cash dashboard card Expenses MTD uses the helpers; write-off colour logic unchanged.
  - `apps/pwa/src/ManagementAnalytics.tsx`: Expenses MTD and Total Business Expenses use the helpers on the cost as received; write-off lines keep `costColor`.
  - `tests/unit/display-money.test.mjs`: one test (cost, credit, zero, 0.4 and -0.4, null, undefined).
  - `tests/e2e/phase5-final-ui-independent.spec.ts`: one credit-case assertion per surface ("+฿100" in rgb(24, 128, 56)) in the existing "Page7 Dashboard source formats", "R102 Cash Statement Date returns to yesterday" and "P6 T8 analytics nine charts" tests.
- One deliberate widening: the zero colour follows the displayed text, so 0.4 or -0.4 read "฿0" in `#222` (before, only exact 0 was `#222`).
- Records (Dewey): this note. Checked and unchanged: Release tracker (R194 has no row until closure), Development changes (no R194 outstanding row), Solution design (the R116 paragraph states the formula, not the sign display), PWA data model overview, Data dictionary and the dashboard references (values and definitions unchanged; UI-only edits need no dictionary rebuild), Environment inventory (no pin; not deployed).

## Checks
| Who | Command | Result | Commit |
| --- | --- | --- | --- |
| Byte | `npm run lint`; `npm run typecheck` (rerun after the spec edit) | Exit 0 both (lint: 1 warning and 1 info, both in untouched test files) | working tree on `d8b6efd`, published in this note's commit |
| Byte | `node --test tests/unit/display-money.test.mjs tests/unit/principal-writeoffs-read.test.mjs`; `npm test` | 8 of 8 pass; 1452 tests, 1451 pass, 0 fail, 1 skipped | working tree on `d8b6efd`, published in this note's commit |
| Byte | `npx playwright test tests/e2e/phase5-final-ui-independent.spec.ts --project=mobile-chromium -g "Page7 Dashboard source formats\|R102 Cash Statement Date returns to yesterday\|P6 T8 analytics nine charts"` | 3 passed | working tree on `d8b6efd`, published in this note's commit |
| Chase | Adversarial diff review (sign handling per surface, null, undefined, -0, string inputs, write-off colour intact, no other user of the removed colour-map entry); rendered check in Chromium at 402x874 with mocked routes from a scratchpad copy of the phase5 spec | Pass, no defect: credit reads "+฿" in rgb(24, 128, 56) on Dashboard, Cash, Analytics Expenses MTD and Total Business Expenses; normal cost rgb(179, 38, 30) on all three; write-off lines and Net Profit unchanged. Reused Byte's lint, typecheck and unit results | working tree on `d8b6efd`, published in this note's commit |
| Echo | UX review in WebKit, iPhone 17 Pro Max profile, local build with mocked API; credit, cost and ฿0.3 cases; Dashboard and Analytics in English and Thai, Cash in English | Acceptable as built, no must-fix. UXR194-DASH-01, UXR194-CASH-01, UXR194-ANL-01, UXR194-A11Y-01 (`#188038` on white about 5.0:1, AA), UXR194-CONS-01 ("+฿" used nowhere else), all no change | working tree on `d8b6efd`, published in this note's commit |
| CI | Pull request `Development checks` | Not run yet: no pull request is open. Cite the run when one exists | n/a |
| Dewey | `npm run check:docs` | 0 failures and 0 warnings | working tree on `d8b6efd`, published in this note's commit |

## Not run
The wide Playwright suite (lean check routine); WebKit for Chase's rendered check and Byte's targeted run (not installed in this session; Echo used WebKit); `Development checks` (no pull request); desktop, iPad, Cash in Thai and real VoiceOver (not reviewed by Echo); no DEV or PROD deployment (not authorized by this request). No SQL, API, service or infrastructure input changed. A real PROD page is not viewed before deployment.

## Recovery
Git baseline `d8b6efd` on `claude/clever-hawking-5i6bml`. Nothing is deployed, so there is no runtime, SQL, Hosting or backup step; reverting the commit restores the earlier display.

## Open questions
- Owner acceptance, written into the next closure or product pull request.

## Remaining work
Delivery of R194 through the standard DEV and PROD promotion on the owner's release instruction. Not yet deployed.
