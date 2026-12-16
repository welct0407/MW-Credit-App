# Change notes — R224 theme colour per account (V169), 16 December 2026

## Purpose
Owner request (Will): let each user choose the app's theme colour on the About page. Source: the pending task "Theme colour selection in About page", added 13 December 2026. R224 product work. The work started as R223 and moved to R224 because R223 was frozen for the Hosting-only Saved changes scroll fix (owner-authorized PROD scope). It was held until the R222 release (tag R222 on `49bcd56c`, closure PR #469, `main` `a17a718`; `main` merged into the branch at `360f9a2`) and then until the R223 release (tag R223 on `2e107baa`, PR #470; closure PR #472, `main` `e60c613a`), at the owner's instruction. PR #471 merged `main` at the R224 merge commit (the merge commit that carries these records). Status: verified locally; PR open, awaiting Development checks; then DEV apply (V169 after a verified backup, then read and command services, then Hosting). Not applied to DEV or PROD.

## Changes
Owner decisions of 16 December 2026 (Will):
- Offer an Appearance section on About with "Environment colour" (the default, today's look), 8 presets and a custom `#rrggbb`. Presets: Blue `#0b57d0`, Navy `#1f3a70`, Indigo `#3f51b5`, Teal `#0b6e78`, Violet `#5b3cc4`, Plum `#7a3b7d`, Slate `#3c4a5c`, Charcoal `#303030`.
- Save the choice per user account, not per device. Echo's per-device recommendations were superseded by this choice. The owner's choice of per-account persistence authorizes the new column.
- Scope "accent plus header": the colour fills the header and bottom navigation, tints the section and group heading fills, and drives the accent family.
- Custom colours are not restricted ("don't block, leave custom colours open"). The environment stays identifiable through the status-bar `theme-color`, the 4px environment strip at the top of the header and the DEV tag.
- The environment stays visible: the status-bar `theme-color` stays orange (DEV) or pink (PROD), as do the 4px environment strip at the top of the header and the DEV tag.

Design (Archie, Byte, Echo):
- Database: `database/migrations/V169__partner_theme_colour.sql` adds the nullable column `theme_colour` to `public."Partners"` with CHECK `^#[0-9a-f]{6}$` (null means Environment colour). V169 patches four routines. It replaces `pwa_submit_operation_v2` (the canonical gate, which accepted exactly three preference fields; it now accepts the optional `themeColour`, placed last, and a command without it produces the same text as before, so journaled commands replay unchanged), `pwa_apply_preference_v2` (the key is optional and backward compatible: absent keeps the stored value, JSON null clears it to the environment colour) `pwa_preference_version_v2` (the hash includes the colour only when non-null, so existing versions do not change) and `pwa_apply_management_v2` (the partner version excludes the theme colour).
- Services: `services/contracts/preference-command.mjs` gains an optional `themeColour`; the read in `services/business/preferences.mjs` returns `themeColour` through `to_jsonb(p)->>'theme_colour'`, so integration tests pinned to older migrations read null. The chat planner never sends `themeColour`; `services/chat/assets/schema-digest.json` was regenerated.
- PWA: `apps/pwa/src/theme-colour.ts` computes the derived colours (header text, accent text, tints) so contrast is at least 4.5:1; a light custom colour is therefore never rejected. Header text on a custom colour is white if it reaches 4.5:1, otherwise `#202124` if it reaches 4.5:1, otherwise whichever of white or black gives more contrast; a full RGB grid at step 15 reaches 4.5:1 for both the on-fill text and the accent on its soft tint. An unsaved theme choice belongs to one account and is ignored for any other. A per-account localStorage mirror is applied before React renders, so there is no flash at start-up. Saving uses the offline-capable `preference.update`. Read-only users have no picker, because preference saving needs command access; the picker shows only when signed in with command access.
- Header border: the live app header has no border today (`.live-shell .topbar{border:0}`), so the 4px environment-colour strip is drawn only while a theme colour is set, as an inset shadow, so the header height is identical with and without a theme. The default look is unchanged.
- Partner version: the theme colour is excluded from the partner management version in both places (`services/business/management.mjs` hashes `to_jsonb(p)-'theme_colour'`, and SQL does the same in `pwa_apply_management_v2`). The upgrade therefore changes no partner version, and a theme change never conflicts with a partner edit.
- Tests: new SQL test files `scripts/database/Test-ThemeColour-Before.sql` and `scripts/database/Test-ThemeColour.sql`, wired into `scripts/database/Test-CI.ps1` on both CI routes; the `Test-DevTestPartner.sql` expectation is updated; new unit test `tests/unit/partner-version-theme.test.mjs`.
- UX: Echo's codes THEME-UX-1 to THEME-UX-8. Echo's visual check at `bb0713f` found THEME-UX-9 (must-fix: the picker layout was overridden by `.borrower-record` rules) and THEME-UX-10, 11 and 12; all are fixed in `9ff384a`, together with the new `--theme-strip-separator` variable and the compact-row e2e assertion. Echo's re-check on `360f9a2` is pending.
- Forge: not applicable (no infrastructure change).

Code commit: `bb0713f` (Byte). Documents updated: this note, `project/Documents/PWA_Data_Model_Overview.md`, `database/README.md`, `docs/Development_Read_Service.md`, `project/Documents/Development_Changes.md`. Also updated: `project/Documents/Release_Tracker.md`. `project/Documents/Environment_Inventory.md` changes after promotion; the Data Dictionary follows a PROD capture (see Not run).

## Checks
| Command | Result |
| --- | --- |
| `npm run lint` | The same two pre-existing findings (`1040b00`, Byte) |
| `npm run typecheck` | Pass (`1040b00`, Byte) |
| Focused unit tests | 32 pass, 0 fail, 1 skip (`1040b00`, Byte) |
| `npm test` (full) | 1593 pass, 0 fail, 1 skip (`1040b00`, Byte) |
| Theme SQL test (`Test-ThemeColour.sql`, disposable) | Pass (`1040b00`, Byte) |
| Full `Test-StatementBatch` on disposable | Pass; 169 migrations, schema matches `public-functions.sql` (`1040b00`, Byte) |
| e2e V169, desktop and mobile Chromium | 2 passed (`1040b00`, Byte) |
| `npm run check:docs` | Pass (records commit after `1040b00`) |
| Visual check (Echo) at `bb0713f` | THEME-UX-9 to 12 found, fixed in `9ff384a` |
| Visual re-check (Echo) at `360f9a2` (iPhone WebKit; desktop Chromium while HEAD was `6a63fc2`, records only) | THEME-UX-9 to 12 pass; Thai at 430px passes; no new findings |
| Final review (Chase), `bb0713f..9ff384a` and the merged tree `360f9a2` | Pass, no findings; the R2 hash text is consistent between `management.mjs` and `pwa_apply_management_v2` |
| `npm run typecheck` at `360f9a2` (Chase) | Pass |
| `npm test` at `360f9a2` (Chase) | 1599 tests, 1598 pass, 0 fail, 1 skip |
| e2e V169 at `360f9a2`, mobile and desktop Chromium (Chase) | Pass |
| Reused by Chase | lint, focused unit tests, theme SQL and full `Test-StatementBatch` from Byte at `1040b00` and `9ff384a` |
| PR #471 `Development checks` on `d591dfb` | Pass: all shards including the iPhone and iPad WebKit shards, database rebuilds, lint, test; mergeable clean |
| Re-check on the R224 merge | Pending (CI on the next push) |

## Review
Chase's review of `bb0713f`: D1, R1, R2, R3 and N2 are fixed in `1040b00`. N1 (the Dashboard `#1a73e8` and the `#2563eb` focus outlines) is left unchanged by intent.

## Not run
- Data Dictionary (`public."Partners"`, the two preference functions): by convention it is updated from a PROD capture after promotion (as for R220), not from source; pending.
- iPhone WebKit for the new e2e: `phase5-final-ui-independent.spec.ts` skips WebKit ("Launches Chromium directly") and only Chromium is installed in this session.
- The phase6-management integration test and the en_US collation SQL run: not run locally; the PR's CI covers both.
- Echo did not check the R222 Saved changes screen under a theme (no fixture with a saved change).
- WebKit for the V169 e2e (the phase5 spec skips WebKit by design) and real devices: unverified.
- The pull request's `Development checks` (including the en_US collation): pending.

## Recovery
Before promotion, revert the Git commits (`bb0713f`, `1040b00`, `9ff384a` and the records). After V169 is applied, the column is nullable and unused by older code, so the previous services and Hosting keep working with it present; restore the verified pre-V169 backup only for a database-level rollback ([Release recovery](../project/Documents/Rules/Release_Recovery_Runbook.md)).

## Open questions
- None. Deploy order at promotion (confirmed by Byte): database first (V169, verified backup required, before any service that sends `themeColour`), then the read and command services, then Hosting.

## Remaining work
- Byte: V169, contract, read, PWA files and tests (one writer of source). The PR's `Development checks`, then the DEV apply.
- Dewey, after promotion: the Environment Inventory pins, the PROD-capture Data Dictionary update and the promotion record.
