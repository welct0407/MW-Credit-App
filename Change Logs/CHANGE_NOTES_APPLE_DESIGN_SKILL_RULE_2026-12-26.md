# Change notes — Apple design skill rule, 2026-12-26

## Purpose
The owner asked that development follow the Apple design skill used for the R225 and R232 reviews. The rule and the skill are now in the repository, so every session has them.

## Changes
- `.claude/skills/apple-design/`: new, the unmodified plugin edition of dickwu/apple-design-skill at commit `eb3fb3a0dccdd957c53a48a28c258cd9163d942b`, with its MIT licence. The full edition is not used because it holds Apple's own guideline text and this repository is public.
- `project/Documents/Rules/PWA_Orchestration.md`: new section "Apple design skill": when it applies, who uses it, what wins over it, and how to update it.
- `AGENTS.md`: a link to the rule in the product development row.
- `.claude/agents/`: `echo.md` loads the skill before every review; `byte.md` before UI code; `archie.md` for screen or flow design.

## Checks
| Command | Result |
| --- | --- |
| `npm run check:docs` | Pass, 0 failures, 0 warnings, on this commit |
| `diff -r` of the copied folder against the source commit | Pass, only the added `LICENSE` differs |

## Not run
Product tests, builds and browser checks: no executable file changed. No deployment.

## Recovery
Revert this commit.

## Open questions
None.

## Remaining work
None.
