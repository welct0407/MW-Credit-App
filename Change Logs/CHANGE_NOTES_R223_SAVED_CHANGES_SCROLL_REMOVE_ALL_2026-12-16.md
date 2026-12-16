# Change notes — R223 Saved changes scroll fix and Remove all drafts, 16 December 2026

## Purpose
Two owner reports of 16 December 2026 on the released R222 Saved drafts list. First, on a wide desktop window in PROD the Saved changes screen could not be scrolled, so the Saved drafts list was cut off. Second, the owner asked: "add one button to clear all the saved drafts in the same page". PWA Hosting only: no SQL, API, infrastructure or notification change.

## Changes
- Scroll fix (Byte, `apps/pwa/src/live-style.css`): at 1051 px and wider, `.live-shell main` has `height:100%; overflow:hidden`, so each view inside it must scroll itself (Management, Cash and Notifications already did from 1200 px). The Saved changes section had no such rule. The `saved-changes-view` class is added to that rule.
- Remove all drafts (Byte, `apps/pwa/src/OfflinePayments.tsx`): a "Remove all drafts" button in the Saved drafts section, behind a confirm dialog. Drafts tied to a saved change that is waiting to sync are kept. A status line gives the count removed. The button is hidden on the offline-only read-only mount.
- Review follow-ups (Byte): Remove all ignores a second Confirm while it runs and re-reads drafts and saved changes at confirm time, so a draft tied meanwhile is kept ("No drafts to remove." when none is left). A label equal to the type text in either language, after trimming, shows once (Echo UX-DRAFTS-02). At 5 of 5 the note reads "Remove one or all below" (UX-DRAFTS-09).
- E2E (Chase's spec, edited by Byte): `tests/e2e/saved-drafts-list.spec.ts`.
- Records: `project/Documents/Release_Tracker.md` and `project/Documents/Development_Changes.md` (R223 row), `project/Documents/PWA_Data_Model_Overview.md` (Saved drafts sentence). No dictionary change (UI only).

## Checks
| Command | Result |
| --- | --- |
| Byte: lint and typecheck | Exit 0 |
| `saved-drafts-list.spec.ts` and `saved-change-discard-independent.spec.ts`, desktop-chromium and mobile-webkit | 51 passed, 1 skipped (the scroll test needs a wheel; chromium covers 1440x900, 1280x720, 1180x820, 820x1180 and 390x844) |
| Chase: adversarial review | No blocking defects; the double Confirm and the confirm-time tie were fixed. The 1051–1199 px band is covered by the 768–1199 px rule (window scrolls) and test 6 at 1180x820 |
| Echo: 1440x900 English and iPhone Thai | No blockers; UX-DRAFTS-02 and UX-DRAFTS-09 fixed |
| Byte after the follow-ups: lint, typecheck, `draft-state` unit tests, `saved-drafts-list.spec.ts` desktop-chromium | Exit 0, exit 0, 6 of 6, 9 of 9 |
| Pull request `Development checks` | TBD |
| `npm run check:docs` | 0 failures, 0 warnings |

## Not run
- Not applied to DEV or PROD yet, so no signed-in verification of the scroll or the new button exists.
- The scroll test is skipped in WebKit (it needs a wheel).

## Recovery
Revert the branch before Hosting release. After release, redeploy the previous Hosting version (listed in the [Environment inventory](../project/Documents/Environment_Inventory.md)). Drafts are stored per device and no data is migrated.

## Open questions
None. Deployment is DEV then PROD under the owner's earlier "push it all the way to prod" (16 December 2026), as a fix to the released R222 list.

## Remaining work
Chase and Echo review; pull request checks; deploy to DEV then PROD; promotion records by Forge.
