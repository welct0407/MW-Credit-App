# Change notes — npm audit findings in development packages, 2026-12-26

## Purpose
On 26 December 2026 `npm audit` reported vite 7.3.7 (critical, GHSA-p4f5-76q4-ffq7) and re2js 2.8.6 (high, GHSA-gg6h-894w-4m9c). The CI audit showed neither, because both are development packages and it runs with `--omit=dev`.

## Changes
- `package-lock.json`: vite 7.3.7 to 7.3.8 and re2js 2.8.6 to 2.8.8. No other package changed. `package.json` and its `overrides` are unchanged, because the existing ranges already allow both versions. re2js 2.8.8 is the last 2.8 patch; the newest 2.x (2.13.1) was one day old.
- `.github/workflows/ci.yml`: the `check` job gets a second audit step, `npm audit --audit-level=high`, which covers all packages. The first step keeps its exact text, because `scripts/promotion/deploy-business-hosting.mjs` requires it by name.
- `docs/Development.md` and `project/Documents/Development_Changes.md`: describe the two audit steps.

Where the packages reach:
- re2js comes from `firebase` 12.19.0 through `@firebase/firestore` 4.17.2. The app imports only `firebase/app` and `firebase/auth`, so neither re2js nor `@firebase/firestore` is in the synthetic, live-dev or live-prod bundle.
- The API image installs with `npm ci --omit=dev`, which leaves out vite, `firebase` and re2js. The `@google-cloud/firestore` that `firebase-admin` brings in does not use re2js.
- vite runs only on a developer machine or in a build. The `dev` scripts bind to 127.0.0.1, so the development server is not exposed to the network by default.

## Checks
All on the working tree of this commit, in a cloud session.

| Command | Result |
| --- | --- |
| `npm audit` | Pass, 0 vulnerabilities (before: 1 critical, 1 high) |
| `npm audit --omit=dev --audit-level=moderate` | Pass, 0 vulnerabilities |
| `npm audit signatures` | Pass, 276 packages have verified registry signatures |
| `npm run build` and `vite build --mode live-dev` | Pass; both outputs are byte-identical to the build with vite 7.3.7 |
| `node --test tests/unit/*.test.mjs`, in two shards | Pass, 1,757 of 1,758, 1 skipped, the same as before the change |
| `npm run build:live-dev` | Pass, without the DEV Firebase configuration file, as in CI |
| `npm run lint` | Pass, 0 errors; 1 warning and 1 info in files this change does not touch |
| `npm run test:monitoring` | Pass |
| `npm run check:docs` | Pass, 0 failures |
| Module list of the synthetic, live-dev and live-prod builds | No re2js and no `@firebase/firestore` |

## Not run
- Browser, database and Terraform suites: left to the pull request's CI run, under the lean check routine.
- No deployment or promotion.

## Recovery
Revert this commit. Nothing was deployed.

## Open questions
None.

## Remaining work
- `project/scripts/monitoring/grafana-mcp-bridge` has its own lockfile, and its production audit reports 10 findings (1 critical in cross-spawn, Windows only; 8 moderate; 1 low). Its workflow will fail on the next change there. It is a separate component and was not changed here. Fixed in source later the same day ([change note](CHANGE_NOTES_GRAFANA_BRIDGE_NPM_AUDIT_2026-12-26.md)).
