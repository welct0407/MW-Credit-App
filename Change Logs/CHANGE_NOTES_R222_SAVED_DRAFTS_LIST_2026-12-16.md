# Change notes — R222 Saved drafts list, 16 December 2026

## Purpose
Owner request of 16 December 2026 (Will): forms kept telling the owner to "Remove one from Saved drafts", but no such list existed (seen on desktop and phone). Drafts autosave per device and the repository allows at most 5 across all form types, so abandoned edited forms filled the limit. UI-only change for PWA Hosting only: no SQL, API, infrastructure or notification change.

## Changes
- `apps/` Saved changes screen (`OfflinePayments.tsx`, Byte): a new "Saved drafts (n of 5)" section lists each draft with label, type and saved time, newest first. Remove sits behind a confirm dialog. A draft tied to a saved change waiting to sync is listed without Remove. At 5 of 5 a limit note shows; with none, an empty state shows. Remove is hidden on the offline-only read-only mount. There is no "Open" action: forms need context that drafts do not carry.
- Later fixes (Byte): payment drafts store domain `payment` and the borrower label and tie to their payment through `savedChangeDraftKey`, which Discard, Discard all and offline sync also use, so a tied payment draft is kept. BorrowerRecord and LoanRollover now show draft errors. Expense drafts are labelled payee and category. The type line is hidden when it equals the label.
- Draft-limit error in all ten forms: one shared `draftLimitMessage` points to Saved changes > Saved drafts. Nine forms had shown a wrong "storage full" text.
- Design: Archie. UX review: Echo (codes UX-DRAFTS-01 to UX-DRAFTS-08). Unit tests: Byte. New e2e `tests/e2e/saved-drafts-list.spec.ts`: Chase. Forge: not applicable (no infrastructure).
- Records: `project/Documents/Release_Tracker.md` and `project/Documents/Development_Changes.md` (R222 row), `project/Documents/PWA_Data_Model_Overview.md` (saved-change list sentence). No dictionary change (UI only).

## Checks
| Command | Result |
| --- | --- |
| Byte: lint | Exit 0 |
| Byte: typecheck | Exit 0 |
| Byte: focused unit tests | 359 of 359 pass (20 files) |
| Chase: `tests/e2e/saved-drafts-list.spec.ts` plus `saved-change-discard-independent.spec.ts`, desktop-chromium, commit 7529b2ea | 23 of 23 pass (5 new) |
| Chase: `saved-drafts-list.spec.ts`, mobile-webkit, commit 7529b2ea | 5 of 5 pass |
| Chase: `phase5-borrower-independent.spec.ts` five-draft limit and exact-alert tests, desktop-chromium, commit 7529b2ea | 11 of 11 pass |
| Echo: visual review, iPhone WebKit (TH) and desktop (EN) | No blockers |
| PR #468 first run, `e2e (shard 2 of 3)` | Failed: `phase5-offline-sdk-independent.spec.ts:8` asserted that no draft label appears anywhere in the Saved changes region, which the Saved drafts list now does on purpose. The assertion is now scoped to the saved-change card and the test checks the five drafts under Saved drafts; a legacy payment draft (`borrowerId` + `allocationMethod`) is now typed Payment. Re-run locally: that spec plus `saved-drafts-list.spec.ts`, desktop-chromium, 6 of 6 pass; `draft-state` unit tests 5 of 5; typecheck exit 0 |
| Pull request `Development checks` | TBD (second run) |
| `npm run check:docs` | 0 failures, 0 warnings |

## Not run
- Not applied to DEV or PROD yet, so no DEV or PROD verification exists. Deployment: PWA Hosting only, DEV then PROD, under the owner's instruction "push it all the way to prod" (16 December 2026); promotion record TBD (Forge).

## Recovery
Revert the branch before Hosting release. After release, roll forward or roll Hosting back to the previous version. Drafts are stored per device and no data is migrated.

## Open questions
None. Promotion follows the owner's instruction above.

## Remaining work
Verify on DEV (desktop and phone), promote to PROD.
