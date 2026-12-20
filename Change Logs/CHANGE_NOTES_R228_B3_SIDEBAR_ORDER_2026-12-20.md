# Change notes — R228 B3 sidebar order matches the iPhone, 20 December 2026

## Purpose
From 1051 px the sidebar listed Payments second and Chat and Review last, while the iPhone tab bar and More list them in a different order. Owner authority: "start R228. push all the way to prod" (20 December 2026). Orchestrator decision in Archie's spec: the sidebar follows the iPhone order exactly, so Payments moves below Chat and Review. Batch state: Released to DEV and PROD on 20 December 2026.

## Changes
- [`apps/pwa/src/live/LiveHeader.tsx`](../apps/pwa/src/live/LiveHeader.tsx): `visibleRoutes('desktop')` is now the `'mobile-bottom'` list without More, followed by the `'more'` list, from this one source. The access rules (business workspace, chat origin, reviewer) are unchanged. The new order is:
  1. Dashboard, Collection, Borrowers.
  2. Chat or Review, by the tab bar's rule.
  3. Chat, for a reviewer who has Chat.
  4. Payments, Referrers, Expenses, Upcoming Charges.
  5. The Cash, Partners and Others groups, still collapsible.
  - Accounts to Confirm (Echo UX-R228-B3-01) now stands where More has it: after Upcoming Charges and before the Cash heading, for reviewers and everyone else. Before, it followed Review for a reviewer and was the very last row otherwise, half under the footer at 1280×800. Its access rule (desktop, command access, a count above zero) is unchanged.
    - [`apps/pwa/src/live/LiveHeader.tsx`](../apps/pwa/src/live/LiveHeader.tsx): new `accountsToConfirmAfter(items)` gives the row's place: after Upcoming Charges, else the last route before the groups (no business workspace).
    - [`apps/pwa/src/live-main.tsx`](../apps/pwa/src/live-main.tsx): the `igRow` insertion uses it, no longer the Review index or the end of the list.
  - The phone tab bar and More are unchanged.
- Tests:
  - [`tests/unit/review-pwa.test.mjs`](../tests/unit/review-pwa.test.mjs):
    - the exact sidebar order for every chat and reviewer combination, with and without the business workspace;
    - the in-order invariant (sidebar = tabs without More, then More) across all eight combinations;
    - the `navigationLayout` sidebar shapes updated;
    - the Accounts to Confirm place: after Upcoming Charges and before the Cash group for all four chat and reviewer combinations, the last route without the business workspace, and -1 for an empty list.
  - The e2e nav-order assertions are updated:
    - [`more-tab-independent.spec.ts`](../tests/e2e/more-tab-independent.spec.ts): the full sidebar list for a reviewer with Chat;
    - [`chat.spec.ts`](../tests/e2e/chat.spec.ts): Chat follows Borrowers; the title is renamed to match;
    - [`phase5-final-ui-independent.spec.ts`](../tests/e2e/phase5-final-ui-independent.spec.ts) (F13): the first five sidebar entries;
    - [`w5-ux-independent.spec.ts`](../tests/e2e/w5-ux-independent.spec.ts): Accounts to Confirm follows Upcoming Charges and comes before the Cash group (title renamed to match).

## Checks
All results come from the uncommitted working tree on `a24c348f` (Byte).

| Command | Result |
| --- | --- |
| `node --test tests/unit/review-pwa.test.mjs` | 15 pass, 0 fail |
| `npm run lint`; `npx tsc --noEmit -p .` and `-p tsconfig.e2e.json` | Pass (lint: the existing 1 warning and 1 info) |
| `npx playwright test` more-tab "sidebar keeps every destination", chat "Chat is the fourth bottom item", w5 sidebar ×3 `--project=desktop-chromium` | 5 passed |
| phase5-final-ui "F13 static four root routes" `--project=desktop-chromium` | 1 passed |
| more-tab and w5 "sidebar" `--project=tablet-webkit-landscape` | 3 passed, 3 skipped (the W5 tests run on computers only) |
| more-tab "four tabs and More", reviewer, non-reviewer and read-only tests `--project=mobile-webkit` | 4 passed |
| UX-R228-B3-01: `node --test tests/unit/review-pwa.test.mjs` | 15 pass, 0 fail |
| UX-R228-B3-01: w5 "sidebar" ×3 and more-tab "sidebar" `--project=desktop-chromium` | 3 passed and 3 passed |
| UX-R228-B3-01: the W5 Accounts to Confirm test against HEAD's `live-main.tsx` | Failed as expected (the row came after Others); the file was restored |

## Not run
- The wide Playwright suite; the pull request's `Development checks` run is the broad run.
- Other tests on those specs that don't assert the sidebar order.

## Recovery
- Git baseline is `a24c348f`. Revert the batch commit to undo it.
- PWA only: no SQL, service or data change.

## Open questions
None.

## Remaining work
Done: Released with R228 on 20 December 2026; the promotion record, pins and rollback are in the [R228 PROD promotion record](CHANGE_NOTES_R228_B1_CLOSED_APP_BADGE_2026-12-20.md#prod-promotion-record-forge-20-december-2026-utc). Still open: owner acceptance of R228.
