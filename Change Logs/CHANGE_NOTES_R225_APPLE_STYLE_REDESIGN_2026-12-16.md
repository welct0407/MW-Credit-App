# Change notes — R225 Apple-style UI/UX redesign, 16 December 2026

## Purpose
Bring the PWA's navigation, theme, wording and screens in line with the Apple Human Interface Guidelines, in batches on DEV only. Owner instruction, 16 December 2026: "Go ahead with R225, engage the team and implement all the proposed changes across different batches into dev environment. After I review dev, I'll give you my feedback to further improve it."

The basis is Echo's review against the Apple Human Interface Guidelines (33 findings: 2 Critical, 7 High, 16 Medium, 8 Low; it used the community apple-design skill from the session scratchpad, not vendored) and Echo's design direction canvas (private artifact). Neither is a repository document. The owner accepted every proposal, including NAV-01 and NAV-02 below. Authority for B1 to B9 was DEV only: no PROD, no financial writes, no new tables or columns. Status: Released to DEV and PROD on 18 December 2026 (package `a005899abc32c105280dad9aa32c5a1297ebf5c9`, PR #475, B1 to B10, tag `R225`); see the PROD promotion record at the end. Owner acceptance is pending.

## Changes
Scope, as accepted:

- NAV-01: neutral translucent bars; the R224 theme colour becomes the tint; the environment is identifiable through the status bar colour and a DEV tag.
- NAV-02: four tabs (Dashboard, Collection, Borrowers, More); the drawer is removed.
- Dashboard leads with collection progress above profit; profit and cash figures carry no individual colours.
- The +50 Late Charge action moves behind a ··· menu.
- Title Case English actions and a matching Thai wording pass.
- Dark appearance follows the system; system font and the iOS type scale; inset grouped lists.
- Payment entry becomes a sheet; reduced-motion handling.

Batches (Archie's plan; one push per verified batch, one branch and pull request; Hosting only, no SQL, service or infrastructure change; commit and CI run added as each lands):

| Batch | Outcome | Codes | Size | Main files | Commit or run |
| --- | --- | --- | --- | --- | --- |
| B1 Accessibility floor and type | Text follows the iPhone text size and an in-app Text Size; system font; one type scale; contrast and naming fixes; lists do not claim empty while loading | A11Y-01, 02, 04; COLOR-03; TYPE-01, 02; FEEDBACK-01, 03 | M | `tokens.css` (new), `text-size.ts` (new), the three stylesheets, `About.tsx`, `CollectionRecords.tsx`, `ReadFailure.tsx` | `5129a168`, corrections `c6e478f5`, `5c2bb419`; verified; CI fix `9c8709bd`; `Development checks` run 49899871402 green |
| B2 Colour tokens and dark | Every colour is a role token; dark follows the system; tint passes in light and dark; Dashboard figures use label colour plus signal roles | COLOR-01, 02, 04, 05; A11Y-03; THEME-UX-18 to 21 (Appearance preview) | L | `tokens.css`, the three stylesheets, `theme-colour.ts`, `About.tsx`, `Dashboard.tsx`, `ManagementAnalytics.tsx`, `offline.html` (dark rule only) | `b4eb1bdc`, CI fix `f6883449`; verified by Chase and Echo; on DEV |
| B3 Navigation and bars | Neutral translucent bars; four tabs with More; no drawer; large titles that collapse; push and back motion; DEV tag; safe areas | NAV-01, 02, 03, 05; MOTION-01; LAYOUT-01 | L | `LiveHeader.tsx`, `MoreView.tsx` (new), `live-main.tsx`, `menu-drawer.ts` (deleted), `workspace-gestures.ts`, `live-style.css`, root `index.html`, `theme-colour.ts` | `9a076982`; on DEV |
| B4 Lists, Dashboard, forms, payment sheet | Inset grouped lists; Dashboard leads with Remaining to Collect; Receive Payment as a sheet with one success moment; +50 behind ···; inline validation | LIST-01, 02; LAYOUT-02; FORM-01 to 04; FEEDBACK-02; payment-flow COPY | L | `Sheet.tsx` and `collection-progress.ts` (new), `CollectionRecords.tsx`, `SelectedCharges.tsx`, `PaymentResult.tsx`, `Dashboard.tsx`, `LoanForm.tsx`, `live-style.css` | `c99acb3c`, CI fix `872c1d74`; on DEV |
| B5 Copy, charts, cash list, iPad width | Title Case and Thai pass; "This Month"; bar lists instead of pies; two-line cash rows on phone; iPad portrait column capped | COPY-01, 02; CHART-01, 02; NAV-04 | M | string literals in `apps/pwa/src`, `chat-text.ts`, `ManagementAnalytics.tsx`, `CashWorkspace.tsx`, `live-style.css` | Pushed; `Development checks` run 50068346291 on `aa4b9d6d` green; verified by Chase and Echo; fixes re-run |
| B6a Owner review of B5, Will's six items | Navigation motion, bar height, Management back, inline stepper, Receive Payment fix, DEV tag removed, reviewer tab remembered | UX-R225-B6-01, 02, 06, 09, 10, 13 | M | `nav-motion.ts` (new), `live-main.tsx`, `live-style.css`, `swipe-back.ts`, `CollectionRecords.tsx`, `LateChargeStepper.tsx`, `About.tsx`, `live/LiveHeader.tsx`, `live/MoreView.tsx`, `chat/chat.css` | `738a2f53`; on DEV (17 December) |
| B6b Echo's remaining UX items | Echo items 03, 04, 11, 08, 07, 05 and two-line charge rows | UX-R225-B6-03, 04, 05, 07, 08, 11 | M | `ActionSheet.tsx`, `quiet-focus.ts`, `sheet-exit.ts` (new), `Sheet.tsx`, `nav-motion.ts`, `live-main.tsx`, `live-style.css`, `tokens.css` | On DEV (17 December) |
| B6c Echo's final UX items | Echo items 12 (including About's repeated "About" heading), 15, 20 and 21 | UX-R225-B6-12, 15, 20, 21 | S | `About.tsx`, `LoanClose.tsx`, `PaymentCorrectionForm.tsx`, `live-main.tsx`, `ActionSheet.tsx` | On DEV (17 December) |
| B7 Liquid Glass | Glass tokens and buttons, floating tab bar, transparent top bar, glass sheets, glass sidebar and rail on wide layouts | Echo's B7 spec, owner scope of 17 December | L | `tokens.css`, `glass.css` (see below), `live-style.css`, `live-main.tsx`, `Sheet.tsx`, `ActionSheet.tsx`, `About.tsx` | On DEV (18 December) |
| B8 Held ideas 1 to 4 and glass follow-ups | "+" add buttons in the top bar on 11 pages, Payments as plain rows, the loan "···" menu with Delete Loan as a red row, Collection search in place with Cancel; IG chat buttons in glass style; desktop header inset sweep; Thai ghost-title fix | UX-R225-B6-16, 17, 18, 19; UX-R225-B8-01 to 06 | M | `HeaderAction.tsx` (new), `ActionSheet.tsx`, `nav-motion.ts`, `live-main.tsx`, `live-style.css`, `tokens.css`, `glass.css` | `3d5a5538`; on DEV (18 December) |
| B9 iOS 26 lists, floating action bars, button clean-up | Shared grouped list style with sticky headers and a Collection swipe-to-Receive pilot; transparent floating form action bars; Edit in the bar and Delete as a bottom row; Cash back swipe fixed; Management pages listed under More | UX-R225-B9-01 to 07 (08 to 10 deferred) | L | `HeaderAction.tsx`, `RecordDeleteRow.tsx`, `field-clearance.ts` (new), `collection-swipe.ts`, `swipe-back.ts`, `live-style.css`, `glass.css`, `live/MoreView.tsx`, `CollectionRecords.tsx`, `live-main.tsx` | `13795a76` (CI fixes `3010c2d4`, `13795a76`); on DEV (18 December); awaiting Will's review |
| B10 Will's nine items | More groups, Cancel on forms, Gross profit naming, Income This Month colours, app icon badge, Active Loans order, Today card redesign (IG profile photos deferred) | UX-R225-B10-01 to 06 (07 to 12 deferred) | L | `dashboard.mjs` (service), `Test-TodayCollected.sql` (new), `dashboard-colours.ts`, `app-badge.ts` (new), `live/MoreView.tsx`, `Dashboard.tsx`, `swipe-back.ts`, the form components, `live-style.css` | On DEV (18 December); awaiting Will's review |

Never changed in any batch: command payloads and request ids, idempotency and the offline queue, command-access gating, the review step before payment, the R224 preference save, `sw.js` behaviour, money and status calculation, the five collection status names.

Key decisions:

- Token layer: one `tokens.css` holds type, colour roles, radius, spacing and motion; dark under `prefers-color-scheme`; no in-app light or dark switch.
- Tint: `deriveTheme` stays pure and returns light and dark sets; text grade 4.5:1, UI grade 3:1; environment defaults precomputed and unit-tested.
- Text scaling: `-apple-system-body` on iOS only, plus a per-device Text Size setting (Default, Large, Larger, Largest; local storage); the zoom lock stays.
- Wide layouts: tab bar up to 1050 px, sidebar from 1051 px with no More view; iPad portrait keeps the tab bar.
- Tabs: at most five (Dashboard, Collection, Borrowers, Chat or Review if enabled, More). Changed by the owner on 17 December 2026 (see below): a reviewer who also has Chat gets Review as the tab and Chat moves into More; this reverses the plan's first rule, that Review goes into More.
- Payment sheet: a modal dialog around the unchanged `SelectedCharges`; Cancel routes to the existing leave handling; no backdrop or swipe dismissal; no dialog from 1051 px.
- One success moment: the sheet result replaces the "Payment received" banner, which stays for payments made outside the sheet.
- Dashboard progress: client-side from `/api/collection`; "of ฿X" is omitted because collected plus remaining is not the amount due.
- Environment identity: `theme-color` and manifest colours unchanged (orange DEV, pink PROD) plus a DEV tag; fallback is to paint the top inset.
- `offline.html`: only a dark rule is added; the two strings the PROD build replaces stay byte-identical.
- Copy: Title Case for buttons, tabs and titles; sentence case elsewhere; Thai has no case change, one term per action, every English change paired.

Test churn: about 45 of 77 e2e spec files touched (B3 about 25, B4 about 18, B5 about 16 case-only, B1 about 4, B2 about 2), mostly through one shared helper (`live-controls.ts`) or one locator line; six new specs and four new or extended unit files; no screenshot tests, no fixture rewrite.

Risks: the payment sheet (modal makes the page inert; one mount point, request-count test, line review of command-path diffs); installed-iPhone behaviour (text size, safe areas, status bar, blur cost) cannot be proved here and has designed fallbacks; the 975-occurrence colour migration; drawer removal orphaning controls; Thai wrapping confirmed only on the owner's phone; each DEV deploy offers phones an app update. B5 is separable; B3 and B4 are not.

DEV deploy cadence: three Hosting deploys, each from a green pull request run: after B2, after B4 and after B5. B1 and B3 are not deployed alone. After B4, Chase runs one bounded DEV smoke with the test account under the write guard and posts no payment. Owner device check (status bar, DEV tag, text size, safe area, Thai wrapping) after B3 and at the end.

Team and models: Archie (plan), Byte (implementation), Chase (verification), Echo (UX review), Forge (DEV deploy), Dewey (records). Echo runs on Fable 5.2 at medium effort at the owner's explicit choice for this work; the model mapping's default is Opus 5.5.

## Checks
| Command | Result |
| --- | --- |
| B1 Byte at `5129a168`: lint, typecheck, `npm test` | Pass; 1607 pass, 0 fail, 1 skipped |
| B1 Byte at `5129a168`: 20 specs, mobile-chromium; 7 specs, desktop-chromium | 284 passed, 7 skipped; 129 passed, 1 skipped |
| B1 Chase at `5129a168`: phase5-borrower and back-consumers (WebKit); tablet WebKit; bar and sidebar fit | 141 pass, 1 skipped; 12 pass, 6 skipped by design; no overflow |
| B1 Byte at `c6e478f5`: lint, typecheck, `npm test` | Pass; 1607 pass, 0 fail, 1 skipped |
| B1 Byte at `c6e478f5`: 17 specs mobile-chromium; text-scale mobile-webkit (incl. new Borrowers failure test); R182 `--repeat-each=12` | 361 passed, 7 skipped; 4 passed; 12 of 12 |
| B1 Chase at `c6e478f5`: diff review; full sidebar at Default and Largest, English and Thai, desktop 1280, tablet landscape, mobile-webkit | Pass; no overflow except the Thai "Saved changes" badge (6 to 7 px, same on base); found the Amount received collapse (33 px at Larger), fixed in the next commit |
| B1 Byte at `5c2bb419`: lint, typecheck; 8 payment specs mobile-chromium; receiving-ux and w5-ux mobile-webkit | Pass; 96 passed, 1 skipped; 20 passed, 1 skipped; new regression test in `receiving-ux-independent.spec.ts`; input widths 220, 253, 286, 330 px |
| B1 Echo review (iPhone, iPad landscape, desktop) | Findings UX-R225-B1-01 to 11; all fixed in B1 except 07 and 11, deferred to B4 |
| `npm run check:docs` | Pass, 0 failures, 0 warnings (with the B1 records) |
| `Development checks` on the pull request | Pending; it is the broad run |

B1 summary: system font stack; eleven `--type-*` tokens for every font size (a unit test rejects px, rem and em); iOS root `-apple-system-body`, other roots 106.25% (17 px); per-device Text size (Default, Large, Larger, Largest = 1 to 1.5x, `mw-credit:text-size`, applied before render) in About › Appearance, also signed out; large titles and sidebar labels capped at 1.3x, tab-bar labels fixed at 12 px (11 px at 360 px or less); `.recovery-closed` #5f5f64; Values disclosure 44 px; "Copy request reference" name; Cash holder fallback "Unavailable"; placeholder rows until the first answer on seven lists (kept while a fresh read follows an empty saved answer on Collection, Loans and Payments, Expenses); Borrowers first-read failure state "Couldn't load borrowers" with Try Again; Auto-assign on one line and a static allocation summary at Larger and Largest; Amount received label on its own row, input at least 8rem at every size; iPhone hint only where `-apple-system-body` applies; Collection legend above placeholders. Size deviations from the plan: 18 to 17, 24 to 22, 35 to 50 to 34, 14 to 15. Deferred to B4: UX-R225-B1-07 (Text size as a segmented control) and B1-11 (Dashboard subsection headings at title3).

B1 CI fix (commit `9c8709bd`): `system-ui` resolves to DejaVu Sans on the CI Chromium, which made the payment-command and list-return specs fail. The font stack no longer lists `system-ui`, and the R209 spec got route cleanup. `Development checks` run 49899871402 is green.

B2 summary (COLOR-01, 02, 04, 05; A11Y-03): colour roles move into `tokens.css`; dark follows `prefers-color-scheme` and `prefers-contrast` is supported; `deriveTheme` returns light and dark tint values and the DEV and PROD defaults are precomputed; the About preview shows contrast. New tests: `tests/unit/colour-tokens.test.mjs` and `tests/e2e/dark-appearance-independent.spec.ts`; `tests/unit/theme-colour.test.mjs` is rewritten; twelve e2e specs had colour expectations updated. Deviations from the plan: primary buttons use the tint fill (orange with dark text in DEV, pink with white in PROD); links use the tint; Partially Paid amber is #a05000 in light and #ffb340 in dark; the warning colour stays #8a4b00; some small neutral shifts. THEME-UX-19 to 21 are deferred (to B5) because `preference-save.ts` is on the must-not-change list.

B2 checks (Byte, working tree; commit to be added):

| Command | Result |
| --- | --- |
| lint | Clean for B2; one warning and one info in untouched files (`tests/integration/agent-receipt-pay-forward-independent.test.mjs`, `tests/unit/offline-dataset-delta.test.mjs`) |
| typecheck | Pass |
| `npm test` | 1613 tests, 1612 pass, 0 fail, 1 skipped |
| Focused e2e, mobile-chromium, 19 colour-sensitive and affected files | 275 passed, 7 skipped; one switch-track colour failure fixed, re-run 20 passed, 1 skipped |
| `dark-appearance-independent` on mobile-chromium and desktop-chromium, `--repeat-each=2`; mobile-webkit | 16 passed; 4 passed |
| `review-independent.spec.ts:213` | Failed once at line 224 ("min left"), then 3 of 3 passed; looks timing-related, Chase is checking |

Chase's B2 verdict: pass with notes.

- Must-not-change: `git diff` over `preference-save.ts`, `sw.js`, `vite.config.ts` and `services/` is empty.
- `offline.html`: only a dark media rule was appended; the four PROD replacement strings are each present once; `production-build-environment.test.mjs` passes 9 of 9.
- Contrast computed from `tokens.css` and `deriveTheme`: every role passes in both appearances except dark tertiary on #2c2c2e (4.27) and the DEV dark tint on its soft background (4.40); Byte is fixing both.
- Dark scans on mobile-webkit (Borrowers, Expenses, Referrers, Payments, Upcoming, Cash, Management and Analytics, About, Review, about 20 harness screens) and Chat on Chromium: no defects.
- R215 "mine" repeated 10 times on mobile-chromium and mobile-webkit: 20 of 20; the earlier `review-independent` flake did not reproduce and B2 is not implicated.
- CI-like fonts on chromium: 114 passed.

Echo's B2 verdict: no accessibility blockers; deviations (a) to (f) accepted. Fixed in B2: UX-R225-B2-01 (field borders use `--control-edge`), -02 (dark warning has its own colour, distinct from Partially Paid; Analytics action buttons no longer amber), -03 (Auto-assign border uses the tint), -04 (switch thumb white in both appearances), -05 (dark tint-soft mix lowered; test grid adds tint on tint-soft), -06 (lighter dark tertiary label).

Deferred: B2-07 to B4 (status colour moves to the label or a dot, not the whole name and amount, because the tint is close to the status colours); B2-08 to B3 (PROD tab highlight); B2-09 to B4 (dark radio and checkbox edges); B2-10 to B4 (overdue light at 4.06); B2-11 to B5 (disabled Recalculate label in dark); THEME-UX-19 to 21 to B5, which needs an owner decision on touching `preference-save.ts`.

B3 summary (Byte): 

- NAV-01: neutral translucent bars, opaque under `prefers-contrast`; the tint marks only the selected tab, buttons, links and icons. Retired variables: `--theme-section-fill`, `--theme-group-fill`, `--theme-strip-separator`, `--theme-fill`, `--theme-on-fill`, the header fill and the `--accent` aliases. `theme-color`, the manifest and `usePwa.ts` are unchanged. UX-R225-B2-08 is resolved.
- NAV-02: tabs are Dashboard, Collection, Borrowers and More, plus Chat or Review, at most five. `MoreView.tsx` is new. The drawer (`menu-drawer.ts`) and its edge-open gesture are removed; pull-to-refresh stays. Drawer controls moved to More and to a new `.card-account-controls` block on the signed-out, blocked, denied, offline, startup, update-waiting and Connecting cards.
- NAV-03: large titles collapse into the bar (an IntersectionObserver); record names go in the bar for Borrower, Collection borrower, Loan and Referrer; search sits under the large title.
- NAV-05 and LAYOUT-01: DEV tag; `viewport-fit=cover` and safe areas.
- MOTION-01: a 0.42 s slide when opening or leaving a More page; a 0.2 s fade with reduced motion; tab switches do not animate. About hint text, with Thai.
- Deviations: the drill-down slide is not animated; the root left-swipe that expanded the collapsed sidebar is gone (the Expand button remains); the `chooseLanguage` test helper does a 1440 px round trip; the Connecting card gains account controls.
- Tests: new `more-tab-independent.spec.ts` and an `openDestination` helper in `live-controls.ts`; 26 specs rerouted; the topbar-fill assertions rewritten to the new contract; `review-pwa` and `theme-colour` unit tests updated.

B3 checks (Byte, working tree):

| Command | Result |
| --- | --- |
| tsc, lint | Pass; lint clean for B3 |
| `npm test` | 1616 pass, 0 fail, 1 skipped |
| WebKit focused, 2 workers | 382 passed, 3 failed: `payment-command:315` also fails locally at B2 although CI was green; `back-consumers:225` passed 3 of 3 alone; LRP-BOR-2 flaky |
| desktop-chromium | 31 passed |

Chase's B3 verdict: pass with notes.

- State inventory, old drawer against new More, on mobile-webkit for ready, error, signed out, access denied and expired: no control was lost. Connecting, startup, install and update were checked by reading the code and through `more-tab-independent`.
- `visibleRoutes` gives at most five tabs with exactly one `aria-current` (code and unit tests).
- Back and sign-out specs: mobile-webkit 18 passed, 5 skipped; mobile-chromium 17 passed, 1 skipped.
- Must-not-change diff empty; the search handlers are identical.
- `more-tab-independent` on the three WebKit projects at 4 workers with CI fonts: 18 passed, 3 skipped; Chromium 13 passed, 1 skipped.
- Language real taps work through More; a second toggle is blocked by the fixture's unsent preference save, and the old build behaves the same way.
- LRP-BOR-2 on tablet portrait: 2 of 44 on B3 against 0 of 56 on base (scrollY 4); Byte is fixing it.
- Not run: offline state in isolation, `payment-command:315` on WebKit, anything on an installed iPhone (safe areas, status bar, collapse).

Echo's B3 verdict: the bars, tabs, More, large titles, DEV tag and Thai fit all pass. Fixed in B3: UX-R225-B3-01 (scroll resets when a page is pushed from More), -02 (sticky tab hover fill), -04 (bar title capped and kept to one line at Largest), -05 (chevrons on More rows). Deferred: B3-03 to B4 (the More controls card becomes list rows); B3-06 to B4 (Management becomes its own screen); B3-07 to B5 (logo on top-level screens only); B3-08 to B5 (More tab glyph); B3-09 to B5 (selected sidebar item uses the tint); B3-10 to B5 (More capped at about 560 px on iPad portrait); B3-11 to B5 (records get the push slide). Echo did not review the Chat-plus-Review "More, N to do" case, Increase Contrast, reduced motion, or the install and update rows.

B3 fixes as built:

- B3-01: a page opened from a scrolled More starts at the top, and Back returns More to its scroll position, recorded at the tap.
- B3-02: the tab-bar hover fill is removed entirely, so mouse users do not lose contrast in dark either.
- B3-04: two new capped tokens, `--type-bar-title` (17 px) and `--type-bar-status` (13 px); up to 1050 px the bar title stays on one line with an ellipsis, replacing the old two-line phone title.
- B3-05: More rows end in a chevron in secondary label colour.
- LRP-BOR-2: the cause was in the app. On phones and tablets the list and detail panels' scroll-margin was header + 8 px while the main top padding is 12 px, which left the window 4 px down; both are now header + 12 px.

Tests: `more-tab-independent` gains scroll reset and restore, the chevron, no hover fill, and the bar title at scale 1.5; the `type-tokens` unit test is updated.

B3 re-run after the fixes (Byte):

| Command | Result |
| --- | --- |
| lint | Same two findings in untouched files |
| tsc | Pass |
| `npm test` | 1616 pass, 0 fail, 1 skipped |
| `more-tab`, `header-back`, `list-return`, mobile-webkit and tablet-webkit-portrait, CI fonts | 100 passed, 14 skipped |
| LRP-BOR-2, tablet portrait | 20 of 20 |
| desktop-chromium sidebar (`more-tab`, `w5-ux`, `responsive-gaps`, `foundation`, `header-back`) | 32 passed, 3 skipped |

The B3 commit hash goes in at the next push or at closure.

B4 summary (Byte):

- Codes: LIST-01, LIST-02, LAYOUT-02, FORM-01 to 04, FEEDBACK-02, and the payment-flow COPY (decision 14 verbs, in English and Thai). New files: `Sheet.tsx` and `collection-progress.ts`.
- Dashboard: Remaining to Collect leads; the figure is computed client-side from `/api/collection` and follows `nextCursor`; there is no "of ฿X" line.
- Folded-in deferrals: B2-07 (status colour on the label), B2-09, B2-10 (overdue light #e5605a), B3-03 (More rows), B3-06 (Management screen), B1-07 (segmented Text Size), B1-11 (title3 headings).
- `read-cache.ts`: the new "quiet" read is no-save, so the Dashboard figure cannot overwrite the Collection board's cache entry.
- Deviations: "Payment details" opens the posted details; no chevrons on chat-column rows; the page behind the sheet is inert, so a waiting notification is delayed; browser Back is not intercepted; widening to 1051 px or more turns the sheet into the pane; Done sits in the body; Sync now and Review saved stay in the Sign Out group; other deletes are not moved; the KPIs heading stays until B5.
- Tests: new `collection-progress.test.mjs`, `payment-sheet-independent.spec.ts` and `live-controls.ts` helpers; 18 specs updated; Confirm Payment locators are now case-insensitive.

B4 checks (Byte, working tree):

| Command | Result |
| --- | --- |
| lint, typecheck | Pass |
| `npm test` | 1622 pass, 0 fail |
| Focused specs, three projects, after fixes | Pass |
| Failures also present at baseline | `payment-command:317` (locally, WebKit) and `list-return:300` (desktop) |
| Three intermittent failures | Passed on re-run |

Chase's B4 verdict: pass with notes; no money or command defect.

- `SelectedCharges`, `CollectionRecords` and `LateChargeStepper` change presentation only; `confirm`, `confirmOnce`, `requestId`, allocation, auto-assign, plan, review, draft restore and the queue are untouched. The five logic specs have no diff.
- `payment-offline-sdk` lost one phone assertion (the header refresh with "Your edits are kept"); it is being restored or explained.
- `payment-sheet-independent`: 12 passed, 6 skipped on three WebKit projects; 7 passed, 5 skipped on two Chromium projects. Adversarial cases each sent one command: double click, Escape during the in-flight request, reopen after Done, and a resize across 1051 px mid-Review.
- The `PaymentResult` crash is fixture-only; real `result.mjs` shapes render. There is a latent lack of shape checks and an error boundary that also existed before B4; it is being guarded.
- `read-cache` quiet read: checked in code (every change is gated; keys and owner and environment scope unchanged); not confirmed at run time because the fixture writes no cache.
- 8 money and cache specs on mobile-webkit: 119 passed, 2 skipped; 4 unit files: 29 passed.
- `collection-progress` uses exact BigInt sums, follows cursors and shows Unavailable for null. Dashboard Remaining equals the board total in the fixture (฿2,070). Note: "collected today" (฿600) sums every group, while the board's headings show only Fully Paid collected (฿400).
- Status colour sits on the label only; the five names are unchanged.
- Finding: a post that completes after Done lost the banner; being fixed.
- Not verified: device Back, installed-iPhone sheet safe areas, dark mode on the new Dashboard lead and sheet.

Echo's B4 verdict: matches the canvas, no blockers; deviations accepted (the Sign Out group with a new order). Fixing in B4: B4-01 (focus and `role=status` at Review and Saved), -02 (the ··· menu under the tab bar), -03 (queued titled "Saved on This Device"), -04 (Done last), -05 (Sign Out last), -06 (Management large title), -07 (Receive Payment on one line), -08 (sync count as a trailing value). Deferred to B5: B4-09 (sheet bar buttons capped at Largest), -10 (Review drops Edit; Confirm full width), -11 (44 px language buttons in More), -12 (loan form flags all fields in its own wording; New Loan bar title), -13 (initial focus not on Cancel). Not reviewed: chat-column rows, Expenses and Referrers lists, the receipt picker, the posted state in dark and Thai, device-only feel.

B4 fixes as built:

- Echo B4-01: focus moves to the heading at each step and the saved block has `role=status`. B4-02: the ··· menu opens above the button when there is no room. B4-03: the queued state is titled "Saved on This Device" (Thai: บันทึกไว้ในอุปกรณ์แล้ว) and "Will sync when connected" (จะซิงค์เมื่อเชื่อมต่อ) sits above Done. B4-04: Done comes last and the timestamp is labelled "Recorded:" (บันทึกเมื่อ). B4-05: More reads Sync now, Review saved changes, Sign Out (sidebar and status card unchanged). B4-06: Management is the large title. B4-07: the Receive Payment pill stays on one line. B4-08: the sync count is a trailing value.
- Chase 9: `PaymentResult` shape-checks its data; a malformed 200 shows "Current details could not be loaded"; the sheet fixture has a full-shape `/result` route; new tests cover both cases.
- Chase 10: a queued payment that posts after Done shows the banner again, through a listener on its sync outcome; posting, queue and reconcile code are unchanged.
- Chase 11: the `payment-offline-sdk` reconnect coverage is restored on phones and tablets (close the sheet, refresh, reopen, notes kept).
- Tests: new `paymentQueued` helper; `more-tab` checks the Management title and that Sign Out is last; `receipt-recognition-timing` now expects 3 focus calls.

B4 re-run after the fixes (Byte):

| Command | Result |
| --- | --- |
| lint | Pass, two existing warnings |
| typecheck | Pass |
| `npm test` | 1622 pass, 0 fail |
| WebKit, both projects | All pass except `payment-command:321`, which also fails at the branch tip on local WebKit and is green in CI |
| desktop-chromium | 47 passed, 5 skipped |

Chase's quick check of findings 9 and 10 on mobile-webkit: pass. One banner when a held POST completes after Done, none for a rejected result; posting, queue and reconciliation code unchanged; PaymentResult renders the real present, changed and missing shapes and shows "Current details could not be loaded" for a malformed body. Chase noted the post-Done listener survived sign-out; it is now owner-bound (`posted-announcements.ts`): armed per owner's offline repository and dropped on a final outcome, sign-out or owner change. A new `payment-sheet-independent` case (queue, Done, different owner signs in, first request posts: no banner) fails with the drop disabled. Rerun: lint pass (two existing warnings), typecheck pass, `npm test` 1622/0, `payment-sheet-independent` on mobile-webkit 8 passed, 1 skipped. The B4 commit hash goes in at the next push or at closure.

B5 summary (Byte):

- Wording (COPY-01, 02): a Title Case pass on about 290 strings, each with a Thai pair; "This Month", "Last 30 Days" and "Key Figures" (ตัวเลขสำคัญ) replace KPIs; figure labels are sentence case, for example "Total cash pool".
- Charts (CHART-01, 02): Analytics bar lists use the new `bar-share.ts` with a lead sentence; incomplete totals fall back to amounts; the Values disclosure is gone for those lists, while line and bar charts keep theirs.
- Cash and NAV-04: cash rows take two lines on phones (presentation only); the iPad portrait column is capped at 700 px and More at 560 px.
- Folded-in deferrals: B2-11, B3-07, B3-08, B3-09, B4-09, B4-10, B4-11, B4-12, B4-13.
- THEME-UX-19, 20, 21 (carried from R224): `preference-save.ts` has a 13-line, message-only diff.
- Test harness fix: `collection-read` gets a versioned preference answer for the R208 race.
- Deviations: B3-11 (record slide) is deferred (decision below); the R208 reopen flake at line 347 was not investigated (0 in 45 runs); icon-button names are Title-Cased too; the saved-changes status row stays sentence case; bar rows take two lines and use the pager.
- Tests: new `bar-share.test.mjs`; 52 specs updated; an `editPayment` helper is added.

UX-R225-B3-11 deferred (Archie). Push/back slide applies to More pages only. Records open through staged component state in more than a dozen places, with scroll and list-return effects, and Back is registered in 36 components, so there is no single point to wrap without changing list-return behaviour. Decision 12 of the plan is narrowed accordingly. A later release can do it by first routing record open and close through one navigation helper (phone layouts only), then adding the transition there. For the owner's DEV review: a record still opens without a slide.

B5 checks (Byte, working tree):

| Command | Result |
| --- | --- |
| lint, typecheck | Pass |
| `npm test` | 1626 pass, 0 fail, 1 skipped |
| Focused specs, three projects, after fixes | Pass, apart from `payment-command:321`, which fails at baseline |
| R208 repeated | 45 of 45 |

Chase's B5 verdict: pass with notes.

- `preference-save.ts` changes the message and the error flag only; command build, `expectedVersion`, `savePending`, sync, retry and the mirror are unchanged. In the browser the interim copy appears with `role=status`, in English and Thai, Custom hides the saved text, and the failure path uses `role=alert` and `is-error` (V169).
- Wording diff: 193 removed literals checked against every comparison (only 'New chat' is still compared, and only its display string changed); no command field, enum, path or storage key changed; the five statuses are untouched; 855 `t()` pairs all have Thai; 48 aria-labels changed, all case-only; `offline.html` and `sw.js` have no diff.
- `bar-share`: display-only float shares at 0.1% (they may not sum to exactly 100%); the incomplete or non-positive fallback is covered by 4 of 4 unit tests; values match the old Values table, minus the "Other borrowers" aggregate; the P6 T8 analytics spec passes.
- `payment-sheet` passes 16, 2 skipped on mobile-webkit and tablet portrait; LoanForm 5 of 5 with the payload unchanged; cash rows show no overflow at 440, 820 or 1180 px (Chromium).
- Not verified: dark appearance of the bar list and cash rows, and a real iPhone.

Echo's B5 verdict: no blockers. Fixed in B5: B5-01, 02 (remaining Title Case headings and buttons; "Active Loans"); B5-03 (field and column labels to sentence case); B5-04, 05, 06 (one Thai term per concept; the owner may change สินเชื่อ, เงินกองกลาง, เงินต้นคงค้าง, ที่คาดการณ์, รายการเรียกเก็บล่วงหน้า, กลับไปที่ …, รายการรับชำระ; Byte will send the full list); B5-07 (cash rows titled by counterparty, whole row tappable); B5-08 (duplicate Analytics heading removed); B5-09 (expense sign and colour follow Cash); B5-10 (theme status under the heading); B5-11 ("Colour saved."); B5-12 (iPad More title aligned); B5-13 (sidebar collapse button fixed); B5-14 (cash-holder toggle named); B5-15 (grey boxed section headers become plain group headings); B5-16, part (app chevrons on Cash disclosures). Left for owner feedback: boxed allocation rows in the payment sheet, the native date plus formatted date, and the record slide (B3-11, deferred). Echo did not review: dark in Thai, iPad and desktop dark, English Largest, iPad landscape, the queued path, Payment Details, real data, and device-only items.

B5 review fixes as built (Byte): Title Case headings and button names; sentence case field, figure and column labels; "Open loans" became "Active Loans". Cash rows show labels instead of raw server codes (`cashTransactionLabel`, new in `cash-view.ts`): title "Payment · Nok", the whole row tappable, with a chevron ("Payment details" is not a real server code, so it shows as sent). Theme, layout and LoanForm items are fixed as Echo listed, including "Colour saved." and "Fill in this field." as the LoanForm fallback. B5-09: no code change; Cash sends the expense amount negative and Analytics positive (V132 lines 1090 and 1146), and each screen shows it correctly with real data (Echo's harness fed -2400 to both).

Thai terms changed: loan สัญญา/เงินกู้ to สินเชื่อ (the rollover's ต่อสัญญา stays), New Loan สินเชื่อใหม่, loan date วันที่กู้, Active Loans สินเชื่อที่ใช้งาน; cash pool เงินกองกลางรวม, เงินกองกลางที่พร้อมใช้, เงินกองกลางสูงสุด 30 วันล่าสุด (Analytics' เงินทุนสูงสุด treated as the same pool), เงินสมทบกองกลาง, "เงินกองกลางไม่พอ…"; outstanding principal เงินต้นคงค้าง; Expected ที่คาดการณ์; Upcoming charges รายการเรียกเก็บล่วงหน้า; Payments page รายการรับชำระ (Receive Payment stays รับชำระ); Back labels กลับไปที่ …; Payment Details รายละเอียดรับชำระ; borrower lists ผู้กู้ที่มีสินเชื่อ and ผู้กู้ที่ไม่มีสินเชื่อ; Recent Payments การรับชำระล่าสุด. Cash row labels: รับชำระ, จ่ายสินเชื่อ, ค่าใช้จ่ายธุรกิจ, ค่าแนะนำ, จ่ายค่าแนะนำ, ชำระให้หุ้นส่วน, โอนระหว่างบัญชี, โอนเงินสด, คืนค่าใช้จ่าย, ยอดยกมา, ปรับปรุงยอด, รายการอื่น. New strings: บันทึกสีแล้ว, แสดงบัญชีของ, กรอกช่องนี้, รับชำระแล้ววันนี้ · N%, รวมเงินที่ได้คืนจากยอดค้างชำระ ฿Y, ได้คืนจากยอดค้างชำระ.

Owner additions to B5 (Will, through the other session, 17 December 2026):

1. Remaining to Collect Today (`collection-progress.ts`): remaining counts Not Paid and Partially Paid only; collected counts every status; today's dues are what was collected from Not Paid, Partially Paid and Fully Paid, plus remaining; progress = collected divided by dues, with no 100% cap (shown as a whole percent, rounded down, so 100% appears only when everything due today is in). Above 100% the bar fills, a 2 px tick marks 100%, a lighter recovery segment follows (`--positive-recovery`: light #3a8a52, 3.41:1 on the track; dark #a8e6b8, 7.93:1) and a line reads "Includes ฿Y recovered from overdue". When nothing is due but overdue money came in, there is no bar or percent, only "Recovered from overdue". A missing total in any status used makes the figure Unavailable. Caveat: Fully Paid collections can include an overdue borrower's catch-up payment or money paid in advance; separating them needs an API change, which is out of scope.
2. Colour regressions found by Echo (R224 compared with B4) are restored: Dashboard profit figures (green above zero, red below, label colour at zero), status count numbers in their status colour, the Collection row name and remaining amount in the status colour as in R224 (฿0 stays in the label colour), and Collected today green. The neutral bars and section strips stay as intended. Every text colour reaches 4.5:1 in light and dark.
3. Swipe-back from More destinations (a B3 regression: the scope included `view`, so frames reset on More to destination). The scope is now `moreStack?'more-stack':reviewVisit?'review':view`, with a Review visit counted as part of the More stack when Review is not a bottom tab; Byte changed Archie's exact expression because it broke `review-independent:180`. New spec `more-swipe-back-independent.spec.ts`. Wide layouts are unchanged. Chase's earlier More to Cash crashes were fixture-only (his fixture lacked `accounts` and `dashboard`). One unexplained log line, "Multiple elements found with view-transition-name: workspace", appeared with the stub fixture on More to Cash; not investigated and may predate this change.
4. Swipe down to close the Receive Payment sheet (`Sheet.tsx`): touch, one finger, modal sheet only; it starts on the bar or in the body when scrolled to the top, and leaves fields, selects, sliders and sideways scrollers alone. At 35% of the sheet height, or fast after 60 px, it clicks Cancel so Cancel's guards run; otherwise it springs back (no animation with reduced motion). A grabber shows under 768 px and takes no height. On the Review step the swipe goes back to entry, as Escape does. The edge swipe stays blocked on the modal. Test limits: the sending state could not be held in a test (Cancel is disabled directly), and Cancel has no draft confirm today, so the guard test injects its own.

Owner change (Will, 17 December 2026, through the other session), reversing the plan's tab decision for reviewers: a reviewer who also has Chat gets Review as the fourth bottom tab with the Review count on that tab, Chat becomes the first row in More and shows "Back to More", and a record opened from a chat card shows "Back to Chat"; non-reviewers keep the Chat tab; the desktop sidebar is unchanged. Unchanged: B3's other tab rules.

Product fix in `swipe-back.ts`: a completed back swipe now navigates without a second view-transition. The second transition aborted with an uncaught error because of duplicate transition names, which affected every back swipe to More added in B5.

CI on `edc6bf1b` (run 50056942824) had failing jobs, handled as follows: `collection-chat-summary:467` at 390 px had only 4 px spare, fixed in the product (the name's max-width at 480 px or less is now 100% minus 124 px); `unified-receiving:39` was a test race during the 420 ms sheet rise (it predates B5, 1 in 18 failures on `872c1d74`), and the test now waits for two consecutive equal reads; `more-tab:158` was flaky, and the test now waits for the full list; `back-consumers:347` was flaky and not caused by B5, and `openReceiptCase` now waits for the harness.

Byte's checks for these changes: `npm test` 1634 tests, 1633 passed, 0 failed; typecheck pass; lint unchanged; review, chat, more-tab and more-swipe-back on mobile-webkit and mobile-chromium 67 passed, 37 skipped; the new reviewer Chat-from-More test 3 of 3 on chromium; header-back 20 passed, 2 skipped. Repeat runs: chat-summary :467 5 of 5, unified-receiving 30 of 30 on each chromium project, more-tab:158 10 of 10, typography 12 of 12.

Chase's targeted check of the swipe and navigation change: pass, no defects. Runs on mobile-webkit and mobile-chromium, on the uncommitted tree on edc6bf1b:
- More-tab, back-consumers, more-swipe-back, header-back and review specs: 160 passed, 6 skipped. Collection-chat-summary and borrower-chat-button: 36 passed, 2 skipped.
- Chase's probe, Safari edge and standalone: all 8 More destinations swipe back to More. A completed swipe starts no view transition, and tapping Back still starts one. A cancelled swipe springs back. No page error, console error or unhandled rejection.
- The Review tab rule and the unchanged sidebar order are confirmed.
- Not verified: the original InvalidStateError was not reproduced on the old build, only shown absent now; real iOS gestures; wide layouts; Notifications reached from More.

B5 re-run after the fixes and additions (Byte, 2 workers, CI fonts):

| Command | Result |
| --- | --- |
| lint | Clean; one warning and one info in two untouched test files |
| typecheck | Pass |
| `npm test` | 1633 pass, 0 fail, 1 skipped |
| 59 wording-affected specs, tablet-webkit-portrait (earlier tree) | 515 passed, 4 failed; 3 passed alone (`pay-forward:79`, `payment-command:40`, `upcoming-read:75`); `payment-command:321` fails at baseline |
| 15 focused specs, mobile-webkit | 157 passed, 3 failed; two fixed, the third passed alone; final re-run 23 passed |
| Same 15 plus `phase5-final-ui`, desktop-chromium | 190 passed, 4 failed; one expectation updated to the new colour, then all passed alone |
| 7 swipe and back specs plus the 3 earlier failures, tablet-webkit-portrait | 85 passed; the one failure fixed; swipe-down specs pass on tablet and mobile |
| Thai Largest Cash rows (one-off spec, deleted) | No row overlaps the one above |

Chase's verdict on the additions: pass, with one finding (M1), now fixed.

- M1: the over-100% note showed collected minus dues instead of the actual overdue recovery. Fixed: a new `recovered` value (Overdue plus Long Overdue collected) is shown whenever it is above zero.
- L1: the bar width now rounds down, like the text (fixed). L2: a huge-fraction case gives an unrealistic percentage (accepted). L3: the recovery tone against `--positive` is about 1.5:1 (accepted: the 2 px tick separates the two, and the tone is at least 3:1 against the track). L4: the language save message is still a plain status, consistent with THEME-UX-19.
- The swipe-back probe passed 8 of 8 at the Safari edge and 8 of 8 standalone; `more-swipe-back` passed 6 of 6 on mobile and tablet; review, header-back and list-return: 48 pass, 7 skipped (cause not checked).
- `payment-sheet`: 27 pass, 2 skipped, and one flake at line 56 that did not recur (4 of 4 with repeat-each); 8 adversarial sheet probes, all as designed.
- `preference-save.ts` was read line by line and is message-only.
- The "Multiple view-transition-name" message is a by-product of the stub fixture's crash, not B5: there is one `<main>` in R224, in `872c1d74` and in the working tree.
- Not verified: real iPhone gestures, Notifications as a More destination, Review as a bottom tab with a visit swipe, layouts of 1051 px and wider, and a rendered dark-mode Dashboard.

Echo's verdict on the additions: pass. All three lead-card states, all four colour restorations and the grabber were checked in light and dark, in English and Thai. UX-R225-B5-17 (the sheet title showed a focus ring) is fixed; the "Payment Saved" title is left as it is.

Byte's final fixes: unit tests 18 pass, 0 fail; typecheck pass; lint clean on the touched files; `payment-sheet-independent` on mobile-webkit 14 pass, 1 skipped.

The B5 commit hash: 28d92416.

B5 CI fix (run 50052041753: 14 of 16 jobs passed; e2e shards 2 and 3 failed). Only the test files changed; the app is unchanged:
- `more-swipe-back-independent` on mobile-chromium: the test swiped during the 420 ms More push animation, when Chromium sends touches to `<html>`. The swipe helper now waits for `data-nav-motion` to clear. After the animation, a real touch swipes back in Chromium too. A swipe started mid-push is ignored, as on iOS.
- `refresh-hold-independent:51` on desktop-chromium: the B5 test edit parked the mouse on the column legend over the rows, and a mouse resting on a row holds the update by design. The test now moves the mouse clear of the list; the hold code is unchanged.
- `payment-sheet-independent:240` (flaky): after the owner switch, the test waits up to 20 s for the tab bar.
- `unified-receiving-independent:39` at 390 px (flaky) also fails on 872c1d74, so it predates B5 (known variance); no change.
- Byte's reruns (CI fonts, no retries): `more-swipe-back` 6/6 passed on each of mobile-chromium, mobile-webkit and tablet-webkit-portrait (two runs each); `payment-sheet` 14 passed and 1 skipped; `refresh-hold` plus `unified-receiving` 26 passed and 1 failed (the known flake).

B2 fixes as built:

- B2-01: field and select borders use `--control-edge`.
- B2-02: dark `--warning` is #ffd60a (soft #403a1b, edge #827015); Partially Paid stays #ffb340 (dark) and #a05000 (light); the light warning stays #8a4b00; the Analytics action buttons use the tint on tint-soft.
- B2-03: the Auto-assign border uses the tint.
- B2-04: the switch thumb is white.
- B2-05: the dark tint-soft mix is 10% (DEV dark soft #30251c, 4.83:1; PROD #2f1c25). `deriveTheme` now steps the tint until it also reads on its own soft background, so a custom #2e7d32 becomes #29712d in light; the DEV and PROD tints are unchanged.
- B2-06: dark `--label-tertiary` is #9a9aa0 (4.98:1).

Test updates: the `theme-colour` grid adds "tint on soft" in both appearances; `colour-tokens` adds dark-role checks and checks that field borders use `--control-edge`.

B2 re-run after the fixes (Byte):

| Command | Result |
| --- | --- |
| lint | Clean for B2 |
| typecheck | Pass |
| `npm test` | 1616 tests, 1615 pass, 0 fail, 1 skipped |
| 19 focused specs, mobile-chromium | 276 passed, 7 skipped, 0 failed |
| `dark-appearance-independent`, mobile-webkit | 4 passed |

B2 CI: the first run, 49917506864 on `b4eb1bdc`, failed twice over: three shards on one stale expectation (the wide-layout BCG label colour at `collection-read.spec.ts:312`, fixed in `f6883449`), and iPad landscape shard l2 hit the 30-minute timeout while its tests were still passing (looks like runner variance). The re-run on `f6883449`, run 49923520932, is green.

## Not run
Wide browser suite (the pull request's `Development checks` is the broad run, pending). B3: offline state in isolation, `payment-command:315` on WebKit, Echo's unreviewed Chat-plus-Review, Increase Contrast, reduced-motion and install and update rows. B5 additions: real iPhone gestures, Notifications as a More destination, Review as a bottom tab with a visit swipe, layouts of 1051 px and wider, a rendered dark-mode Dashboard. B5: dark appearance of the bar list and cash rows; Echo's unreviewed dark Thai, iPad and desktop dark, English Largest, iPad landscape, queued path, Payment Details and real data. B4: device Back, installed-iPhone sheet safe areas, dark mode on the new Dashboard lead and sheet, the read-cache quiet read at run time, and Echo's unreviewed chat-column, Expenses, Referrers, receipt picker and dark or Thai posted state. Real installed iPhone (also safe areas, status bar, title collapse): `-apple-system-body`, Thai on iOS fonts, VoiceOver, dark mode and status bar. B2: WebKit with the CI fonts, and dark screens with real row data. Known: the R182 flake was a test race with the existing scroll-to-top (test fixed); a Thai desktop sticky collapse button overlap at Largest is likely pre-existing (low).

## Recovery
Git baseline R224 `65fdcad7` (closure `main` `be2c10c3`); revert PR #475. In PROD: Hosting `4d9f6b7e8710020e` (R224) and the activation file `production.activation.before-r225.tfvars` (services on R224 `0f1948bb…`); no schema to roll back (head stays 169). See the PROD promotion record.

## Open questions
None now. Owner acceptance of R225 is pending. A record still opens without a slide (UX-R225-B3-11 deferred).

## Remaining work
Owner acceptance of R225 (written into the next closure or product pull request). Deferred and still open: UX-R225-B9-08 to 10, L2 and L4 (Chase, pre-existing), B10-07 to 12, the sidebar scroll with a group open at 1280 by 800, the app icon badge while the app is closed, IG profile photos, and the B11 Thai label fixes (Received to เงินที่ได้รับ; the status counts aria label to การเก็บเงิน). The installed-iPhone checks (real blur, status bar, safe areas, snap-back, badge) are not observed.

## DEV deployment record (Forge, 16 December 2026 UTC)
B2 (package `f6883449`, which includes `b4eb1bdc`). Owner authority: the R225 instruction above (DEV only). CI: `Development checks` run 49923520932 on `f6883449`, green. Hosting only: services stay on R224 `63e36986`; no SQL or infrastructure change.
- Hosting `8a2bb9b5de2b87bb` to `1b93ed37739149ea` (release `1797462119583000`), deployed 23:01:51Z to 23:02:00Z on 16 December. Public version `4c56b0621ac9cecb577eeee3`, labelled R225.
- Readback on dev-lm, web.app and firebaseapp.com: R225, commit `f688344`, the dark media query present, `sw.js` no-store.
- Rollback target: Hosting `8a2bb9b5de2b87bb`. Pins are in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Disclosure: a masking slip in one read-only command made Forge's tool output show the DEV Firebase web API key once. It is public client configuration served to every dev-lm visitor, was written to no file or repository, and needs no action.
- Documentation check (Dewey): the live DEV bundle carries eight settings, not nine; `VITE_NOTIFICATIONS` is unset, so the Notifications screen is hidden on DEV (the served bundle has no notifications view code). `docs/Development.md` said nine and is corrected; the R224 record's "all nine settings" is left as written.

## DEV deployment record, B3 and B4 (Forge, 17 December 2026 UTC)
Package `872c1d74` (B3 `9a076982`, the R220 acceptance records cherry-picked as `1469f022` from `44ea532f`, B4 `c99acb3c`, CI fix `872c1d74`). Owner authority: the R225 instruction above (DEV only). Hosting only: services stay on R224 `63e36986`; no SQL or infrastructure change.
- CI: B3 run 49957848780 green. B4 run 50001613206 failed only on the sign-out order expectation (mobile-chromium, mobile-webkit, tablet-webkit-portrait). `872c1d74` sets the sign-out group order in More to match UX-R225-B4-05 under 1051 px; `live-signout-blocked-independent.spec.ts` now expects the order for each layout. Run 50003683317: shard w1 failed at `collection-read.spec.ts:353`, a harness race (the spec's `/api/preferences` answer has no version, so the save fails and the R224 rollback flips Thai back to English; 1 in 10 locally; not an app defect; PR comment 7799662740). One re-run of that job, attempt 2, was green. The harness fix rides B5.
- Hosting `1b93ed37739149ea` to `662240c4d46d824a` (release `1797495788967000`), deployed 08:22:59Z to 08:23:09Z on 17 December. Public version `1fc7a4c745dd417783cbf7ed`, labelled R225.
- Readback on the three hosts: commit `872c1d7`, the more-view and payment-sheet code present, `viewport-fit=cover` and the status-bar meta served, `sw.js` no-store; `/health` unchanged at R224 `63e36986`. The dark media query count in the built CSS went from 4 to 3, the expected removal of the section-heading and group-label dark fill in `style.css` when B3 retired the themed section fills.
- Rollback target: Hosting `1b93ed37739149ea`. No secret value appeared in tool output. Pins are in the [Environment inventory](../project/Documents/Environment_Inventory.md).

## B6 and B7 (owner decisions, 17 December 2026)
B6, from Will's review of B5 (relayed through the other session). Will's six items: the Review tab is missing; there is empty space below the tab bar; remove the DEV tag; the Management swipe animation is poor; bring back the inline +50 and -50 per charge and resize the oversized Receive Payment button; old text shows during transitions. Echo's full UX check found UX-R225-B6-01 to 21 (the report is Echo's, not a repository document). In B6: 01 to 13, 15, 20 and 21. Held for Will's decision (not in B6):

- B6-14 (Low): the payment Review step leaves most of the full-height sheet empty. Echo suggests keeping it as it is.
- B6-16 (Medium): page actions are lone boxed icon buttons under the title, on Expenses, Payments, Partners, Contributions, Settlements and Cash Position. Proposal: put the add action at the trailing end of the bar.
- B6-17 (Medium): Payments looks like a web page (grey boxed rows, the browser disclosure triangle, a legend of four status icons). Proposal: plain rows showing name, amount and date, with a chevron to the detail and the status on each row.
- B6-18 (Medium): record actions show as a grid of boxed buttons (7 on a loan, including a red-outlined Delete Loan). Proposal: keep one or two primary actions visible, move the rest into a ··· menu in the bar, and show Delete as a plain red row at the bottom.
- B6-19 (Low): Collection search opens a second row. Proposal: focus the field in place and show Cancel.

Byte is implementing B6.

B6 is split into B6a (done, below), B6b (Echo items 03, 04, 11, 08, 07, 05 and two-line charge rows; in progress) and B6c (Echo items 12, 15, 20 and 21).

B6a as built (Byte; base `e10dbde8`, committed locally as `738a2f53`, not yet pushed):

- Motion (B6-01): `nav-motion.ts` replaces View Transitions. The old snapshots were transparent: Chromium showed the old page under the new one and WebKit blended them. Now a still, inert copy of the leaving page sits in a fixed layer and the new page renders at once, opaque, and slides over it (Back reverses this); the large title cross-fades; reduced motion is a 0.2 s fade. Two defects found and fixed: a tab switch during a running slide now ends it at once, and the full-height page is applied only during the motion.
- Bar height (B6-06): the tab bar is the iOS height (`--tab-bar-height`, about 50 px of items plus the safe-area inset) instead of 64 px plus the inset; offsets that followed the old height, including Chat, follow the new one; the fill runs 120 px past its bottom edge. Unproven: a gap outside the webview on an installed iPhone, which needs Will's screenshot. `index.html` has no `<!DOCTYPE>`, so the page renders in quirks mode; this is noted and not changed.
- Management back (B6-02): a section opened from Management has its own back key `more-management`, and its Back reads "Back to Management" (the list and a section had shared the key `more`, so the swipe showed the More root behind).
- Inline stepper (B6-13): the per-charge inline -50 and +50 stepper (R224) is back in place of the B4 menu, reversing B4 decision 11; a "+50 Late Charge" button shows when nothing is due. Command, guards and idempotency are the pre-B4 path; the R225 styling stays (44 pt buttons, tint, 8 px gap). Receive Payment fix: the old rule fixed the heading's second column at 44 px so the pill spilled over "Today's Charges"; the column is now `auto` and the button is 44 px tall with 15 px regular label text.
- DEV tag (B6-10): removed beside the bar title, beside the large title and in the About header; the About Environment row, the manifest name and the theme colour stay.
- Reviewer tab (B6-09): the tab bar is decided from the first frame by the reviewer remembered on this device for this user, and changes only on the service's own 403 or 404 (a failed read or a session restart leaves it as it was). The cause of the missing tab in DEV: the DEV command service has `review_app_enabled` unset, so the review routes answer 404 and nobody counts as a reviewer. Enabling it would be a DEV service activation that needs the owner's say, and Will also needs the Partners "AI Reviewer" flag; B6 did not do this. A second fault, Chat showing for a known reviewer until the read answered, is fixed.
- Tests: new reviewer-tab test `review-independent.spec.ts:179` (fails before the fix); bar-height test `more-tab-independent.spec.ts:163`; the `more-swipe-back` spec checks the layer behind Management; the B4-07 test checks the pill height; the phase5 motion test is rewritten; the About spec asserts no DEV tag.

B6a checks (Byte, base `e10dbde8`, CI fonts, 2 workers):

| Command | Result |
| --- | --- |
| typecheck | Pass |
| lint | One warning and one info in two files B6 does not touch |
| `npm test` | 1635 tests, 1634 passed, 0 failed |
| Focused specs on mobile-webkit, mobile-chromium and tablet-webkit-portrait | 319 passed, 3 failed (all phase5 on mobile-chromium: two real defects fixed, one test counting View Transition calls now counts motion runs), 161 skipped |
| After the fixes: phase5, more-swipe-back, more-tab, header-back and review on the same three projects | 127 passed, 92 skipped |
| Gesture and motion specs, `--repeat-each=3`, mobile-webkit and mobile-chromium | 191 passed, 1 intermittent (the late-charge long-list test, now waits for the list to settle; 35 passes since), 12 skipped |

Unproven until Will's iPhone: the feel of the slide, the bar gap in the installed app (About, Source commit would confirm he is on `aa4b9d6d`). Chase's B6a verdict: pass on five of six areas.
- One medium finding: at Largest text in English, the Receive Payment button covers "Today's Charges" at 320 and 360 px, and is clipped at 320 px. Default text and Thai are fine. B6b fixes it.
- nav-motion, checked at 50% on WebKit and Chromium:
  - no old text over the new page;
  - the still layer is inert, aria-hidden, in a closed shadow root, and removed afterwards;
  - rapid push and Back, a tab switch mid-slide and a swipe mid-slide leave no layer;
  - reduced motion is a 200 ms fade;
  - no errors.
- Reviewer hint: no cross-owner leak (user B never sees Review after reviewer A). A 404 downgrades, a 503 keeps. The hint holds one user per device.
- Bar: 50 px plus the inset; the fill runs 120 px below.
- Late-charge stepper: the command path is unchanged, the spec passes, and the targets are 44 pt.
- DEV tag: gone; the Environment row stays.
- For B6b: focus lands on body after a push or Back (a VoiceOver concern), and the single-slot reviewer hint.

B6a CI (run 50108210134 on `e0eeb6d9`) failed two tests; both were test defects, not product defects:

- `phase5-borrower-independent.spec.ts:605` (W5 Save in reach) failed on mobile-chromium, mobile-webkit and tablet-webkit-portrait, each 6 px over. The test kept a 64 px reserve from the old bar height. The layout is right: the sticky Save and Cancel bar sits on the tab bar, which is now 50 px plus the inset. The test now requires Save to sit wholly above the measured top of the tab bar.
- `payment-command.spec.ts:279` (offline preparation reads) is a timing race in the test, reproduced before B6a. If peer domains answered before the server began failing, the prepare joined the running check and correctly retried only three domains, not five. The test now waits for all five domains to answer and for the header to read Updated, then starts the failure cycle with a focus, which checks every domain. The later steps are unchanged. Result: 6 of 6 passed with `--repeat-each=3` on mobile-chromium and mobile-webkit.

B6b and B6c are one batch (owner change, Will, 17 December 2026: "i'll validate after all are done"). They are built, checked, pushed and deployed to DEV together; B6a goes to DEV on its own as already pushed.

B7, Liquid Glass. Will approved Echo's plan ("it looks good. go ahead as per the plan - right after B6"), with these decisions: no tab bar minimise on scroll; a solid sheet is acceptable if the glass stutters or text reads through; glass buttons apply to every button in the app. Echo's mock-up is a private artifact and the spec and class mapping are Echo's design input; neither is a repository document. The B7 build starts after B6 is on DEV.

- Performance rule: blur only on floating layers (tab bar, top-bar buttons, sheet, menus); content buttons are glass-styled with a translucent fill, edge highlight and soft shadow but no backdrop-filter; no blur, filter or mask inside any list row; press feedback uses transform and background only; floating primary buttons (sticky form actions, chat send) are opaque.
- Scope in: a floating capsule tab bar at full size with a sliding selected pill; round glass top-bar buttons with a top fade; the sheet as an inset glass panel; menus and popovers on glass; glass content buttons in eight variants (primary, secondary, destructive, destructive prominent, plain, icon, stepper, segmented), mapped from the existing classes (`.primary-button`, `.secondary-button`, `.destructive-action`, `.icon-action`, `.text-action`, `.loan-step-buttons`, `.language`, `.segmented-control`, `.review-tabs` and related); new glass tokens in `tokens.css` for light, dark and Increase Contrast; card radius 22 px; Increase Contrast and Reduce Transparency fallbacks to solid surfaces with 1.5 px edges; iPad and desktop (owner change, Will, 17 December 2026: Liquid Glass also covers them): the iPad portrait tab bar, a floating glass sidebar on iPad landscape and on desktop at 1051 px and wider, toolbar buttons, two-pane views, the side-pane sheet, and hover and focus states, with Echo extending the spec and the mock-up; all bottom offsets re-derived from the floating bar (also fixes B6-06); the tint derived against the glass fill or covered by a unit test; the sheet shipped at 90% glass, switching to the solid ground (one token, one declaration) if the owner's iPhone check shows stutter or readable text.
- Scope out: tab bar minimise on scroll; refraction or lens effects; blur inside lists or cards; glass on cards, rows, status chips, switches and form fields; the preview shell; new behaviour, copy or flows.
- Risks: bar legibility depends on real blur, which can only be judged on the owner's iPhone; the B6 transition fixes (B6-01, B6-02) should land first; many button rules use `:not(#_)` and workspace-scoped selectors, so a token-only pass will miss some; `.secondary-button` labels change from grey to the tint in 64 places; two-line Thai labels in capsules; the sidebar and two-pane layouts at 1051 px and wider were not in the first spec and need Echo's extension before the build; visual and e2e specs for bars, sheet and buttons all change; custom theme colours near 4.5:1 lose about 0.5 on the glass fill.

## DEV deployment record, B5 (Forge, 17 December 2026 UTC)
Package `aa4b9d6df277f16522d5c37be9859e16b18713c8` (`aa4b9d6d`); CI: `Development checks` run 50068346291, green. Owner authority: the R225 instruction above (DEV only). Hosting only.
- Hosting `662240c4d46d824a` to `5a7538c1123bf9c3` (release `1797516508693000`), deployed 14:08:20Z to 14:08:29Z on 17 December. Public version `c240d044830551a84746afbb`; entry `/assets/index-DMxL7MTB.js`; CSS `/assets/index-asDm8LKF.css`.
- Build: the eight settings equal the live bundle, `VITE_NOTIFICATIONS` unset, env file shredded; `--check` reported 18 files on site `mw-credit-app-dev-737787224638`.
- Readback on dev-lm, web.app and firebaseapp.com: `build-version.json` shows R225 and version `c240d044…`; the served JS carries `aa4b9d6`; `sw.js` no-store; the manifest reads "MW Credit DEV" with #e8710a.
- Services unchanged: read `00130-9wf`, command `00147-z6c` and chat `00099-ln7` on `ca982c02…`; notify `00038-6vq` and jobs `00038-sv9` on `47ffed16…`; `/health` for read, command and chat reports R224 `63e36986`.
- Rollback target: Hosting `662240c4d46d824a` (release `1797495788967000`, B3 and B4, `872c1d74`). The next batch's rollback target is `5a7538c1123bf9c3`. No secret value was printed.
- Not checked: signed-in screens on a device, which is for the owner's DEV review. Pins are in the [Environment inventory](../project/Documents/Environment_Inventory.md).

## DEV Review switch and synthetic review items (17 December 2026 UTC)
Owner instruction: "Enable Review in DEV".
- Terraform: commit `4606548e` (DEV-only change: the Review app routes no longer require the agent receipt API) applied from `e7640cf3`. Plan: 1 to change, `REVIEW_APP_ENABLED=true` on the DEV command service, same image `ca982c02…`; applied 17:43Z; a second plan showed no changes. Command revision `00147-z6c` became `00148-rkk`; read, chat, notify and jobs unchanged. The DEV activation file was uploaded as generation `1797529445031479` (previously `1797430896531606`).
- Readback: an unauthenticated review list read answers 401 (it answered 404 before). `claude-dev-test` gets 403 as expected (it has AI Reviewer but not IG Integration Enabled) and was left unchanged. The owner's company-domain account already maps to partner A with both flags, so nothing was changed for it. Decisions stay "Recording now" in DEV because there is no agent; no money is posted. Pins are in the [Environment inventory](../project/Documents/Environment_Inventory.md).

Synthetic DEV review items. Owner: "yes, seed a few synthetic review items in DEV", then "insert directly".
- Why directly: `pwa_put_review_items_v1` can run only as `mw_app_dev`, because EXECUTE on `pwa_notify_review_requested_v1` is checked even when notify is false. So five rows went into `public.pwa_review_items` directly, as `postgres` (the table owner), through the admin route, at 18:16:11Z, using the same column expressions as the live function and `ON CONFLICT DO NOTHING`; no grant, no event, no DELETE.
- Items: approve open, options open, hold open (no borrower), approve closed REJECTED, manual open. All carry the notice "SYNTHETIC R225"; the borrower is an invented `SYNTHETIC-R225-B1` or none; the image is null; the open items expire on 24 December.
- IDs (sha256 of "SYNTHETIC-R225-<n>"):
  - `920db2944714d454c38d1e79452a98c9134c65fa74424c5df81f0d9081d15e6a`
  - `09af2537185dd981c1072f9d7730501a11ae8c6b812ce8eaa84bbb8f300cf709`
  - `0a297647430aa539c814908aa60d4a81492ed019fd8c5f4b6e467cddff9b1a35`
  - `4a6960c1631b51458b6e48caf6137c458a368563d9bac4bda263ada072fd67ec`
  - `cae11183961ffb5d343fb358a980961b0b9dfe26355fb3af81483bafdbe42450`
- Read-back: 75 items (70 plus 5) and still 47 `review.requested` events. The app's list read through the PWA parser gave 27 items, 0 rejected, and a to-do count of 4.
- Removal, not run: a DELETE of those five IDs guarded by the "SYNTHETIC R225" notice, as `postgres`.
- Finding: DEV holds 70 refreshed closed review items from the PROD snapshot, and those from the last 7 days show under Done.

## B6b and B6c as built (Byte)
B6b and B6c are one batch (owner: "i'll validate after all are done"), built on `e7640cf3`, uncommitted.
- B6-03: opening a borrower, a Collection tile or a loan uses the same slide as the More pages; a loan shows its title and placeholder rows at once. B6-04: the sheet slides down when it closes and the bar title behind it stays the same. B6-11: the bar title is the action's name on New and Edit Charge, Close Loan, Rollover Loan and Default Loan, in English and Thai.
- B6-07: the bars are 88% opaque with blur, set as tokens in `tokens.css`, solid where blur is unsupported and without blur in high contrast. B6-08: built as black-translucent, then reverted to `default` on Echo's blocker (B6-08b below); `index.html` is unchanged. The 59 px top-inset test stays.
- B6-05: after opening a page focus moves to its heading; after Back or a swipe it returns to the row that was opened, with no focus ring after a tap. The test checks the mechanism, since the test browsers never draw this ring.
- Two-line charge rows: each row went from 152 px to 113 px. Chase's items: the "Today's Charges" heading row wraps instead of squeezing the heading (tested at 320, 360, 390 and 440 px, Default and Largest, English and Thai); the reviewer hint is kept per user (the old shared key is migrated and a 403 clears only that user's hint); the `quiet-focus` import fix for `npm test`.
- B6-12: Chat, Saved Changes and each Management section open with the large title; About and Saved Changes keep their heading for screen readers only. B6-15: the name search shows only on Borrowers, Collection, Loans and Payments (removed from Management sections and Referrers). B6-20: Sign Out now asks for confirmation in an action sheet (`ActionSheet.tsx`; bottom sheet on a phone, centred alert from 768 px; Cancel has focus first). B6-21: the Draft Actions disclosure becomes a 44 px Clear Draft button; Request Reference uses the app chevron; Review's To Do and Done is a segmented control; Saved Changes' Remove buttons are plain red text, still 44 px; Cash "Payment details" needed no change (a tap anywhere on the row opens it, at least 44 px tall). Held items 14 and 16 to 19 are untouched.
- Tests changed for the new behaviour: the shared sign-out helper and `phase5-offline-sdk` confirm in the action sheet; the R201 and late-charge blank-tap tests tap after the stepper; `openR199` waits for the slide; `saved-drafts-list` hovers a paragraph.
- Byte's checks: typecheck pass; lint the two old findings only; `npm test` 1636 tests, 1635 passed, 0 failed; 29 focused specs on mobile-webkit, mobile-chromium and tablet-webkit-portrait: 1163 passed, 203 skipped, 5 failed (three test updates fixed, then passed on all three projects; `payment-command:324`, "Notifications not updated" clipped in the header, fails the same way at `e7640cf3` and `e10dbde8` on local WebKit, so B6b did not cause it; watch CI's WebKit shard).
- Echo's review covered a phone in English light and Thai dark, iPad portrait in Thai light, and desktop at 1280 px in English light and Thai dark. Result: one blocker and three fixes, all made in this batch.
  - The blocker was B6-08b: `black-translucent` would draw white status-bar text over the light bars, and iOS reads that setting only when the app is added to the Home Screen. It is reverted to `default`, and the edge-to-edge status zone moves to B7.
  - B6-05b: after a tapped Cancel, Receive Payment no longer shows a focus ring. The new `markQuiet` in `quiet-focus.ts` is used by `Sheet.tsx` and `ActionSheet.tsx`.
  - B6-11b: Payment History's bar title reads "Payment History" ("ประวัติรับชำระ").
  - B6-03b: form opens from a loan now slide in like the other pages; this took two lines in `LoanRecord.tsx`.
  - Deferred to B7 or held item 17: the native disclosure triangles on the Payments and Payment History rows (B6-21b), and Clear Draft as a boxed icon in the payment sheet (B6-21c).
  - Bar opacity can't be judged in headless WebKit; B7 replaces those tokens.
- Chase's adversarial check passed all ten areas with no product defect:
  - Sign Out sheet: geometry, focus, every cancel path, and exactly one sign-out.
  - Rapid push and Back: no nav layer or inert element left behind.
  - Sheet exit: no stuck sheet or inert element.
  - Bars and Increase Contrast.
  - The Today's Charges wrap at 320 and 360 px at Largest, in English and Thai.
  - The per-user reviewer hint, including the migration and a 403 for a second user.
  - Large titles and search, and Clear Draft, which removes only the draft.

  Fixed after Chase's check: the `more-tab:271` heading race (5 of 5 with `--repeat-each=5`), and a guard so a second tap on Sign Out is ignored.

  Open: a restored view can briefly use another user's reviewer hint, because the uid isn't known when the view mounts. It is low, and was not seen on screen.

  Not checked live: the Thai Sign Out sheet, the Thai action titles, and the no-blur fallback.
- Test fixes after the last round, test files only:
  - `more-tab:249`: its mock now answers the borrower detail read.
  - `list-return:524` (LRP-BOR-1): now waits for the loans read and the end of the motion. It passed 30 of 30.
- Byte's final checks: typecheck passed; lint shows only the two old findings; `npm test` passed 1635 of 1636 tests, with 0 failing and 1 skipped. The focused run of payment-sheet, phase5-borrower, more-tab, header-back, loan-rollover and list-return on the three projects gave 517 passed, 26 skipped and 0 failed.
- CI on `e6cef033` (run 50158213477) failed. Nearly all failures were tests, not the product:
  - **Measured mid-slide:** most tests measured the page while the new 420 ms push slide was still running. The new helper `navSettled` in `live-controls.ts` makes them wait for the motion to end; once the motion ends, the layout has no overflow. The affected tests: R161 chat link, R158 long-name header link, R109 loan actions, back-consumers Typography, and the phase5-borrower open helpers.
  - **Harness races:** back-consumers 8, 15, 50 and 226.
  - **Image not loaded yet:** review:102 read the slip image's width before it loaded.
  - **New cash-row test:** now phone-only, because on desktop the scroll bar covers the row's edge.
  - **Out-of-date expectation:** receiving-ux UX1 still expected the charges heading as a grid; it is flex now.

  One product change: a Receive Payment button that wraps under the "Today's Charges" heading stays right-aligned.

  Known flakes that predate B6b and were left as they are: phase5-final-ui:119 (F12) and receiving-ux:75 (UX7).
- DEV deployment: all of B6 (B6a, B6b and B6c together; B6a was not deployed alone) is on DEV; see the deployment record below. All of B6 now awaits Will's DEV review.

## DEV deployment record, B6 (Forge, 17 December 2026 UTC)
Package `b83d73430a1f61274cc0d1604ecb4a87b5e1f26d` (`b83d7343`, all of B6: B6a, B6b and B6c); CI: `Development checks` run 50172353113, green. Owner authority: the R225 instruction above (DEV only). Hosting only.
- Hosting `5a7538c1123bf9c3` to `ba74a9c042ae283a` (release `1797547296891000`), deployed 22:41:24Z to 22:41:38Z on 17 December. Public version `1917bd78a8b54625e193aca8`; entry `/assets/index-C-FroC5F.js`.
- Readback on dev-lm, web.app and firebaseapp.com: release R225; the served JS carries `b83d734`; `index.html` status-bar-style is "default"; `sw.js` no-store; the manifest name is still "MW Credit DEV" with theme #e8710a.
- Services unchanged: read `00130-9wf`, command `00148-rkk` (Review enabled), chat `00099-ln7`, notify `00038-6vq` and jobs `00038-sv9`; `/health` reports R224 `63e36986`.
- Rollback: redeploy Hosting `5a7538c1123bf9c3` (B5, `aa4b9d6d`). The next rollback target is `ba74a9c042ae283a`. Pins are in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Awaiting Will's DEV review of all of B6: the iPhone checks (status bar, slide motion, bar height, Sign Out sheet) and trying the five synthetic review items.
- Next: B7 (Liquid Glass) starts now, per Will's "right after B6".

## B7 Liquid Glass as built (Byte), verified (Chase, Echo)
Built on the B6 deploy, uncommitted until the push. Design input: Echo's B7 spec and class mapping (not repository documents). Owner decisions (Will): the tab bar never shrinks; a solid sheet is acceptable; glass on all buttons; 8.3(a), keep the top bar, made transparent; the status bar stays "default", so there is no edge-to-edge status area; iPad and desktop included.
- Tokens: glass tokens with three fallbacks (no blur, Increase Contrast, Reduce Transparency).
- Buttons: eight content variants, none with `backdrop-filter`; list-row buttons use a single contact shadow. Payments and Payment History rows use a rotating chevron; Clear Draft is a text button.
- Phone: a floating capsule tab bar that never shrinks, with a sliding pill; a transparent top bar with round glass Back and Refresh buttons over a scroll-edge fade; one bottom clearance token for everything that must clear the bar. The sheet and the Sign Out action sheet are glass panels with a solid fallback.
- iPad portrait: the tab bar is centred, up to 560 px; the iPad sheet stays a centred 560 px form sheet with a 34 px radius.
- Wide layouts: a sidebar of 232 px (242 px track) and a rail of 68 px (78 px track), with a 10 px inset and 26 px radius; at 1051 to 1199 px a 250 px overlay, the only state with blur, and no blur during pull-to-refresh; docked from 1200 px with no blur; solid panes and side pane; hover only on pointer devices.
- Fixes found during the build and checks: the bar tint mix resolves on the app shell (PROD would otherwise have mixed DEV's orange; Chase proved PROD gets its own tint, #c21856 and #e876a0); `:where()` levels the specificity of the button rules so Review and Confirm Payment draw as primary; D1, a disabled Review approve button now looks disabled; L1, one transition list for buttons; Echo B7-01, secondary-button contrast on non-card surfaces (the desktop sidebar Sign Out dark fill is .10 in the sidebar only, 4.73:1); B7-02, the Language control is centred; B7-03, full-width form submits are large capsules (50 px, 25 px radius); B7-04, Thai sidebar labels wrap; B7-05, About wording says the bars carry a light tint (English and Thai); Retry Receipts uses the secondary variant; the collapsed rail fits 1280 by 800 (it already overflowed by 25 px at `b83d7343`).
- Accepted deviations: the segmented track is 48 px; the sheet-bar Review button is a 44 px box with a 34 px capsule inside; the solid fallback is two lines; disabled buttons use opacity .7; at 1051 to 1199 px the top bar keeps a colour fade; the payment side pane stays solid, without the new header; Remove All Drafts stays plain red text; the `loan.delete` confirm is not prominent; the R161 links keep pink and blue; the DEV dark text and icon tint is #ea7f22 (the manifest `theme_color`, the icon and the primary fill stay #e8710a); top-bar buttons have no blur because they sit over the solid fade.
- Deferred: B7-06 (the tab pill ring at 320 px under Increase Contrast), B7-07 (the sheet title truncates at 320 px), B7-08 (the About "Aa" buttons are square), and Load More Receipts is still a plain button.

B7 checks (Byte):

| Check | Result |
| --- | --- |
| typecheck | Pass |
| lint | The two known findings |
| `npm test` | 1638 passed, 0 failed, 1 skipped |
| mobile-webkit, 11 specs | 176 passed, 0 failed |
| mobile-chromium, 11 specs | 252 passed, 0 failed |
| desktop-chromium, 8 specs | All pass except `more-tab:207`, which also fails with `glass.css` off |
| tablet-webkit-portrait | 46 passed |

Chase's B7 verdict: all eight areas pass after the fixes. Performance proxy on WebKit (300 rows): two shadow layers add about 35 ms per frame and one layer recovers about half (the ratio matters, not the absolute numbers). Echo's B7 verdict: no blockers.

Unproven without Will's iPhone: the real blur; whether the sheet stutters; the capsule 12 px above the home indicator; scroll smoothness; whether iOS exposes `prefers-reduced-transparency`; and whether he likes the 7% bar tint, which reads as warm beige with DEV orange. DEV deployment of B7: see the record below.

B7 CI on `0b783826` (run 50210871709) failed on one product defect and test expectations.
- Product: the Collection header chat link also carries `link-button`, so the glass plain-text rule took its DM pink, its narrow icon box and its wide-screen underline. It is now excluded from that rule and matches the other three R161 places again (pink DM, tinted group link). The R161 offline test now checks pink in dark and light at all four places.
- Tests: `foundation:73` checks the bar against `--bar-bg` and its translucency instead of the old literal colour. F12 (`phase5-final:166`) waits for the push motion, and `list-return:300` waits for the panels to stop moving before its baseline; both also failed now and then at `b83d7343`, as does `back-consumers:235`, which is left as it is.

Owner decision (Will, 18 December 2026), for the batch after B7 (B8), starting once B7 is on DEV: go ahead with Echo's ideas 1 to 4 (held items 16 to 19): "+" add buttons in the top bar, Payments as plain rows, a "···" menu on the loan with Delete Loan as a red row, and Collection search in place with Cancel. The payment Review step (held item 14) stays as it is.

## DEV deployment record, B7 (Forge, 18 December 2026 UTC)
Package `d71bbe5a63e4500a468dc191b8ab1c577c84388d` (`d71bbe5a`, B7); CI: `Development checks` run 50219184047, green. Owner authority: the R225 instruction above (DEV only). Hosting only.
- Hosting `ba74a9c042ae283a` to `73963e8235a365ff` (release `1797566442627000`), deployed 04:00:34Z to 04:00:43Z on 18 December. Public version `fb3bd69cb1da4b447fe48a97`; entry `/assets/index-DIuZSKxI.js`.
- Readback on dev-lm, web.app and firebaseapp.com: release R225; the served JS carries `d71bbe5`; status-bar-style "default"; the CSS carries `--tab-bar-clearance`; the manifest still reads "MW Credit DEV" with `theme_color` #e8710a; the manifest and icons are byte-identical to B6 (sha256 match); `sw.js` no-store.
- Services unchanged: read `00130-9wf`, command `00148-rkk`, chat `00099-ln7`, notify `00038-6vq` and jobs `00038-sv9`.
- Rollback: redeploy Hosting `ba74a9c042ae283a` (B6). The next rollback target is `73963e8235a365ff`. Pins are in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Awaiting Will's DEV review of B7 on his iPhone (see the unproven list above).

## B8 as built (Byte), verified (Chase, Echo)
Built and uncommitted on `d71bbe5a`; pushed with these records.
- Scope, as Will decided (18 December 2026): Echo's ideas 1 to 4 (a "+" in the top bar on 11 pages, Payments as plain rows, the loan "···" menu with Delete Loan as a red row, and Collection search in place with Cancel); the payment Review step (held item 14) is unchanged. Also: IG chat buttons in the glass style with DM pink and group blue; the desktop header inset as an app-wide sweep; the Thai ghost-title fix; sidebar icons, the toggle and the Review badge stay put on expand and collapse.
- New file: `apps/pwa/src/HeaderAction.tsx`.
- Tokens: `--card-inset: 16px`; `--chat-group` and `--chat-group-fill` (light #0b57d0 on 10%, dark #6cb0ff on 16%), which replace `--chat-tint-fill`. Groups were blue up to R224 through `var(--accent, #0b57d0)` and turned to the tint in B7; B8 restores blue as a fixed chat colour. `TITLE_INK_MARGIN` now comes from `nav-motion.ts`.
- ActionSheet fix: a note's id was built from the label, so `aria-describedby` never resolved; the note is now the row's description. Reason strings reuse the app's wording ("Processing", "Needs the network", with the Thai equivalents).
- Echo's review: no blockers. Fixed in B8: UX-R225-B8-01 to 06 (group blue, native search clear icon hidden, icon-only "···" from 1051 px, Management sub-item inset in the rail, equal-height action tiles, reasons on disabled menu rows). Deferred: B8-07 to 11 (bar title cut short at 390 to 393 px, search focus outline, Thai "+" wrap in the narrow list pane, sidebar preference message overflow, Delete Loan's native confirm).
- Chase's check: all eight areas pass, no high or medium defects. Fixed: L2 (Increase Contrast now overrides the DM and group fills) and L3 (the inset extended to Payments, Loans, Expenses, Referrers and Upcoming). L1 (a double tap on Cancel can land on the tab bar) is the B6 design and was left. Cash Position and Management stay uninset on purpose, since they are table layouts whose buttons align with the first column; Upcoming was changed by analogy, with no data test.

B8 checks (Byte):

| Command | Result |
| --- | --- |
| tsc | Pass |
| lint | The two known findings |
| `npm test` | 1639 passed, 0 failed, 1 skipped |
| `colour-tokens` | 13 of 13 |
| Focused Playwright, 4 projects | 1003 passed; 9 failed: 8 from a first-draft assertion (corrected, re-run 12 of 12) and 1 `back-consumers` offline-badge flake (re-run 3 of 3) |
| Earlier full B8 focused run | 1313 passed, 3 failed, all passing on re-run |

Housekeeping: the stale scratch worktree at `base` (detached at `b83d7343`) was removed with `git worktree remove` and pruned; no other worktree is registered. DEV deployment of B8: see the record below.

## DEV deployment record, B8 (Forge, 18 December 2026 UTC)
Package `3d5a5538` (B8); CI: `Development checks` green on the first run, including all phone, iPad and desktop shards. Owner authority: the R225 instruction above (DEV only). Hosting only.
- Hosting `73963e8235a365ff` to `2931e192a82f9c9d` (release `1797581323469000`), deployed 08:08:35Z to 08:08:44Z on 18 December. Public version `b3cbf3ab342abefbf5297523`; entry `/assets/index-CFvWMxrS.js`; CSS `/assets/index-CvmL52y7.css`.
- Readback, identical on dev-lm, web.app and firebaseapp.com: the served files match the built sha256 and carry the `3d5a553` build marker; the manifest theme is #e8710a; the status bar is "default".
- Services unchanged: read `00130-9wf`, command `00148-rkk`, chat `00099-ln7`, notify `00038-6vq` and jobs `00038-sv9`; `/health` reports R224 `63e36986`.
- Rollback: redeploy Hosting `73963e8235a365ff` (B7). The next batch's rollback target is `2931e192a82f9c9d`. Pins are in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- B9 is starting.

## B9 as built (Byte), verified (Chase, Echo)
Built and uncommitted on `3d5a5538`; pushed with these records. Scope, from Will's decisions (18 December 2026, from his session):
1. iOS 26 list style (Echo's proposal): one shared row and inset grouped sections with one 12 px side inset for every grouped list; sticky section headers on Collection, Upcoming and Payments; covers Borrowers, Collection, Loans, the borrower's loan list, Expenses, Referrers, Upcoming, Saved Changes, Chat threads and the Management lists (Payments keeps its B8 rows and only gains the sticky header); a selected tint and hover on wide screens. A Collection swipe-left-to-Receive pilot: it only reveals the button, never commits, is touch-only, sits behind the switch `COLLECTION_SWIPE_RECEIVE` in `collection-swipe.ts`, and decides its direction over the first 10 px (needs |dx| greater than 2 times |dy|). The charge-row -50 and +50 controls are unchanged, as Will required (`late-charge-independent` passes 34 of 34).
2. Floating action bars (a white band showed behind "Save Borrower" on Will's iPhone): `.form-sticky-actions`, `.expense-form-actions` and `.review-actions` are transparent and the buttons float; taps between the buttons pass through to the field underneath; the new `field-clearance.ts` focusin handler keeps a focused field 8 px clear of the bar and stands aside when the iOS keyboard covers it. The chat composer is unchanged.
3. App-wide button clean-up (stacked Edit and Delete pills on a Cash account; Echo's audit and spec): Edit sits in the top bar under 1051 px (a new `edit` kind on `HeaderAction`) and on the title line from 1051 px; Delete is a red bottom row (new `RecordDeleteRow.tsx`) on every width, up to 420 px wide, with the handlers and confirms unchanged. Captioned tiles are used only for exactly three equal actions (the borrower record keeps Instagram, New Loan and Payment History); one or two other actions are labelled 44 px capsules. Will confirmed five choices: Edit as a word; the loan keeps its "···" menu; Settle All Available stays visible; Delete labels name the record; Delete at the bottom on every width. New strings: Delete Partner, Account, Cash Holder, Contribution, Cash Movement and Assessment (with Thai), and "Edit Payment" as the payment Edit's name, replacing "Correct Payment" (WCAG 2.5.3). The bar status text hides under 400 px; AI Settings and Add Borrower become round icons when the list pane is under 480 px; selected cash holder rows use the B7 `--row-selected` tint in place of the yellow; the Details capsule gets a solid fill (5.6:1 light, 6.5:1 dark).
4. Back swipe on Cash (hard to start on Will's iPhone): the Cash section itself became a sideways scroller on phones and `swipe-back.ts` refused any touch inside a scroller. A scroller now blocks the back swipe only while it is scrolled away from its left edge.
5. Management pages listed directly under More (under 1051 px) in a "Management" group; the drill-in row and "Back to Management" are gone. Gating and order are unchanged; the desktop sidebar is unchanged.

Reviews:
- Echo: UX-R225-B9-01 to 07 fixed (Collection rows, one inset, Saved Changes cards, partner capsules, holder status line, selected-row contrast, Edit Payment). Deferred: B9-08 (Delete row look inside cards), B9-09 (account-detail Edit placement), B9-10 (unlabelled amounts on narrow borrower rows). Byte's deviation from the spec: at 320 px Collection rows use three lines (status on line two, amounts on line three) so Thai status does not break.
- Chase: no money-safety defects. The -50 and +50 controls have no diff; the swipe makes 0 writes; every moved Delete keeps its handler, disabled state and confirm; a double tap gives one action. D1 (same as B9-07), L1 (diagonal swipe) and L3 (a field hidden behind the bar, pre-existing) are fixed. Deferred, both pre-existing: L2 (no error boundary) and L4 (a disabled Save stays orange). The Analytics crash is in the More-tab fixture only: the product handles a missing or empty `principalWriteOffs`, and only a response with no `metrics` at all would blank the page.
- Deferred list for later work: B9-08 to 10, L2 and L4.

B9 checks (Byte):

| Command | Result |
| --- | --- |
| tsc | Pass |
| lint | 260 files, clean |
| `npm test` | 1639 passed, 0 failed, 1 skipped |
| WebKit (mobile and tablet portrait), 26 specs | 698 passed, 0 failed |
| Chromium (mobile and desktop), real-app specs | 574 passed, 1 failed (Page12, broken by item 3, then fixed and re-run at 83 passed) |
| Chromium harness specs | 212 passed, 0 failed |

A stale dev server on port 4173 from a scratch copy of the code was avoided by running WebKit in a network namespace. DEV deployment of B9: see the record below.

## DEV deployment record, B9 (Forge, 18 December 2026 UTC)
Package `13795a76` (B9 with its CI fixes). Owner authority: the R225 instruction above (DEV only). Hosting only.
- CI history: `4807730a` failed on five checks, all outdated tests (the e2e type check, a shadowed `scrollTo` in `list-return`, and the Review disabled-confirm fill, which B9 deliberately gives a solid `--bg-cell` in the floating bar). `3010c2d4` and `13795a76` fixed the tests. `13795a76` was green on the first run; one iPhone shard on `4807730a` was cancelled by that push.
- Hosting `2931e192a82f9c9d` to `0ad951cf725732c5` (release `1797600067304000`), deployed 13:20:59Z to 13:21:08Z on 18 December. Public version `24da436ea90a572d5fa27b08`; entry `/assets/index-B5CKO8wX.js`; CSS `/assets/index-Cv7Vzlhd.css`.
- Readback, identical on dev-lm, web.app and firebaseapp.com: the five served files match the build; the build marker reads `13795a7`; the manifest theme is #e8710a; the status bar style is "default".
- Services unchanged: read `00130-9wf`, command `00148-rkk`, chat `00099-ln7`, notify `00038-6vq` and jobs `00038-sv9`; `/health` reports R224 `63e36986`.
- Rollback: redeploy Hosting `2931e192a82f9c9d` (B8). The next batch's rollback target is `0ad951cf725732c5`. Pins are in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Next step: awaiting Will's DEV review.

## B10 as built (Byte), verified locally (Chase, Echo)
Built and uncommitted on `b7884a2f`. Will's nine items, one batch.
1. More tab groups. Ungrouped: Payments, Referrers, Expenses, Upcoming Charges. Cash: Cash Dashboard (renamed from Cash), Cash Accounts, Cash Movement (renamed from Cash Position). Partners: Partners, Settlements, Contributions. Others: Loan Assessments, Analytics. The phone shows section headers; the desktop sidebar has collapsible groups; the icon rail shows one icon per group that opens the full sidebar.
2. Back swipe after a partial receive: Will's snap-back was not reproduced, on the old or the new code. The gesture is hardened anyway (it follows the start page, tolerates a transient disabled Back and waits up to 300 ms). It still needs checking on Will's iPhone.
3. Cancel added to the loan, charge, management (including openings, financial and assessments), rebate settlement and rollover forms; Expense's Cancel now discards its draft. Cancel discards only that form's draft and acts once on a double tap.
4. "Realized profit this month (before write-offs)" renamed "Gross profit this month" (Thai: กำไรขั้นต้นเดือนนี้) in Monthly Forecast and Analytics; the value is the same (Interest plus Late Charge paid from month start).
5. Income This Month figures are green again (`dashboard-colours.ts`).
6. App icon badge from the Review count while the app is open (`app-badge.ts`, Badging API; no permission prompt; on iOS it works only for a Home Screen app that already has notification permission). The badge while the app is closed is deferred.
7. Desktop Active Loans: Available cash pool moves after Profit coverage, from 1200 px only.
8. IG profile photos: deferred. The read-only feasibility test found photos only for some direct-message users and none for group-only users (official API code 230), and photo URLs expire in about 4.5 days. Record counts only.
9. Today card redesign: title "Today". "Received": three full-width rows (Total, Profit, Principal) at 28 px, Profit green with "Yesterday ฿x" under it. "Collection": Collected and Left to collect at 22 px, a progress bar, "x% of ฿y due today" and an overdue line whose amount is 20 px. From 1051 px it uses two columns. Today's and Yesterday's Profit were removed from Key Figures. Service: `services/business/dashboard.mjs` adds optional `todayTotal`, `todayPrincipal`, `todayProfitGross` and `yesterdayProfitGross` from one read-only query (Bangkok date, write-off pairs excluded), omitted together on failure. Card Profit is gross (interest plus late charge), so Total = Profit + Principal. Lab proof: `scripts/database/Test-TodayCollected.sql` on a disposable cluster with all 169 migrations; all assertions passed. No view change and no migration.

Reviews:
- Echo: UX-R225-B10-01 to 06 fixed (sidebar group header style, rail groups, Cancel width beside the primary button, one name for Gross profit, the Active Loans order only from 1200 px, More rows at weight 400). Deferred: B10-07 to 12 (Key Figures half empty, iPad Received row width, two Cancel styles, Gross profit shown three times, "Others" wording, sidebar scroll with all groups open).
- Chase's adversarial fixes: D1 (Today Total differed from Profit plus Principal in Chase's fixture; fixed by the gross fields; on the full migration chain the view already includes late charge); D2 (the R062 harness now has the real shell's bottom clearance); L1 (Cancel double tap); L2 (Expense Cancel discards its draft); the Cash Movement `holders ?? []` guard.
- Not verified locally: on an iPhone, the snap-back, the badge, Safari keyboard with the new bar and the look; the query plan at production size.

Deploy plan: Hosting plus the DEV command and read services (for `dashboard.mjs`); rollback Hosting target `0ad951cf725732c5`. B10 CI fix round: the first CI run on `32fd4fc0` (run 50364694556) failed. W5 "desktop sidebar fits 1280x800": B10's group headers made the sidebar 18 px too tall (25 px in Thai). F11's dashboard headings still expected "Remaining to Collect Today". Three flakes passed on retry: F12 iPad landscape, `payment-command:279` and `offline-delta:213`. Fixes: in the expanded sidebar Notifications is now a 44 px icon button next to language and About, bringing the sidebar to 683 px in English and 689.5 px in Thai at 1280 by 800; Saved changes and Notifications now close the overlay sidebar between 1051 and 1199 px (the likely cause of F12's interception); F11 now expects Today, Received and Collection. Known limit, deferred with B10-12: when a group is open (on a Cash, Partners or Others page) the sidebar scrolls at 1280 by 800, 53 to 97 px over; a pinned account footer would be the fix if Will wants one.

B10 checks: package `956c4a4438c846f25b45365f602d641cb5930de8` (`956c4a44`); `Development checks` fully green on it (the first run on `32fd4fc0`, run 50364694556, failed and is recorded above). Byte's local checks: three tsc configs ok; lint clean; `npm test` 1650 of 1651 (1 skipped); W5 and phase5-borrower on desktop-chromium and tablet-webkit-landscape 201 passed, 0 failed.

## DEV deployment record, B10 (Forge, 18 December 2026 UTC)
Owner authority: the R225 instruction above (DEV only). Hosting plus the DEV read, command and chat services (image only); no SQL and no migration.
- Image: Cloud Build `23b9507f-addb-43ab-9e68-0152f36f86cb`, container smoke passed; digest `mw-credit-app/api@sha256:dc8b68c2abd16fe2f839a634170f73134666ba94cd6a230c8a947e6fc5017308`.
- Terraform DEV: plan 0 add, 3 change, 0 destroy (image only on read, command and chat; plan sha256 `5638817b54d6d746f6eaaa9a84b0a2eb544cd1ee5cba5e5d7dcb450c4682956d`); applied; activation published at generation `1797623461046364`; re-plan no changes; backup `dev.activation.before-r225-b10.tfvars` in the private terraform folder.
- Revisions: read `00130-9wf` to `00131-nsv`; command `00148-rkk` to `00149-jvp` (`REVIEW_APP_ENABLED=true` kept); chat `00099-ln7` to `00100-7g2`; notify `00038-6vq` and jobs `00038-sv9` unchanged.
- Services readback: `/health` reports R225 `956c4a44` on read, command and chat; an unauthenticated `/api/dashboard` returns 401; no errors.
- Hosting: version `91e81415dd88dbc0` (release `1797623578653000`), build-version `387fdda3b0aadc34dbafa881`, entry `/assets/index-BhcVBQQ5.js`; `VITE_NOTIFICATIONS` unset; env file shredded; readback identical on dev-lm, web.app and firebaseapp.com with the `956c4a4` marker.
- Rollback: Hosting `0ad951cf725732c5` (B9, release `1797600067304000`); services: restore the backup activation file, plan, apply and publish, or send traffic back to `00130-9wf`, `00148-rkk` and `00099-ln7`; there is no schema to roll back. Pins are in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Not checked: a signed-in dashboard read, left for Will's review.

## PROD promotion record (Forge, 18 December 2026 UTC)
Owner authority: "Merge PR #475 and push R225 (B1 to B10) to PROD. Review in PROD should behave the same way as it does today, so leave its setting unchanged." (Will, 18 December 2026, with his Allow). No SQL, no forced notification, job run, payment or financial write. Pins live in the [Environment inventory](../project/Documents/Environment_Inventory.md).
- Freeze: package `a005899abc32c105280dad9aa32c5a1297ebf5c9` (the merge of PR #475; the same tree as the green head `24364b0d`); baseline R224 `65fdcad7`; no migrations (schema head 169).
- CI evidence: forced `ci.yml` run 50393357141 on `a005899a`, every job passed, terraform included; database runs 50364681910 and 50390901605 (the latter the guards run).
- Image: Cloud Build `d8b84715-682b-4c83-96ea-9f9f58a6d492` (`cloudbuild-business.yaml`), digest `mw-credit-app-prod/api@sha256:6a955ba2f27ce54dce1738d6491865cdaa8d14b460c61b467f6438ff23e1aa93`. A first runner `--apply` stopped at the "exact CloudBuild source object" pre-check and deployed nothing; the manifest was completed with the build's source object and the runner then passed.
- Services sequence, with the deviation. Baseline: read `00095-7bj`, command `00101-5dv`, chat `00079-fb2` (R224 `0f1948bb`). First R225 apply at 21:25:54Z gave `00096-66t`, `00102-6zc`, `00080-fh5`. The guarded Hosting runner then refused for two reasons: no successful `ci.yml` run had executed terraform on these inputs, and the Flyway readback had been taken after the apply instead of before it. Both were cleared without changing the runner: the forced CI run above, then a rollback to R224 at 21:56:56Z (`00097-nvx`, `00103-vf9`, `00081-626`), a fresh Flyway readback at 21:58:05Z (169 rows, all successful), and an R225 re-apply at 21:59:14Z. Final: read `00098-67g`, command `00104-z86`, chat `00082-8g4`; notify `00036-qbc` and jobs `00036-rzd` unchanged on R221 `a0171d05`. Activation generations: baseline `1797441266087907`, rollback `1797631022287745`, final `1797631161048033`. All plans were 0 add, 3 change, 0 destroy (image only); `REVIEW_APP_ENABLED=true` was kept on command (the owner's instruction to leave Review as it is) and the environment lists are identical to the baseline.
- Hosting PROD: `4d9f6b7e8710020e` to `c79ad7a156945701` (release `1797631316636000`), deployed 22:01:14Z to 22:02:04Z; public version `7ca941e7a908701a1fb825e5`; readback on lm.mw-credit.com, web.app and firebaseapp.com: all 19 files equal the build. Package manifest sha256 `66782140e103a84d11833f25a2d3e1a3e414e2ab3eb36436aaed800b7d32e29f`; receipt `R225-prod-receipt.json`. The private package is outside Git (by path only).
- Verification (read-only): `/health` reports R225 `a005899a` on read, command and chat; an unauthenticated dashboard read returns 401; no errors; no payment, notification or job run.
- Drift (`component-versions.mjs drift --env prod`, run after the tag, private output `promotion-packages/r225p/drift-prod2.out`): exit 0; 7 match (pwa, read, command and chat at R225 `a005899a`; notify and jobs at R221 `7a7950d6`, verified from the image config of `a0171d05`; schema 169); 0 drift; 4 unverified, not observed (agent, grafana-dashboards, metabase-reports, vendor-postgresql); 2 info (Metabase v0.63.18.1, Grafana 13.4.0); the tool reports closure pending until the closure pull request lands. An earlier run before the tag showed 4 drifts only because the expected values still came from R224.
- Rollback: Hosting `4d9f6b7e8710020e` (release `1797441377073000`, R224); services: the activation file `production.activation.before-r225.tfvars` (R224 `0f1948bb…`); no schema to roll back.
- Not observed: signed-in screens, the installed-iPhone checks and the first real use of the Today card in PROD.

## Tag record (Dewey, 18 December 2026)
Tag `R225` (annotated, object `9be7253cc7c0478a46c4c6e781ae07dcb3fdbca2`) on `a005899abc32c105280dad9aa32c5a1297ebf5c9`, created by the Release tag workflow [run 50397823549](https://github.com/welct0407/MW-Credit-App/actions/runs/50397823549) at 22:04:06Z, with its [GitHub Release](https://github.com/welct0407/MW-Credit-App/releases/tag/R225). The tag message says "verified 18 December 2026 22:02Z".

## Closure records (Dewey)
- Deferred and still open: see Remaining work. Owner acceptance of R225 is pending.
- Component versions (`derive --release R225 --commit a005899a`): PWA frontend, API read, API command and chat service R225; database schema R224 (V169); notify, jobs and Metabase reports R221; integration agent R218 (revision 51); Grafana dashboards R204. `render --write` and `render --check` ok (R225).
- Release tracker: R225 Released, R226 Open, next unused R227. Environment inventory: the R225 PROD Hosting and Cloud Run rows, the component versions block and the header line.
- Coverage check of affected documents (UI redesign of navigation, theme, wording, lists, dashboard): `Solution_Design.md` (tab bar, payment sheet, Dashboard), `docs/Branding.md` (tokens and neutral bars), `Design/Review_Page/UX_Design.md` (tab rule), `docs/Development_Read_Service.md` and the pwa dictionary `human-api.yaml` (the four optional dashboard fields), the pwa dictionary `application.yaml` (gestures, drawer removal, quiet read) were updated in place and now say Released; `docs/Development.md` (eight Hosting settings) was corrected in B2; the PostgreSQL dictionary needs no change (no schema change). No runbook quotes a changed button name.
- Prune (18 December 2026): deleted `Change Logs/CHANGE_NOTES_R222_SAVED_DRAFTS_LIST_2026-12-16.md` (R222 fell out of the three most recent Released releases, R225, R224 and R223); its links in the tracker and the Environment inventory point to commit `a005899a`; the R222 follow-up row in Development changes is removed (its open items, the signed-in check of the list and owner acceptance of R222, are carried into the R225 follow-up row). No evidence file was pruned.
