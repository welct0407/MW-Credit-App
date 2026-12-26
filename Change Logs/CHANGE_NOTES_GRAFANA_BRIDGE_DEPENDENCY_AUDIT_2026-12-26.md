# Change notes — Grafana bridge dependency audit, 26 December 2026

## Purpose
`npm audit --omit=dev --audit-level=moderate` in `project/scripts/monitoring/grafana-mcp-bridge` reported 10 findings (1 critical, 8 moderate, 1 low). The bridge workflow runs that audit, so it would fail on the next bridge change. The owner asked for updates within the current major versions, without a deployment.

## Changes
- `project/scripts/monitoring/grafana-mcp-bridge/package-lock.json` only; `package.json` is unchanged. Nine of the 10 findings are cleared. One moderate finding stays (see Open questions).

| Package | Before | After | Released | Note |
| --- | --- | --- | --- | --- |
| `hono` | 4.13.12 | 4.13.26 | 12 December 2026 | Oldest release that clears all six advisories |
| `@hono/node-server` | 1.19.17 | 1.19.19 | 11 November 2026 | Clears GHSA-jpvv-r467-5p4w, not GHSA-rmxm-3fg6-px4f |
| `koa` | 3.2.1 | 3.3.1 | 17 December 2026 | The only fixed 3.x release |
| `on-finished` | 2.4.1 | 2.4.2 | 22 October 2026 | Required by `koa` 3.3.1 |
| `google-gax` (copy under `firestore-api`) | 5.0.8 | 5.0.4 | 1 October 2025 | A step back, see below |
| `gcp-metadata` (same place) | 8.1.4 | 8.1.2 | 30 October 2025 | A step back, see below |
| `cross-spawn`, `glob`, `minimatch`, `rimraf`, `gaxios` 7.1.3 and their helpers | present | removed | | Nothing requires them any more |

- `glob` 10, `minimatch` 9 and `rimraf` 5 have no fixed release. `google-gax` 5.0.5 to 5.0.8 needs `rimraf`, and 5.0.8 is the newest 5.x, so the way out within major 5 is 5.0.4, the choice `npm audit fix` also makes. The Firestore client itself uses the separate `google-gax` 6.10.0, which is unchanged.
- The deployed bridge stays unchanged until a separately authorized deployment. This note does not authorize one. The running version is in the [Environment Inventory](../project/Documents/Environment_Inventory.md#latest-verified-deployments).

What the deployed bridge can reach. Its image was built from `d428e04`, whose lockfile is identical to the one audited here, so it holds the "Before" versions:

| Finding | In the deployed bridge |
| --- | --- |
| `cross-spawn` (critical) | Not reachable. Installed but never loaded, and the flaws are Windows only; the image is Linux |
| `glob`, `minimatch`, `rimraf` | Not reachable. Installed but never loaded |
| `gaxios` 7.1.3, `gcp-metadata`, `google-gax` 5 | Loaded, but flagged only because they list `rimraf`. They never load it |
| `hono` | Not reachable. Never loaded; only the unused static-file module of `@hono/node-server` imports it |
| `@hono/node-server`, GHSA-rmxm-3fg6-px4f (`serveStatic`) | Not reachable. The bridge serves no static files and never loads that module |
| `@hono/node-server`, GHSA-jpvv-r467-5p4w (backslash in path) | The affected code runs on `/mcp`, but gives an attacker nothing. The flaw bypasses path rules in a proxy in front; the bridge checks the access token itself after reading the path. `/x\..\mcp` without a token gets 401 |
| `koa` (Host header) | Koa runs on `/oauth`, but the bridge first requires the exact configured Host and drops `X-Forwarded-Host`. Hosts with a backslash, slash, `?` or `#` get 400 before Koa |

None of the 10 findings is exploitable in the deployed bridge, so they give no reason for an urgent deployment.

## Checks
All on the working tree of this commit, over `12a50cda`, in the bridge directory unless stated.

| Command | Result |
| --- | --- |
| `npm ci --ignore-scripts --no-audit --no-fund` | Pass |
| `python3 deploy/test_owner_bootstrap.py` | Pass, 27 tests, 1 skipped |
| `python3 deploy/test_cloud_shell_seed.py` | Pass, 16 tests |
| `python3 deploy/test_cloud_shell_google_identity.py` | Pass, 10 tests |
| `npm test` | Pass, 78 of 78 (78 of 78 before the change too) |
| `npm audit --omit=dev --audit-level=moderate` | **Fail, exit 1**: 1 moderate, `@hono/node-server`, GHSA-rmxm-3fg6-px4f. It was 10 findings |
| `npm run estimate` | Pass |
| `docker build` of `Dockerfile` | Pass, with host networking and the documented `build-ca` secret for this session's proxy |
| `docker build` of `deploy/bootstrap.Dockerfile` | Pass |
| `docker run --network none ... node --test test/*.test.mjs` in the built image | Pass, 78 of 78; the five removed packages are absent from the image |
| `tools/test-browser-consent.py` (not in the workflow; run because `koa` changed) | Pass, 8 of 8 scenarios; Chromium path adjusted for this session |
| Run-time module list and malformed-request probe on the old tree (scratch scripts) | Results in the table above |
| `npm run check:docs` (repository root) | Pass, 0 failures, 0 warnings |

## Not run
- The workflow's `windows-bootstrap` job: no Windows machine here. No file it tests changed.
- Live Firestore, Google sign-in and ChatGPT connection: these are deployment acceptance checks.
- Deployment: not authorized.

## Recovery
Revert this commit. Nothing deployed changes either way.

## Open questions
- May `@hono/node-server` move from 1.x to 2.x? No 1.x release fixes GHSA-rmxm-3fg6-px4f, so the workflow's audit step stays red until it does. The change is `@modelcontextprotocol/node` 2.1.0 to 2.1.2 in `package.json` (same major, 23 October 2026, accepts either line) and `@hono/node-server` 2.1.11 (20 November 2026) in the lockfile. Tried in a scratch copy: audit 0 findings, `npm test` 78 of 78. Not applied, because it crosses a major version.

## Remaining work
The decision above. The fixes reach production only with a separately authorized deployment.
