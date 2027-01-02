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
- No deployment, VM change or promotion as part of the preparation; the DEV deployment is below.

## DEV deployment of Node, 2 January 2027 (UTC)
Authority: owner, 2 January 2027, "Update Node on DEV". PROD was not changed.

- Image: build `72ea1db8` from a clean archive of `main` `b447648c`, labelled R253 (the open release). Against the running R252 image only the Node version differs; the files the two workers load have not changed since their R228 image.
- Terraform: no differences before the change; saved plan 0 add, 5 change (images), 0 destroy; applied 16:21:55Z to 16:22:30Z; re-plan clean. No SQL, Hosting or setting change.

| Check in DEV | Result |
| --- | --- |
| `/health` of read, command and chat | R253, `b447648c` |
| 22 requests with the DEV test account, before and after | Identical: 18 answer 200 with the same content, 4 sent without required parameters are refused the same way |
| The same requests without sign-in | All refused (401) |
| A synthetic unpaid expense of 1 baht: create, edit, delete, each sent twice | Pass; the repeats change nothing and the expense is gone |
| Notification worker, called every minute | 200 |
| Errors in the log after the change | None |

Not run in DEV: a chat answer, a receipt upload, and a browser pass (the app itself did not change).

The two jobs were also started by hand at 16:33Z. The worker refused them (409, `job_boundary_changed`), as it should: it accepts a job only at its scheduled time. This shows that it starts, checks the caller and reaches its database, but not a complete run.

## PROD promotion record (R253, 2 January 2027 UTC)
Authority: owner, 2 January 2027: first "Update PROD if jobs pass", then "can we do it now without waiting?". The promotion therefore went ahead before the first complete job run on the new image.

- Package: `main` `b447648c`, the same source as DEV. Services only: no SQL, no Hosting and no setting change, so no database backup was needed and the app keeps its R252 label.
- Image: build `94e87761`, labelled R253; its smoke passed.
- Terraform: no differences before the change; saved plan 0 add, 5 change (images), 0 destroy; applied 16:34:43Z to 16:35:20Z; re-plan clean.
- `/health` of read, command and chat: R253, `b447648c`. Requests without sign-in: 401. The web address answers 200.
- Ordinary app requests after the change were answered with 200 and 204 by the new revisions. No error in the log. Two refused requests (403) to the notification worker come from a Google address range and also follow earlier deployments.
- No forced notification, job run or financial write.

## Agent VM preparation (2 January 2027 UTC)
Owner request: "Prepare the Debian VM update". Nothing on the VM was changed; it was only read.

- From the live agent commit to `b447648c`, only `pyproject.toml`, `requirements.lock` and the README differ in the agent: no code, unit, schema or catalogue change. The deploy tool's dry run found no drift on the VM.
- Rehearsed on Python 3.13 with the VM's pip version: old lock, new lock and back to the old lock, offline with hashes. Only Pillow changes, in under a second.
- Agent unit tests on the exact new lock: all 74 test files pass; 87 tests are skipped without a database. Three files first failed because the trimmed copy lacked repository files; in the full checkout they pass with both the old and the new lock.
- Procedure, including the way back: [dependency update and system restart](../integration-agent/docs/OPERATIONS.md#dependency-update-and-system-restart).
- Not rehearsed: the restart itself.

## Recovery
PROD: apply the previous activation (generation `1798782342855715`). DEV: apply the previous activation (generation `1798781803665174`). Neither needs a schema or Hosting step. Code: revert this commit. The VM was not changed.

## Open questions
None.

## Remaining work
Each step needs the owner's go-ahead. This repository is public, so the details of the live systems are kept out of this note.
- Confirm the first hourly and daily runs of the jobs workers on the new image in DEV and PROD (17:00Z and 17:05Z), then tag and close R253.
- Redeploy the Grafana bridge.
- Install the new lock on the agent VM, and check the first slips read afterwards.
- Paste the updated setup script into the cloud environment's settings. `scripts/Enter-Dev.ps1` and `Set-IdeaadminToolPath.ps1` still name the Node 24.21.0 folder installed on the Windows workstation; change them when Node is updated there.
