# Change notes — R225 Apple-style UI/UX redesign, 16 December 2026

## Purpose
Bring the PWA's navigation, theme, wording and screens in line with the Apple Human Interface Guidelines, in batches on DEV only. Owner instruction, 16 December 2026: "Go ahead with R225, engage the team and implement all the proposed changes across different batches into dev environment. After I review dev, I'll give you my feedback to further improve it."

The basis is Echo's review against the Apple Human Interface Guidelines (33 findings: 2 Critical, 7 High, 16 Medium, 8 Low; it used the community apple-design skill from the session scratchpad, not vendored) and Echo's design direction canvas (private artifact). Neither is a repository document. The owner accepted every proposal, including NAV-01 and NAV-02 below. Authority is DEV only: no PROD, no financial writes, no new tables or columns.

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
| B1 Accessibility floor and type | Text follows the iPhone text size and an in-app Text Size; system font; one type scale; contrast and naming fixes; lists do not claim empty while loading | A11Y-01, 02, 04; COLOR-03; TYPE-01, 02; FEEDBACK-01, 03 | M | `tokens.css` (new), `text-size.ts` (new), the three stylesheets, `About.tsx`, `CollectionRecords.tsx`, `ReadFailure.tsx` | `5129a168`, corrections `c6e478f5`, `5c2bb419`; verified, PR run pending |
| B2 Colour tokens and dark | Every colour is a role token; dark follows the system; tint passes in light and dark; Dashboard figures use label colour plus signal roles | COLOR-01, 02, 04, 05; A11Y-03; THEME-UX-18 to 21 (Appearance preview) | L | `tokens.css`, the three stylesheets, `theme-colour.ts`, `About.tsx`, `Dashboard.tsx`, `ManagementAnalytics.tsx`, `offline.html` (dark rule only) | To fill |
| B3 Navigation and bars | Neutral translucent bars; four tabs with More; no drawer; large titles that collapse; push and back motion; DEV tag; safe areas | NAV-01, 02, 03, 05; MOTION-01; LAYOUT-01 | L | `LiveHeader.tsx`, `MoreView.tsx` (new), `live-main.tsx`, `menu-drawer.ts` (deleted), `workspace-gestures.ts`, `live-style.css`, root `index.html`, `theme-colour.ts` | To fill |
| B4 Lists, Dashboard, forms, payment sheet | Inset grouped lists; Dashboard leads with Remaining to Collect; Receive Payment as a sheet with one success moment; +50 behind ···; inline validation | LIST-01, 02; LAYOUT-02; FORM-01 to 04; FEEDBACK-02; payment-flow COPY | L | `Sheet.tsx` and `collection-progress.ts` (new), `CollectionRecords.tsx`, `SelectedCharges.tsx`, `PaymentResult.tsx`, `Dashboard.tsx`, `LoanForm.tsx`, `live-style.css` | To fill |
| B5 Copy, charts, cash list, iPad width | Title Case and Thai pass; "This Month"; bar lists instead of pies; two-line cash rows on phone; iPad portrait column capped | COPY-01, 02; CHART-01, 02; NAV-04 | M | string literals in `apps/pwa/src`, `chat-text.ts`, `ManagementAnalytics.tsx`, `CashWorkspace.tsx`, `live-style.css` | To fill |

Never changed in any batch: command payloads and request ids, idempotency and the offline queue, command-access gating, the review step before payment, the R224 preference save, `sw.js` behaviour, money and status calculation, the five collection status names.

Key decisions:

- Token layer: one `tokens.css` holds type, colour roles, radius, spacing and motion; dark under `prefers-color-scheme`; no in-app light or dark switch.
- Tint: `deriveTheme` stays pure and returns light and dark sets; text grade 4.5:1, UI grade 3:1; environment defaults precomputed and unit-tested.
- Text scaling: `-apple-system-body` on iOS only, plus a per-device Text Size setting (Default, Large, Larger, Largest; local storage); the zoom lock stays.
- Wide layouts: tab bar up to 1050 px, sidebar from 1051 px with no More view; iPad portrait keeps the tab bar.
- Tabs: at most five (Dashboard, Collection, Borrowers, Chat or Review if enabled, More); Review goes into More when Chat is also a tab.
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

## Not run
Wide browser suite (the pull request's `Development checks` is the broad run, pending). Real installed iPhone: `-apple-system-body`, Thai on iOS fonts, VoiceOver. Known: the R182 flake was a test race with the existing scroll-to-top (test fixed); a Thai desktop sticky collapse button overlap at Largest is likely pre-existing (low).

## Recovery
Git baseline `main` `be2c10c3` (R224 closure); revert the batch commits. DEV only; PROD is untouched until a separate owner promotion.

## Open questions
None now. The owner reviews DEV and sends feedback for a further round.

## Remaining work
All batches; DEV deployment and the owner's DEV review. Wording of Thai labels and any unaccepted detail wait for that feedback.

## DEV deployment record (Forge, to fill)
To fill after each DEV deploy; pins go only in the [Environment inventory](../project/Documents/Environment_Inventory.md).
