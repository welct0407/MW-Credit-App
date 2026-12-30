# Change notes — the resource monitor keeps the MW Wallet DEV server awake, 30 December 2026

## Purpose
Owner request (30 December 2026): find out why MW Wallet, a separate app, shows "Connecting" so long when the loan app does not. Cause, measured: Cloud Run stops the wallet's idle server, while the resource monitor's `/health` calls every 2 minutes keep the loan app's servers running. The owner approved letting the monitor call the wallet's DEV server too. No release number; nothing of the loan app changes.

## Changes
- `project/scripts/monitoring/debian-health.py`: `keep_awake` calls the wallet DEV API's `/health` once per run, without credentials, in the existing concurrent block (one more worker). The answer is dropped: no component, no export, no alert.
- `project/scripts/monitoring/test_debian_health.py`, `project/scripts/monitoring/README.md`: tests and description.
- `project/Documents/Environment_Inventory.md`: host monitor row.

## Checks
| Command | Result |
| --- | --- |
| `python3 -m unittest test_debian_health test_hosting_health` | 110 OK, 3 skipped |

## Not run
- `Development checks`: no pull request yet.

## Deployment record (30 December 2026 UTC)
Host `vm-mw-credit-agent`, as `codex-cloud` through `mw-debian-ssh`, from branch commit `95f2e68` (not merged).
- Gate: the live file equalled `main` (sha256 `0e811a49d4334f85d0861b6f95a8c34369c6517d8117b3e4f08ef983b60288de`).
- Backup: `/opt/mw-resource-monitoring/debian-health.before-wallet-20261230.py`.
- Installed about 02:34:13Z, root:root 0644, sha256 `8ff40f5538bc75c1a1944c8a065892f895092f19360a222cd91ec48e599f911c`. No unit change.
- First run with it 02:36:18Z: success. All 22 health components 1 and 11 timing groups, as in the runs before. The wallet's log shows one call per run since then.

## Recovery
`sudo cp -p /opt/mw-resource-monitoring/debian-health.before-wallet-20261230.py /opt/mw-resource-monitoring/debian-health.py`, and revert the commit.

## Open questions
- Merge to `main`: until then, a later monitor update installed from `main` would remove the call.

## Remaining work
- The merge.
