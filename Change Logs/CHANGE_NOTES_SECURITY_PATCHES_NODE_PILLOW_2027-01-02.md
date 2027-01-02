# Change notes — security patches for Node and Pillow, 2027-01-02

## Purpose
Routine dependency maintenance: bring Node and the integration agent's Pillow to their current patched versions, and audit the Python packages regularly. The owner approved preparing the updates on a branch, without deployment.

## Changes
- Node 24.21.0 to 24.24.0: `.nvmrc`, `Dockerfile` (API image) and `NODE_VERSION` in `project/scripts/cloud-session-setup.sh`.
- Node 24.19.0 to 24.24.0, with the new image digest: `Dockerfile` and `deploy/bootstrap.Dockerfile` in `project/scripts/monitoring/grafana-mcp-bridge`.
- Pillow 11.3.0 to 13.1.0: `integration-agent/pyproject.toml` and `requirements.lock`. No other package in the lock changed. 13.1.0 was published on the day of this change; it was chosen over 13.0.0 because it fixes one more critical and six more high findings.
- `.github/workflows/python-audit.yml` (new): `pip-audit` on the agent's lock, weekly and when the lock changes. It is separate from `ci.yml`, so a finding never blocks an unrelated app pull request.
- `docs/Development.md` and `project/Documents/Development_Changes.md`: describe the new audit and the open deployment.

Behaviour to know about: since Pillow 13.0.0, `resize` and `thumbnail` resample vertically first. A tall picture reduced for the AI reader (long side over 1,600 pixels) therefore differs slightly from before. The stored pixel hash is taken before that step and does not change. The bytes of the canonical PNG do change (other compression); nothing stores or compares them.

## Checks
All on the working tree of this commit, in a cloud session, with Node 24.24.0 and Python 3.13.

| Command | Result |
| --- | --- |
| `npm run check` | Pass: 1,758 of 1,759 unit tests, 1 skipped; type check and both builds |
| `npm run lint` | Pass, 0 errors; 1 warning and 1 info |
| `npm audit --omit=dev --audit-level=moderate` | Pass; 1 low finding (`@grpc/grpc-js`) |
| Bridge: `npm test`, the three `deploy/test_*.py`, `npm audit --omit=dev --audit-level=moderate` | Pass, 78 of 78 tests |
| `python -m unittest discover -s tests` in `integration-agent` | Pass, 1,535 run, 87 skipped (the PostgreSQL lab suites and an optional font) |
| `pip-audit` 2.10.1 on the lock | New lock: no known vulnerabilities. Old lock: fails, as it should |
| `canonical_image` with Pillow 11.3.0 and 13.1.0 on 129 synthetic JPEG, PNG and WebP pictures | All 129 pixel hashes identical |
| Synthetic Thai slip (1179×2556) reduced with both versions | Mean difference 0.08 of 255, largest 16 |
| `docker build` of the API, bridge and bootstrap images | Pass; API modules load and the bridge's 78 tests pass inside the image with no network |
| `npm run check:docs` | Pass, 0 failures |

## Not run
- Browser, Terraform, database and PostgreSQL lab suites: left to the pull request's CI run, under the lean check routine.
- Reading real slips with the new Pillow. No borrower picture was used.
- The new workflow on GitHub. Its command was run locally.
- No deployment, VM change or promotion.

## Recovery
Revert this commit. Nothing was deployed.

## Open questions
None.

## Remaining work
Each step needs the owner's go-ahead. This repository is public, so the details of the live systems are kept out of this note.
- Deploy the new images to DEV, then to PROD, for every service, and redeploy the Grafana bridge.
- Install the new lock on the agent VM, and check the first slips read afterwards.
- Paste the updated setup script into the cloud environment's settings. `scripts/Enter-Dev.ps1` and `Set-IdeaadminToolPath.ps1` still name the Node 24.21.0 folder installed on the Windows workstation; change them when Node is updated there.
