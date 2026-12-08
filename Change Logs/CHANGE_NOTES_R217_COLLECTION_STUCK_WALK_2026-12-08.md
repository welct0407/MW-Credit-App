# Change notes — R217 collection stuck after a torn walk, 8 December 2026

## Purpose
The owner's PROD troubleshooting file of 8 December 2026, 12:14 Bangkok, showed the header "Collection not updated" continuously on the owner's iPhone (R216 build) while every other domain was fine: the collection domain failed each cycle at the apply stage with a stored partial walk, after the source data changed during a multi-chunk walk. R217 stops a locally unapplicable walk chunk from being retried forever.

Authority: owner instruction of 8 December 2026 (Asia/Bangkok), "fix it and push to prod / engage the team to work on it", scoped PROD approval for this fix (expected PWA Hosting only, DEV first, then PROD).

## Changes
- `apps/pwa/src/offline-dataset.ts`: when a chunk after the first cannot be applied onto the saved partial, the partial is forgotten and the domain's walk restarts once from the start. The restart is quiet: one `dataset-retry` event, counted as a failure in diagnostics, and it does not use the R163 quiet retry; a second failure shows in the header with back-off. A first-chunk failure never restarts, and a Full sync stays forced across the restart. A phone already stuck heals on its first check after the deploy.
- Same file, second defect: a partial patched in memory is never saved or resumed after a failure, so the walk resumes from the durable cursor and no row is duplicated; the flag is cleared after a successful commit.
- `tests/unit/offline-dataset-coordinator.test.mjs`: cases A to D.
- Root cause: `borrowerUpcomingEvents` appends at `[key,'previews',<index>,'items']`; the index comes from the current chunk but `previews` came from an earlier chunk, so after source changes the append throws "Invalid dataset patch" (code `client`, stage `apply`) and every retry resumed the same cursor. Only collection has index paths.
- No server, SQL, infrastructure or visible text change; scope is PWA Hosting only. Echo: not applicable.
- Records: this note, `project/Documents/Development_Changes.md`, `project/Documents/Release_Tracker.md`, the offline sync paragraph in `project/Documents/Solution_Design.md`.

## Checks
| Command | Result |
| --- | --- |
| biome lint | Pass (exit 0), `580fb49e` |
| typecheck | Pass (exit 0), `580fb49e` |
| coordinator unit test | Pass, 79/79 (adds cases A to D), `580fb49e` |
| other offline unit files | Pass, 196/196, `580fb49e` |
| `npm test` | 1574 of 1575 pass, one not counted (Chase is identifying it), `580fb49e` |
| `vite build --mode synthetic` | Pass (exit 0), `580fb49e` |
| Chase review | Pending |
| PR `Development checks` | Pending |

## Not run
The wide browser suite is left to the pull request's `Development checks` run (lean check routine). Echo's visual check is not applicable. No server, SQL or Terraform check, because none changed.

## Recovery
Redeploy the previous (R216) PWA Hosting version recorded in the PROD Hosting entry of the [Environment Inventory](../project/Documents/Environment_Inventory.md), or revert the R217 code commit; nothing else changed, so no database or service recovery is needed.

## Open questions
None so far.

## Remaining work
Design (Archie), change and tests (Byte), verification (Chase), DEV deploy and PROD promotion with its record (Forge), owner acceptance.

## PROD promotion record
To be filled by Forge.
