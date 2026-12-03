# Change notes — integration agent Review page projection and app answers (R202), 3 December 2026

## Purpose
Owner approval of 3 December 2026 for the PWA Review page. The agent projects its open review requests and held slips to the command service and applies the answers Reviewers give in the app. Implemented, tested and released in R202 (PROD switched on 3 December 2026); the main note is the [R202 change note](../../Change%20Logs/CHANGE_NOTES_R202_REVIEW_PAGE_2026-12-03.md).

## Changes
- Catalogue revision 47 to 48: service `review_app` (implemented, disabled) in `service-catalogue.json` and `SERVICE_CATALOGUE.md`; `validate_catalogue` accepts the name (`config.py`) and `tests/test_config.py` expects revision 48.
- `src/mw_integration_agent/review_app.py` (new), `review_cycle.py`, `partner_review.py` (`authorize_app`, `decide_app`), `hold_reply.py` (`decide_app`, shared `_apply`), `receipt_api.py` (routes `review-items` and `review-decisions`), `receipt_run.py` (`REVIEW_APP_SERVICE_DISABLED`), `config.py` and `config.example.json`: switches `review_app_enabled`, `review_app_answers_enabled`, `review_app_cutoff`, all off by default.
- Cycle order: pull, apply, complete, then push. App answers use reply ids `app:<requestId>` and the `app:` execution branch.
- Deviations (Byte): `decide_app` checks a replay before authorisation; the cutoff controls only `notify`, every item is projected; closed reviews are projected for 6 days; every review no longer pending is projected as closed with its result status; a hold cleared from the app carries only the channel; no new audit events.
- `scripts/deploy-runtime.py` (`5a5f7d7`): takes the live catalogue revision 47 to candidate 48 by adding exactly `review_app`, disabled and implemented, and keeps every other live switch; the historical deploy tests build revision 47 by removing `review_app`. `review_app.py` sends `facts.warnLines` (the request lines the PWA marks with the warning icon; today only the sender note, since the agent has no separate overpayment check line); the PWA no longer matches text.
- Docs: `README.md`, `docs/PARTNER_REVIEW.md`, `docs/OPERATIONS.md`, `docs/RECEIPTS.md`.

## Checks
| Command | Result |
| --- | --- |
| `python -m unittest discover` (Byte, `390b554`) | 1215 run, 84 skipped, 1 error: `test_receipt_qr` cannot load here because `zxingcpp` is not installed locally; unrelated to this change, the CI Agent tests cover it |
| `ruff check` (Byte, `390b554`) | Clean |
| Full agent suite and `test_review_app` (Byte, `5a5f7d7`) | 1222 run, 84 skipped, 1 error (`test_receipt_qr`, `zxingcpp` not installed locally; CI Agent tests cover it); `test_review_app` 31 pass; ruff clean |
| `PYTHONPATH=$PWD/src python -m unittest tests.test_service_catalogue tests.test_config_only_change tests.test_config` (Dewey) | 35 run, 1 error: `test_password_projector_still_connects_on_5432_with_iam_enabled` needs `psycopg`, which is not installed here and fails the same way before this change; the rest pass |

## Not run
- A DEV deployment of the switches: DEV has no integration agent and no receipt policy.
- A first real review item in PROD (none open at switch-on); see the main note.

## Recovery
Revert the R202 commits; the switches default off. In PROD, `config-only-change.py restore --tag r202-review-answers`, then `--tag r202-review-app`; agent `deploy-runtime.py rollback`, see the main note's PROD record.

## Open questions
none

## Remaining work
Observe the first real item, answer and notification in PROD; owner acceptance. The switch order is in [Operations](../docs/OPERATIONS.md#review-page-switches-r202-revision-48-live-in-prod).
