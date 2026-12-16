# Change notes — R223 theme colour per account (V169), 16 December 2026

## Purpose
Owner request (Will): let each user choose the app's theme colour on the About page. Source: the pending task "Theme colour selection in About page", added 13 December 2026. R223 (provisional; R223 opens with the R222 closure, PR #468). Status: in development; not applied to DEV or PROD.

## Changes
Owner decisions of 16 December 2026 (Will):
- Offer an Appearance section on About with "Environment colour" (the default, today's look), 8 presets and a custom `#rrggbb`. Presets: Blue `#0b57d0`, Navy `#1f3a70`, Indigo `#3f51b5`, Teal `#0b6e78`, Violet `#5b3cc4`, Plum `#7a3b7d`, Slate `#3c4a5c`, Charcoal `#303030`.
- Save the choice per user account, not per device. Echo's per-device recommendations were superseded by this choice. The owner's choice of per-account persistence authorizes the new column.
- Scope "accent plus header": the colour fills the header and bottom navigation, tints the section and group heading fills, and drives the accent family.
- Custom colours are not restricted ("don't block, leave custom colours open"). The environment stays identifiable through the status-bar `theme-color`, the 4px environment strip at the top of the header and the DEV tag.
- The environment stays visible: the status-bar `theme-color` stays orange (DEV) or pink (PROD), as do the 4px environment strip at the top of the header and the DEV tag.

Design (Archie, Byte, Echo):
- Database: `database/migrations/V169__partner_theme_colour.sql` adds the nullable column `theme_colour` to `public."Partners"` with CHECK `^#[0-9a-f]{6}$` (null means Environment colour). It also replaces `pwa_apply_preference_v2` (the key is optional and backward compatible: absent keeps the stored value) and `pwa_preference_version_v2` (the hash includes the colour only when non-null, so existing versions do not change).
- Services: `services/contracts/preference-command.mjs` gains an optional `themeColour`; the read in `services/business/preferences.mjs` returns `themeColour`.
- PWA: `apps/pwa/src/theme-colour.ts` computes the derived colours (header text, accent text, tints) so contrast is at least 4.5:1; a light custom colour is therefore never rejected. A per-account localStorage mirror is applied before React renders, so there is no flash at start-up. Saving uses the offline-capable `preference.update`.
- UX: Echo's codes THEME-UX-1 to THEME-UX-8.
- Forge: not applicable (no infrastructure change).

Documents updated: this note, `project/Documents/PWA_Data_Model_Overview.md`, `database/README.md`, `docs/Development_Read_Service.md`, `project/Documents/Development_Changes.md`. Not changed now: `project/Documents/Release_Tracker.md` and `project/Documents/Environment_Inventory.md` change after the R222 closure merges; the Data Dictionary follows a PROD capture (see Not run).

## Checks
| Command | Result |
| --- | --- |
|  |  |

## Not run
- Data Dictionary (`public."Partners"`, the two preference functions): by convention it is updated from a PROD capture after promotion (as for R220), not from source; pending.
- Everything in the Checks table: nothing has been run for this batch yet.

## Recovery
Before promotion, revert the Git commits. After V169 is applied, the column is nullable and unused by older code, so the previous services and Hosting keep working with it present; restore the verified pre-V169 backup only for a database-level rollback ([Release recovery](../project/Documents/Rules/Release_Recovery_Runbook.md)).

## Open questions
- Deploy order at promotion, for confirmation: database first (V169, verified backup required), then the read and command services, then Hosting. Older services ignore the new column, so a service lag is safe.

## Remaining work
- Byte: V169, contract, read, PWA files and tests (one writer of source). Echo: UX review against THEME-UX-1 to THEME-UX-8. Chase: verify and fill the Checks table.
- Dewey, after R222 closure merges: the Release_Tracker row for R223 and, after promotion, the Environment Inventory pins, the PROD-capture Data Dictionary update and the promotion record.
