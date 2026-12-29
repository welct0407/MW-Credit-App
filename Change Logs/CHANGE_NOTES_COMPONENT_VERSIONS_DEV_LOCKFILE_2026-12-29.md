# Change notes — Component versions and development-only lockfile changes, 29 December 2026

## Purpose
The component table of R248 listed the five API services as changed although only Grafana was. The version tool counted every `package-lock.json` change as a service change, and PR #526 had updated two development packages (vite, re2js). The API image runs `npm ci --omit=dev`, so they never reach a service.

## Changes
- `scripts/promotion/component-versions.mjs`: a lockfile change that touches only packages marked `dev: true` in both commits, with `package.json` unchanged or changed in `scripts` only, changes no API service. A runtime, optional or `devOptional` package, another lockfile version, a missing or an unreadable lockfile still changes all five.
- The promotion runner is unchanged on purpose: its shared derivation (`generic-roles.mjs`) still counts every lockfile change when it decides which services to deploy, so it can only deploy too much.
- The component table in the [Environment inventory](../project/Documents/Environment_Inventory.md#component-versions) is rendered again for R248: read, command and chat R247, notify and jobs R228. The exception sentence in its header is removed.
- Tests, `scripts/promotion/README.md` and the R248 change note.

## Checks
| Command | Result |
| --- | --- |
| `node --test tests/unit/component-versions.test.mjs tests/unit/business-hosting-delivery.test.mjs` | Pass |
| `npm run typecheck`, `npx biome lint` on the changed files | Pass |
| `derive` for R200, R228 and R247 before and after | Identical |
| `derive` for R248 | Only Grafana dashboards changed |
| `render --check`, `npm run check:docs` | Pass |

## Not run
- No deployment, and no tag or GitHub Release was changed.

## Recovery
Revert the commit and render the table again.

## Open questions
None.

## Remaining work
None.
