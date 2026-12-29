# Change notes — R248 Claude API limit US$100, 29 December 2026

## Purpose
The owner changed the Claude API subscription, so the monthly limit on the Grafana Cost page goes from US$200 to US$100. Batch state: built and checked, not in PROD yet.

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

## Not run
- DEV deployment: there is no DEV Grafana.

## Recovery
Apply the Grafana files of tag `R247`.

## Open questions
None.

## Remaining work
- PROD promotion (Grafana only) and owner acceptance.
