# Change notes — Orchestration rules move to Opus 5.6, 22 December 2026

## Purpose
The owner asked to replace Opus 5.5 with Opus 5.6 in the orchestration rules, keeping every effort level.

## Changes
- `project/Documents/Rules/Model_Work_Mapping.md`: the Claude table (orchestrator, Byte, Echo, Forge), the C, E and F escalations and the Fable fallback name Opus 5.6. Efforts, Fable and Sonnet assignments are unchanged.
- `.claude/agents/byte.md`, `echo.md`, `forge.md`: pinned model is `claude-opus-5-6`, matching the table.
- The PWA chat and the integration agent keep `claude-opus-5-5`; they are product runtime settings, not orchestration rules.

## Checks
| Command | Result |
| --- | --- |
| `npm run check:docs` | Pass: 0 failures, 1 warning that predates this batch (an old integration-agent change note), on this working tree |

## Not run
Unit, browser and database checks: no application code changed. No worker was started on the new model.

## Recovery
Revert this commit.

## Open questions
None.

## Remaining work
None. Workers already running keep their model; new sessions use the new default.
