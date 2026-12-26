# Change notes — Grafana MCP bridge npm audit, 2026-12-26

## Purpose
The bridge's own lockfile had 10 audit findings (1 critical, 8 moderate, 1 low), so its workflow would have failed on the next change there. This clears them in source; the deployed bridge is unchanged.

## Changes
- `project/scripts/monitoring/grafana-mcp-bridge/package.json`: `@google-cloud/firestore` 9.3.1 to 9.4.1 and `@modelcontextprotocol/node` 2.1.0 to 2.1.2, both exact pins. `@modelcontextprotocol/server` stays at 2.4.0.
- `package-lock.json` there: `koa` 3.2.1 to 3.3.1, `hono` 4.13.12 to 4.13.27, `@hono/node-server` 1.19.17 to 2.1.13 (a major version that `@modelcontextprotocol/node` 2.1.2 accepts), and `google-gax` 6.10.0 to 6.18.1 with its helpers. The second, older `google-gax` 5 and its `rimraf`, `glob`, `minimatch` and `cross-spawn` are gone. Every version was published before 19 December 2026.
- `npm audit fix` alone was not used: it lowered `google-gax` 5.0.8 to 5.0.4 and left one `@hono/node-server` finding open.
- `project/Documents/Development_Changes.md` and the [root audit note](CHANGE_NOTES_NPM_AUDIT_DEV_PACKAGES_2026-12-26.md): point to this note.

Reach in the deployed bridge, from reading the source: none of the findings looks exploitable. `cross-spawn` is Windows only and the bridge runs on Linux. The bridge uses no `hono` routing, static files or form validation, and no file matching. `src/app.ts` refuses a request whose Host header is not the bridge's own, which already blocks the `koa` finding.

## Checks
All on the working tree of this commit, in a cloud session.

| Command | Result |
| --- | --- |
| `npm audit` and `npm audit --omit=dev --audit-level=moderate` | Pass, 0 vulnerabilities |
| `npm audit signatures` | Pass |
| `npm test` | Pass, 78 of 78, the same as before the change |
| `python3 deploy/test_owner_bootstrap.py`, `test_cloud_shell_seed.py`, `test_cloud_shell_google_identity.py` | Pass (1 bootstrap test skipped) |
| `npm run estimate` | Pass |
| `tools/test-browser-consent.py` | Pass, with the session's Chromium instead of `/usr/bin/chromium` |
| `FirestoreStore` against the Firestore emulator 1.19.8, synthetic data | Pass with 9.3.1 and 9.4.1: transactions, rollback, concurrent updates, queries, count, delete |
| `npm run check:docs` | Pass, 0 failures |

## Not run
- Both Docker builds, the packaged-runtime test and the Windows job: left to the pull request's CI run.
- Real Firestore, Google sign-in and the ChatGPT connection: deployment acceptance checks. No deployment or promotion.

## Recovery
Revert this commit. The deployed bridge still runs its earlier image, so nothing live needs undoing.

## Open questions
Whether to deploy the updated bridge now or with its next change.

## Remaining work
The deployed bridge keeps the old packages until a separately authorized deployment.
