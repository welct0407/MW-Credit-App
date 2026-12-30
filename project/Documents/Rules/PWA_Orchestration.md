# PWA delivery, validation and promotion

**Owner revision: 25 October 2026 (Asia/Bangkok).** Use the six-agent development process below automatically in future PWA conversations. Keep batches short, tests useful and records concise for this two-user application. This document owns orchestration and test selection; [Release Workflow](Release_Workflow.md) owns promotion mechanics.

## Six-agent development process

The owner has authorized Agents A–F as the default PWA development team in every conversation; this is standing authorization to delegate. The main conversation orchestrates and activates all six roles for a product change without waiting for another request. Start each affected role with a bounded task and the shared scope. When the scope plainly excludes a role's surface (for example, no infrastructure in a UI-only fix), the orchestrator records that role as not applicable without starting a worker; when applicability is uncertain, start the role and let it return a brief not-applicable finding. Do not invent UX, infrastructure or design work to keep a worker busy. Documentation-only tasks and read-only answers may use a smaller team. A task-specific request for personal execution overrides this default.

| Name | Role | Responsibility |
| --- | --- | --- |
| — | Main conversation — Orchestrator | Own scope, authority, assignment, integration and completion; resolve shared dependencies |
| **Archie** | Agent A — Architect | Resolve actual design ambiguity; supply a compact executable test plan for that design |
| **Byte** | Agent B — Coding | Implement and fix the agreed behavior |
| **Chase** | Agent C — Testing | Independently verify affected behavior using the selected checks; report reproduction and evidence |
| **Dewey** | Agent D — Miscellaneous / Delivery and Documentation | Own evolving-document maintenance across the full index; tooling, delivery coordination and existing records |
| **Echo** | Agent E — User Experience Officer | Automatically review affected user flows and relevant viewports; recommendations grouped by page/category with unique human-readable codes |
| **Forge** | Agent F — Infrastructure | Terraform, cloud resources, IAM, Secret Manager, networking and infrastructure configuration |

Exact models/efforts live only in [Model Work Mapping](Model_Work_Mapping.md). Role assignment grants no extra authority. One writer owns each mutable file/live object; worktrees do not isolate shared DEV services.

### Named workers, started once per session

The six workers have fixed names so that every session, record and request refers to the same team. Each name starts with the role's letter and hints at the job: Archie draws the architecture, Byte writes the code, Chase chases defects, Dewey keeps the records and delivery in order, Echo reflects what the user experiences, Forge builds the infrastructure. Start a worker under the display name `<Name> (<letter> — <role>)`, for example `Archie (A — Architect)`, and use the name in chat, handoffs and change notes; the letter alone remains a valid shorthand. Rename only through this table and the matching Claude Code definitions in `.claude/agents/` (one file per worker, holding its role brief and default model/effort; see [CLAUDE.md](../../../CLAUDE.md)).

A worker is a standing team member for the whole session, not a per-task hire:

- Start a role at most once per session, when its first task arrives. Give every later task in the same session, including corrections, follow-ups and the next batch, to the running worker through the tool's continuation control so it keeps its context. Never start a second worker for a role that is already running, and never start a role the scope does not need.
- Open each later task to a running worker with the new scope, baseline and one-writer boundaries; it already holds the earlier context and needs no repeated rules.
- Replace a worker only when the tool reports it gone (session restart, context reset or compaction, or an error naming it) or when a task needs a model/effort escalation from [Model Work Mapping](Model_Work_Mapping.md) that the running worker cannot adopt. Start the replacement under the same name with a short baseline and record the restart once; do not claim continuity it lacks.
- Workers do not outlive the session. A new session starts the team again under the same names from the current records.
- Start workers in the shared checkout, not in isolated worktrees: the worktree guard refuses ordinary `sed`, `npx`, `terraform`, `gcloud` and `pwsh` commands, and the one-writer rule already keeps their files apart. A worker waits for a long command with a background run or a Monitor until-loop, never a chained `sleep`.

Names grant no authority; the authority and one-writer rules above are unchanged.

1. The orchestrator reads current scope, release and affected instructions, then assigns A the design/test approach, E the affected user flows and F the infrastructure impact. Keep established design decisions; each review can be short.
2. B implements the agreed batch. D handles independent tooling/records/delivery preparation. F owns infrastructure changes when in scope; E supplies actionable UX findings. Give every mutable path/object one writer.
3. C verifies the completed behavior under the [lean check routine](#lean-check-routine) and B/F fix relevant failures. E checks changed UX where applicable, once, on the local build or DEV. Reuse valid test evidence; role participation does not require six duplicate test runs or six approval documents.
4. D completes the [required documentation maintenance](Development_Workflow.md#required-documentation-maintenance), updating every affected evolving document; C checks consistency with implementation/evidence. The orchestrator confirms coverage and closes the existing record/publication. The owner's production instruction supplies scoped promotion approval, including required migrations and technical records. Optional new documents still need explicit approval.

Use supported sub-agents in the current conversation, not new user-owned chats or messages to outside agents. Run roles in dependency order and in waves within the available worker limit; six roles need not run simultaneously. Reuse the running named workers for every later task and correction, as [above](#named-workers-started-once-per-session). If a required agent/model is unavailable, disclose the exact limitation once, use an available supported setting or cover that role directly, and record the fallback without claiming an agent ran. Do not stall authorized work or request the same standing delegation approval again.

## Apple design skill

Owner instruction of 26 December 2026: PWA interface work follows the `apple-design` skill in [`.claude/skills/apple-design/`](../../../.claude/skills/apple-design/SKILL.md). It applies to every change a user can see: screens, components, style, motion, icons and UI wording. Work with no visible effect does not load it.

- **Who uses it.** The orchestrator, and Archie for a design question, use it to shape a new screen or flow. Byte reads it before writing UI code. Echo loads it before every UX review. Codex and any tool without a skill loader read `SKILL.md` directly.
- **What to read.** `SKILL.md`, then only the guides the change touches: `references/web-build.md` and `references/tokens.md` to build, `references/hig/liquid-glass.md` for glass or blur, `references/code-audit.md` for a code review. Name the guides read in the handoff or review.
- **How it applies here.** The PWA is a web app installed on iPhone, iPad and desktop: accessibility, colour, type, layout, writing and interaction guidance apply in full, and platform conventions apply where the web can follow them. Accessibility failures (contrast, target size, text scaling, colour as the only signal) are fixed in the batch that causes them.
- **What wins over it.** The hard rules in [AGENTS.md](../../../AGENTS.md), owner decisions and established designs, and the app's own tokens ([Branding](../../../docs/Branding.md), `apps/pwa/src/tokens.css`). The skill's sample stylesheet and page are references, not files to copy in. A conflict with an owner decision is reported once, not changed.
- **Scope and checks.** The skill adds no review round, device matrix or test run: Echo's one review in the [lean check routine](#lean-check-routine) uses it, in Echo's coded format with the skill's severity tags. A small text or style change needs only the matching guide.
- **Citations.** This edition leaves out Apple's guideline pages, so a citation names the page and heading in the reviewer's own words. When exact wording decides a point, check Apple's current page first; otherwise call it judgment.
- **Source and updates.** Unmodified plugin edition of [dickwu/apple-design-skill](https://github.com/dickwu/apple-design-skill) at commit `eb3fb3a0dccdd957c53a48a28c258cd9163d942b` (MIT; licence beside it). Do not edit the copy: put project rules here. Update it only on an owner request, after reading the difference. Never add the full edition's `references/hig/` pages: they are Apple's text, the MIT licence does not cover them, and this repository is public.

## One coherent delivery batch

1. State the outcome and relevant checks in an existing log/development record and map impact across the evolving-document index. Reuse established design; resolve material design ambiguity in the existing record or chat. A separate design document needs explicit owner approval before creation.
2. Implement related changes together. Use the smallest useful checks during iteration; fix defects directly without status-only handoff loops.
3. Run the selected acceptance checks once on the completed batch. Preserve unaffected passes after corrections.
4. When authorized, deploy only changed components from verified artifacts and perform one bounded deployed smoke.
5. Update every affected evolving document, verify consistency, record results/limitations and publish once. No extra owner checkpoint is needed for existing-document updates or required records of an authorized deployment/migration; optional new documents require explicit owner approval.

Use the existing change log or continuation note for longer handoffs; the [change-note template](Development_Workflow.md#records-change-notes-and-retention) is enough. Do not add an extra design document, independent reviewer, device matrix or owner testing round for a small change. Required repository checks still apply: never claim a skipped check passed and never bypass a validator.

## Proportional validation

Classify changed behavior, not filenames. Frontend authorization or financial logic is sensitive; an API display label is not automatically broad regression.

| Change | Sufficient default |
| --- | --- |
| Documentation/policy only | Intended diff and relevant links/consistency; no product CI or live audit |
| Text/style/layout | Build/type check if executable inputs changed; one visual check of affected states on the relevant device; no tests mirroring wording/CSS |
| Bounded UI interaction or read field | Focused regression plus affected data/access binding; one representative UI pass |
| Shared navigation/session/service worker/cache/build/dependencies or several interacting workflows | Affected integration coverage; one consolidated broader run when focused tests cannot cover the shared impact |
| Financial/authentication/authorization/data behavior | Relevant positive/negative, role, retry/concurrency and reconciliation checks; disposable or DEV proof of real SQL/runtime behavior where mocks are insufficient |
| Migration/database runner | Canonical disposable database CI and affected feature proof; reuse the migration-chain test already executed by that runner |
| Infrastructure | Format/validate/reviewed plan for the affected stack, scoped actual readback/health; no unrelated browser/DB suite |

For UI, choose the device that exposes the change: iPhone Home Screen behavior for installation/push, desktop for desktop layout, additional viewports only for responsive/shared effects or an explicit request. Agent E's full review matrix is not a routine release prerequisite. iPhone checks run in WebKit on the iPhone 17 Pro Max profile (`PLAYWRIGHT_WEBKIT=1`, project `mobile-webkit`), iPad checks in WebKit on the `tablet-webkit-portrait` (820×1180) and `tablet-webkit-landscape` (1180×820) projects, which cover the supported iPads (iPad 11th generation, iPad Air 5th generation and later at 11 and 13 inches, iPad Pro M5 11 and 13 inches and later); the pull request also runs every spec on all three in the `e2e iPhone WebKit`, `e2e iPad portrait WebKit` and `e2e iPad landscape WebKit` shards, which gate `Development checks result` like the Chromium shards.

When broad CI is warranted, finish the source batch first; the pull request's automatic `Development checks` run is the **one consolidated acceptance run**. Reuse it for promotion: a valid existing CI run, or an input-equivalent artifact, can satisfy promotion. Do not launch another solely for merge, documentation, release number, phase closure or deployment. After fixes rerun failed/invalidated checks; repeat the full suite only when broader evidence actually became invalid. Do not duplicate a required automatic CI run with a manual dispatch.

## Lean check routine

Owner instruction of 18 October 2026, after a session in which one batch was tested three times (Byte locally, Chase with the wide local browser suite, then CI on every push). Each check runs once per tree; everyone else reads its evidence.

1. **Byte runs the fast checks** on the finished batch: lint, type check and the focused unit tests for the changed files, in a clean tree (`git status --porcelain` empty, no leftover `test-results/`, so the result matches a fresh CI checkout). Byte records each command, its result and the commit it ran on. Byte does not run the wide Playwright suite.
2. **Chase reuses Byte's results** when the files have not changed since they ran. Chase adds only what Byte cannot supply: an adversarial review of the diff against Archie's test plan, and targeted or real-resource checks (the new or failing spec, real SQL on a disposable database, the one device that exposes a UI change). Chase never repeats a check that passed on an identical tree and never runs the wide browser suite locally.
3. **The pull request's CI run is the one broad run.** Push once per coherent, verified batch: Chase, Echo and the corrections work on the local tree before that push, not through "pending re-check" pushes, and the change note travels in the same push. During development, records (plan rounds, review checks, DEV deploy evidence, Grafana or Terraform read-backs) are written into the change note on the working branch and published with the next code push or the release's closure pull request, never as their own pull request or push. Only a live PROD action record when the session ends before closure, or an incident record, may be published alone. Reproduce a CI failure with the failing spec or group only, fix, and push once more. Deploy to DEV only after that run passes.
4. **Wait, do not poll.** In a cloud session the pull request's events wake the session; elsewhere check once after the expected duration (`check` about 5 minutes, the e2e shards about 8, the database groups about 15). No sleep loops or log watchers; no sub-agent whose task is to wait.
5. **Never create a duplicate run.** The workflows reuse evidence automatically ([`scripts/ci/reuse-evidence.mjs`](../../../scripts/ci/reuse-evidence.mjs)): a stage is skipped when an unexpired artifact named by the hash of its stage-relevant tracked files, from a successful same-repository run of the same workflow, already exists (evidence is matched by content, not by commit history), and the run's step summary links the run that holds the evidence. Cite that run for acceptance and promotion. Do not dispatch a workflow by hand when such a run exists, and do not re-run a green job. Merge `main` into a branch only to resolve a conflict; branch protection does not require an up-to-date branch.

The change note's **Checks** table lists each check once with the commit or run it came from; a reused run is cited, not repeated.

## Evidence reuse and exact candidate identity

Record source/artifact/configuration pins once in the owning manifest or promotion record. A documentation or merge SHA may differ from the artifact source when relevant inputs remain identical. Verify that with a bounded diff/input manifest; do not compare entire repositories repeatedly.

For build reuse compare component/shared code, dependencies, build tooling/assets and environment configuration. For test reuse also compare tests, fixtures, runner configuration and relevant identity/data assumptions. Build environment variants where necessary; never relabel a DEV artifact PROD. The frontend bundle also compiles in the 7-character source commit (`__SOURCE_COMMIT__`, shown on the About screen), so a different commit means a different build version: frontend build reuse across commits no longer applies, and a redeploy after a documentation-only commit also offers phones an update.

A skipped test is not a pass. A green badge does not prove that required steps executed. Old evidence cannot clear a known relevant failure. Reuse unaffected results rather than repeatedly auditing access, receipts, jobs or every page.

## Minimal production promotion

Follow the [release workflow](Release_Workflow.md#promotion) using its single compact record. “Move to production” is approval to promote the requested scope, including required tested migrations and technical records; do not request a second approval for either. Reuse actual test/recovery evidence, promote the tested artifact, check the affected deployed behavior and update changed facts. Production payment/push/job execution is not implicit in a UI deployment.

No retired app editor, copy, upgrade, branding or source-parity check applies. No database backup for UI-only work. New tables/columns, financial integrity, authentication/access, migration backup and scoped production authority retain the protections in [AGENTS](../../../AGENTS.md).

## Current automation and follow-up

Current CI/runner limitations and implementation follow-up are maintained in [Development Changes](../Development_Changes.md#delivery-tooling-status). Required checks/guards remain effective. Report a concrete conflict once; update the owning tool through a scoped tested change rather than bypass it or fabricate receipts.

## Records and communication

Use existing change/development records and reuse release records/runner manifests. Complete the full evolving-document coverage check in [Development Workflow](Development_Workflow.md#required-documentation-maintenance), updating every affected reference before completion. Unchanged facts need no cosmetic edits. Create missing technical delivery records under the authorized deployment/migration; do not ask again for their creation. Optional new documents still require explicit owner approval. Delete obsolete documents; Git retains history. Do not duplicate hash lists.

A handoff normally fits within 300 words: outcome, scope/paths and starting baseline, authority, pins/results, recovery and next action. Review evidence without repeating its checks. Prefer bounded searches, batched reads and meaningful progress updates over unchanged polling. Stop the task and its affected workers when the owner stops the task. Routine token/time measurement is optional, never a delivery gate.

<a id="routine-ui-delivery--owner-revision-8-october-2026"></a>
<a id="consolidated-ui-checkpoints--owner-revision-9-october-2026"></a>
<a id="delivery-cycle--owner-revision-8-october-2026"></a>
<a id="batched-validation"></a>
Older delivery links resolve here; current rules are the sections above.
