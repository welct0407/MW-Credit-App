# Change notes — R248 Claude API limit US$100, 29 December 2026

## Purpose
The owner changed the Claude API subscription, so the monthly limit on the Grafana Cost page goes from US$200 to US$100. Batch state: Released to PROD on 29 December 2026 (PR #529, tag `R248`).

## Changes
- **Grafana** `mw-cost`: tile 65 is titled "Claude API · US$100 limit" and "Limit used" is the share of US$100; the texts that name the limit follow. The colours are unchanged: orange from 80 % (now US$80), red from 100 %. `DASHBOARD_RELEASE` is `R248`, so the other four dashboards change only in their tag.
- Tests, the dashboard guide, the operating reference and the release records.

This is a display only. It does not set or enforce a spending limit at Anthropic, and no alert reads it.

## Checks
| Command | Result |
| --- | --- |
| The scripts of `npm run test:monitoring` | Pass |
| `node scripts/promotion/component-versions.mjs check-source` | Pass |
| `npm run check:docs` | Pass, 0 failures |
| PR #529: `Development checks` 52441309759 | Pass; e2e not needed (no app change) |

## Not run
- DEV deployment: there is no DEV Grafana.

## Recovery
Apply the Grafana files of tag `R247`.

## Open questions
None.

## Remaining work
- Owner acceptance.

## PROD promotion record (main session, 29 December 2026 UTC)
Owner instruction: "Release R248 to PROD". Grafana only: no SQL, service, Hosting, agent, alert, financial write, forced notification or job run.
- Freeze: `main` `14d6cee050590e4b040e707fc4d3d5848e6bfeac` (PR #529, tested head `8042107f`, identical tree), 03:34Z; baseline R247 `899d2e4f`.
- Grafana: saved plan 0 add, 5 change, 0 destroy (sha256 `1f75c06f…`; reviewed: on `mw-cost` tile 65 and the four panels that name the limit, on the other four only the release tag), applied 03:34:35Z to 03:34:49Z; re-plan clean.
- Verification: the live tile is titled "Claude API · US$100 limit" and its query answers US$41.73 and 42 %; no text on the Cost page names US$200; the five dashboards carry `release:R248`; all 29 alert rules are healthy and inactive.
- Not verified: a look at the tile in a signed-in browser.
- Evidence (private): `promotion-packages/r248p/` in the operator bucket; receipt `promotion-receipts/R248-prod-receipt.json`.

## Tag record
Tag `R248` on `14d6cee050590e4b040e707fc4d3d5848e6bfeac`, created by the Release tag workflow ([run 52442134619](https://github.com/welct0407/MW-Credit-App/actions/runs/52442134619)).

## Closure records
R248 Released, R249 Open, next unused R250. Component versions rendered from the tag. The generated table (also in the GitHub Release) lists the five API services as changed in R248: the tool counts every `package-lock.json` change since tag `R247`, and PR #526 updated two development packages that are not in the API image. No service was built or deployed; read, command and chat stay on R247 and notify and jobs on R228, so `drift` reported the services. Corrected on 29 December 2026: the [version tool](CHANGE_NOTES_COMPONENT_VERSIONS_DEV_LOCKFILE_2026-12-29.md) no longer counts such a change, and the inventory table shows R247 and R228; the published GitHub Release keeps the first table. Deleted, outside the retention window, with links repointed to `14d6cee0`: `Change Logs/CHANGE_NOTES_R245_NET_WRITE_OFFS_2026-12-25.md`.
