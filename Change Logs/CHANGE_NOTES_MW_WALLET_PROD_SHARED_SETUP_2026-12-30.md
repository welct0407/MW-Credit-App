# Change notes: shared settings for MW Wallet PROD, 30 December 2026

## Purpose
MW Wallet (repository `welct0407/MW-Personal-Financials`) is a separate app that uses this project's sign-in, database server and DNS zone. The owner asked for its first PROD release, 1.0.0, on 30 December 2026 and approved the merge of this change.

## Changes
- `infrastructure/dev/auth-read.tf`: two addresses added to the fixed `authorized_domains` list, `wallet.mw-credit.com` and `mw-personal-financials-prod-737787224638.web.app`.
- `infrastructure/ecosystem-shared/README.md`, `project/Documents/Environment_Inventory.md`: the new consumer, who owns what, and that each wallet API reads two pages of this app's command service of the same environment with the signed-in person's own token (owner decisions, 28 and 30 December 2026).

No code of the loan app changes, and no release of it is needed.

## Checks
| Step | Result |
| --- | --- |
| Sign-in list (plan with `-target=google_identity_platform_config.dev` and both PROD domains in `additional_authorized_domains`) | Applied from the reviewed saved plan: 0 added, 1 changed, 0 destroyed. Read back: exactly the two additions, none removed, every other sign-in setting identical |
| Backup before the first change on the shared server | `1798636941407`, on demand, successful |
| Shared database server (from the other repository) | One database, two closed roles and one IAM login added. All other databases, roles and memberships identical before and after. No restart |
| `lm.mw-credit.com`, `dev-lm.mw-credit.com` | Both answer 200 |

## Not run
- A full plan of `infrastructure/dev`; only the sign-in configuration was planned and applied.
- A real sign-in to the loan app after the change.

## Recovery
Remove the two list entries, plan as above (exactly those removals), and apply. Sign-in to MW Wallet PROD then stops.

## Open questions
None.

## Remaining work
None after the merge. Until then a deployment from `main` that applies `infrastructure/dev` would remove the two entries, and sign-in to MW Wallet PROD would stop.
