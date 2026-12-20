# Change notes — R228 B4 drafts start at the first input, and Cancel deletes them, 20 December 2026

## Purpose
Receive payment, Close Loan, payment correction and rollover saved a draft as soon as they opened, because each fills its own values on open (the receiving account, the close preview, the correction's fields, the rollover prefill). Opening and leaving left a draft behind, and Close Loan, payment correction and the receive-payment sheet had no Cancel that deleted it. Owner authority: "start R228. push all the way to prod" (20 December 2026). Orchestrator decisions: first, the receive-payment Cancel deletes without a confirmation, like DraftCancel elsewhere; then, after Echo's review (UX-R228-B4-04), a Cancel on a form with input or a restored draft asks Keep Draft or Discard Draft. Batch state: Released to DEV and PROD on 20 December 2026.

## Changes
- [`apps/pwa/src/domain-draft.ts`](../apps/pwa/src/domain-draft.ts): `useDomainDraft` takes an optional `edited` flag.
  - While it is false, nothing is written: no 400 ms autosave, no save on the `offline` event, no R172 flush on close or key change.
  - A restored draft counts as edited.
  - Left out, the gate is open, so every other form saves as before.
- First-input gate, set by any field change (a form-level `onChange`), slip attach or removal, allocation edit, stepper button or keyboard step, and by a draft opened from the saved list (`savedDraft`):
  - [`LoanClose.tsx`](../apps/pwa/src/LoanClose.tsx)
  - [`PaymentCorrectionForm.tsx`](../apps/pwa/src/PaymentCorrectionForm.tsx), including the destination-borrower replacement and Prepare close
  - [`LoanRollover.tsx`](../apps/pwa/src/LoanRollover.tsx), including the day choice and the penalty and amount steppers
  - [`ChargeForm.tsx`](../apps/pwa/src/ChargeForm.tsx): the spec assumed nothing changed Charge's value on mount, but a new charge fills its date from the business date once the draft is read, which saved a draft. The coordinator was told early; the same gate fixes it.
- DraftCancel beside the submit button on Close Loan (disabled while checking) and payment correction (disabled while Prepare close runs), both in the sticky action bar (`.form-sticky-actions`, as Charge and New Loan). Their separate Clear Draft text action is gone; a restored draft shows Charge's notice, "Restored unsaved draft · Clear Draft" (`DraftRestored`).
- [`apps/pwa/src/DraftRestored.tsx`](../apps/pwa/src/DraftRestored.tsx): DraftCancel takes `confirm`. Close Loan, payment correction, rollover and Charge pass their first-input flag (or a restored draft). With it, Cancel opens `DiscardDraftConfirm`, the app's action sheet (`ActionSheet.tsx`, as Sign Out and the loan's "···" menu): the question, Keep Draft, then Discard Draft (red), then Cancel (focused first).
  - Keep Draft leaves and keeps the draft (Back's path).
  - Discard Draft deletes it and leaves.
  - Cancel, Escape or a tap outside returns to the form.
  - Untouched (no draft), Cancel leaves at once. The other DraftCancel users (New Loan, expense, management, settlement, openings, assessments, financial) pass no flag and keep deleting without a question.
- [`apps/pwa/src/SelectedCharges.tsx`](../apps/pwa/src/SelectedCharges.tsx), receive payment:
  - Its own autosave and its `offline` save wait for the first input:
    - any field change in the form;
    - a slip attached or removed;
    - Auto-assign, Use Due Amount, Use Current Balances, Apply Split or Clear Allocations;
    - the slip's account or amount accepted;
    - or a restored draft.
  - Clear Draft closes the gate again.
  - The sheet's Cancel keeps its label. Untouched (no draft), it leaves at once. With input or a restored draft it opens the same `DiscardDraftConfirm`:
    - Keep Draft saves the last input first (the 400 ms autosave may still be waiting) and leaves; a failed save keeps the sheet open with the draft save message.
    - Discard Draft uses Clear Draft's steps (stop the autosave, wait for a save in flight, remove the draft) but does not reset the form it is leaving, so the sheet slides away as it was. A failed delete keeps the sheet open with "The draft could not be cleared."
    - Cancel, Escape or a tap outside returns to the form.
  - Outside the entry step (loading, a load error, a rejected command), Cancel only leaves.
  - Cancel stays disabled while sending or while the outcome is unknown.
  - A `[data-sheet-dismiss]` control beside Cancel, with the same disabled rule, only leaves. Escape and swipe-down press it, and Back runs `onBack` as before, so all three keep the draft. It is never shown (`live-style.css` hides it with a rule that beats the app's button rules, which overrode the `hidden` attribute), never a tab stop (`tabIndex` -1) and `aria-hidden`; Sheet.tsx still clicks it.
- [`apps/pwa/src/Sheet.tsx`](../apps/pwa/src/Sheet.tsx): Escape and swipe-down press `[data-sheet-dismiss]` when the sheet's content has one, else `[data-sheet-cancel]` as before. A touch inside a dialog opened over the sheet (the discard question) is never taken by the swipe. The other Sheet user (Add Account in `BorrowerIgAccounts.tsx`) has no dismiss control and is unchanged. Review's Back and the result's Done keep `data-sheet-cancel`, so Escape still steps back from Review.
- Tests:
  - [`tests/unit/domain-draft-flush.test.mjs`](../tests/unit/domain-draft-flush.test.mjs), four new cases:
    - gate off: no save after 400 ms, on `offline` or on unmount;
    - after the touch: the autosave, the offline save and the flush;
    - a restored draft counts as a touch;
    - left out, the gate is open.
  - [`tests/e2e/draft-gate-independent.spec.ts`](../tests/e2e/draft-gate-independent.spec.ts), a new spec for Close Loan, rollover and payment correction. Each test:
    - opens, waits 1 s and leaves: no draft;
    - types, presses Back at once (inside the 400 ms) and reopens: the value is restored;
    - Cancel asks Keep Draft, Discard Draft or Cancel; the question's Cancel returns to the form; Keep Draft leaves and keeps the draft; reopened, Discard Draft deletes it; reopened untouched, Cancel leaves at once;
    - Close Loan and correction: the submit and Cancel share `.form-sticky-actions`, no `.draft-actions` row, and Clear Draft only in the restored-draft notice.
  - [`tests/e2e/payment-sheet-independent.spec.ts`](../tests/e2e/payment-sheet-independent.spec.ts):
    - the first sheet test: with a restored draft Cancel asks (groups Keep Draft / Discard Draft / Cancel, Cancel focused first, Discard Draft red); its Cancel and Escape return to the form; Keep Draft right after typing leaves and keeps the last input; Discard Draft deletes the draft and the next open starts empty; untouched, Cancel leaves at once without the question;
    - new: the dismiss control is hidden (`display: none`, width 0), `tabIndex` -1 and `aria-hidden`, Tab from Cancel never lands on it, and it takes no width from the bar title at 320 px in English and Thai;
    - new: opening and leaving makes no draft, and a typed amount survives leaving (Escape in the sheet, Back to Collection in the pane);
    - new: swipe-down keeps the typed draft;
    - the disabled-control and guard swipe tests now target the dismiss control, which is what the swipe presses.
  - [`tests/e2e/live-controls.ts`](../tests/e2e/live-controls.ts): `leavePayment` answers Keep Draft when the sheet's Cancel asks, so the specs that leave a touched sheet still leave it as before.
  - [`tests/e2e/saved-drafts-list.spec.ts`](../tests/e2e/saved-drafts-list.spec.ts) test 11: the charge form with input asks first; its Discard Draft is double-tapped and acts once.
  - [`tests/e2e/phase5-borrower-independent.spec.ts`](../tests/e2e/phase5-borrower-independent.spec.ts) F6: Close Loan has no Clear Draft; its Cancel in the sticky bar is at least 44 px tall.

## Checks
All results come from the uncommitted working tree on `a24c348f` (Byte).

| Command | Result |
| --- | --- |
| `node --test tests/unit/domain-draft-flush.test.mjs` | 12 pass, 0 fail |
| The same against HEAD's `domain-draft.ts` | The gate-off test fails, as expected; the file was restored |
| `npx playwright test tests/e2e/draft-gate-independent.spec.ts --project=desktop-chromium --project=mobile-webkit` | 6 passed |
| The same spec against HEAD's hook and four forms (desktop-chromium) | 3 failed at "no draft after opening", as expected; the files were restored |
| `npx playwright test tests/e2e/payment-sheet-independent.spec.ts --project=mobile-webkit` | 25 passed, 1 skipped (the pane-only test) |
| The same on `--project=tablet-webkit-portrait` | 25 passed, 1 skipped |
| The same on `--project=desktop-chromium` | 9 passed, 17 skipped (the sheet-only tests) |
| `npx playwright test tests/e2e/ig-accounts-independent.spec.ts` (the other Sheet user) on mobile-webkit and desktop-chromium | 9 passed each |
| `npm run lint`; `npx tsc --noEmit -p .`, `-p tsconfig.e2e.json`, `-p tsconfig.services.json` | Pass (lint: the existing 1 warning and 1 info) |

After Echo's findings (same tree):

| Command | Result |
| --- | --- |
| `npx playwright test tests/e2e/payment-sheet-independent.spec.ts tests/e2e/draft-gate-independent.spec.ts` on mobile-webkit / tablet-webkit-portrait / desktop-chromium | 28 passed, 1 skipped, 1 failed / 28 passed, 1 skipped, 1 failed / 12 passed, 18 skipped (the sheet-only tests). The failure was the new title check: English "Receive Payment" is cut at 320 px at HEAD too (71 of 140 px; Thai fits), measured the same at HEAD and now. The check was changed to "the control takes no width from the title" |
| `... payment-sheet-independent.spec.ts -g "R228 B4"` after that change, on the three projects | 4 passed / 4 passed / 1 passed, 3 skipped |
| The dismiss-control test without the new CSS rule (mobile-webkit) | Failed as expected ("Expected: hidden, Received: visible"); the file was restored |
| `saved-drafts-list.spec.ts -g "11 R225 B10a"` and `phase5-borrower-independent.spec.ts -g "F6 close UI"` on the three projects | 4 passed and 1 passed on each |
| `receiving-ux-independent`, `unified-receiving-independent`, `payment-command`, `payment-phase4-independent`, `w5-ux-independent` (the `leavePayment` users) and `back-consumers-independent -g "Collection selected charge"` on mobile-webkit and tablet-webkit-portrait | 62 passed, 3 skipped and 1 passed on each |
| `node --test tests/unit/domain-draft-flush.test.mjs tests/unit/review-pwa.test.mjs` | 27 pass, 0 fail |
| `npm run lint`; `npx tsc --noEmit -p .`, `-p tsconfig.e2e.json`, `-p tsconfig.services.json` | Pass (lint: the existing 1 warning and 1 info) |

## Review findings (Echo)
- UX-R228-B4-01 (must fix), fixed: the `hidden` dismiss control rendered as an empty 30×44 bordered box beside Cancel (the app's button rules set `display`), a tab stop with no name that closed the sheet and squeezed the title to "R…". Now hidden by a rule that wins, `tabIndex` -1 and `aria-hidden`. At 320 px the bar measures the same as HEAD's; English "Receive Payment" is already cut there by Cancel and Review at HEAD (not changed here).
- UX-R228-B4-02, fixed: on Close Loan and payment correction, the submit and Cancel share `.form-sticky-actions`, as on Charge and New Loan.
- UX-R228-B4-03, fixed: their separate Clear Draft row is removed; a restored draft shows Charge's "Restored unsaved draft · Clear Draft" notice.
- UX-R228-B4-04, done (the orchestrator reversed "no confirmation"): Cancel on a touched or restored form asks Keep Draft or Discard Draft in the app's action sheet; untouched, it leaves at once. Applied to the receive-payment sheet and, through DraftCancel's `confirm`, to Close Loan, payment correction, rollover and Charge (DraftCancel had no confirmation, and those four already carry the first-input flag). The other DraftCancel forms are unchanged.
- UX-R228-B4-05, deferred: the desktop pane (from 1051 px) has no Cancel; Back to Collection keeps the draft, and Clear Draft deletes it.

## Not run
- The wide Playwright suite; the pull request's `Development checks` run is the broad run.
- Charge's gate has no e2e test of its own (the hook's unit tests cover it); its Cancel question is covered by saved-drafts-list test 11.
- Rollover's Cancel has no sticky bar (it sits in its review row) and was not in Echo's B4-02 list.

## Recovery
- Git baseline is `a24c348f`. Revert the batch commit to undo it.
- PWA only: no SQL, service or data change. Drafts already saved on devices are untouched and still restore.

## Open questions
None.

## Remaining work
Done: Released with R228 on 20 December 2026; the promotion record, pins and rollback are in the [R228 PROD promotion record](CHANGE_NOTES_R228_B1_CLOSED_APP_BADGE_2026-12-20.md#prod-promotion-record-forge-20-december-2026-utc). Still open: owner acceptance of R228. Deferred: UX-R228-B4-05 (a Cancel for the desktop payment pane); the other seven DraftCancel forms still discard without the Keep or Discard question (owner decision).
