# Change notes: shared settings for MW Wallet DEV, 26 December 2026

## Purpose
MW Wallet (repository `welct0407/MW-Personal-Financials`) is a separate app that uses this project's sign-in, database server and DNS zone. The owner approved its online DEV version, including these shared changes, on 26 December 2026.

## Changes
- `infrastructure/dev/auth-read.tf`: two addresses added to the fixed `authorized_domains` list, `dev-wallet.mw-credit.com` and `mw-personal-financials-dev-737787224638.web.app`.
- `infrastructure/ecosystem-shared/README.md`, `project/Documents/Environment_Inventory.md`: the new consumer and who owns what.

## Checks
Applied live, each from its reviewed saved plan:

| Step | Result |
| --- | --- |
| Sign-in list (plan with `-target=google_identity_platform_config.dev` and both PROD domains in `additional_authorized_domains`) | 0 added, 1 changed, 0 destroyed. Read back: exactly the two additions, none removed, every other sign-in setting identical |
| DNS (two records for `dev-wallet.mw-credit.com`) | 2 added, 0 changed, 0 destroyed; moved out again, see below |
| Shared database server (from the other repository) | One database, two closed roles and one IAM login added. All other databases, roles, memberships and settings identical before and after. No restart |
| `lm.mw-credit.com`, `dev-lm.mw-credit.com` | Both answer 200 |

## Moved to the wallet's own repository, 30 December 2026
The owner decided that only what has to be shared stays here.
- **DNS records:** imported there, then taken out of this repository's `development-dns` state (`state rm`; the records themselves stayed). This root's plan against `main` shows no change.
- **Resource monitor:** `debian-health.py` on `vm-mw-credit-agent` called the wallet's `/health` for part of that day (branch commit `95f2e68`, never merged). The file of `main` was put back; the wallet has its own timer.

## Not run
- A full plan of `infrastructure/dev`; only the sign-in configuration was planned and applied.
- A real sign-in to the loan app after the change.

## Recovery
Remove the two list entries, plan as above (exactly those removals), and apply.

## Open questions
None.

## Remaining work
None after the merge. Until then a deployment from `main` that applies `infrastructure/dev` would remove the two entries, and sign-in to MW Wallet DEV would stop.
