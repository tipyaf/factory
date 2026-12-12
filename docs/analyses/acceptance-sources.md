# Sources on request gates and the acceptance stage

- Data as of `origin/main` commit `f7df90f` (2026-12-12), verified with `git rev-parse --short origin/main`. Every `file:line` below was read at that commit; quotes are verbatim, at most 25 words.
- Sources read: `docs/design/*.md` (03-gates-questions.md and 09-testing-acceptance.md first), `docs/decisions/*.md`, and the lot 2.6 row of `docs/bootstrap/03-waves.md` (the task's three source groups).
- Purpose: lot 2.6 will build request gates and the acceptance stage ([03-waves.md](../bootstrap/03-waves.md) line 82). This document collects what the sources already fix about gates on a whole request, per-request checklists, the acceptance stage (who or what accepts, which tests, environments) and what happens when acceptance fails. No design, no recommendation. The code side (what the kernel accepts today) is mapped in [request-target-map.md](request-target-map.md); this document does not repeat it. The generic checklist mechanism is quoted in [design-dossier-sources.md](design-dossier-sources.md).

## The table

| Source file:line | Quoted statement | Topic |
|---|---|---|
| [03-waves.md:82](../bootstrap/03-waves.md) | "Request gates and the acceptance stage (gates on a request target; `checklists/<stage>.yaml` per request; an attributed failure sends its story to one fix round)" | request gate, checklist, failure (lot 2.6 plan) |
| [01-pipeline.md:17](../design/01-pipeline.md) | "Acceptance \| Request \| (scripts) + Test author / Developer on failure, Spec writer (promotion)" | acceptance, request gate |
| [01-pipeline.md:53](../design/01-pipeline.md) | "full suite once, E2E journeys, UI acceptance checks (ADR-0015), mutation testing (non-blocking, ADR-0014), then **spec promotion**" | acceptance |
| [01-pipeline.md:53](../design/01-pipeline.md) | "Failures are attributed to stories, one fix round each." | failure |
| [03-gates-questions.md:20](../design/03-gates-questions.md) | "Acceptance → PR \| Full suite green, E2E journeys green, UI acceptance checks green, spec promotion written" | request gate, acceptance |
| [03-gates-questions.md:10](../design/03-gates-questions.md) | "Changing a validated artifact invalidates every downstream gate that depended on it" | request gate, other |
| [09-testing-acceptance.md:19](../design/09-testing-acceptance.md) | "Acceptance (per request, ADR-0016)" | acceptance |
| [09-testing-acceptance.md:20](../design/09-testing-acceptance.md) | "Full suite once on the integration branch." | acceptance |
| [09-testing-acceptance.md:22](../design/09-testing-acceptance.md) | "**UI acceptance without screenshots** (ADR-0015): mockup states and exact texts as AC; design-system compliance script; structure comparison script; reviewer reads the delivered-vs-validated gap" | acceptance |
| [09-testing-acceptance.md:23](../design/09-testing-acceptance.md) | "Mutation testing, non-blocking, survivors become test-author stories (ADR-0014)." | acceptance |
| [09-testing-acceptance.md:24](../design/09-testing-acceptance.md) | "Spec promotion." | acceptance |
| [09-testing-acceptance.md:27](../design/09-testing-acceptance.md) | "flagged **flaky** by script, an alert is raised and a test-author story is queued to fix it" | failure, other |
| [09-testing-acceptance.md:33](../design/09-testing-acceptance.md) | "Static analysis, dependency vulnerabilities and secret scanning run as executable rules on each story diff (ADR-0022) and again in the project CI." | other (environments) |
| [02-agents.md:98](../design/02-agents.md) | "Stage: specs; acceptance (spec promotion)." | acceptance (Spec writer) |
| [02-agents.md:107](../design/02-agents.md) | "Stage: build (red), acceptance (E2E journeys), review fix round, mutation survivors, characterization tests (ADR-0030)." | acceptance (Test author) |
| [02-agents.md:155](../design/02-agents.md) | "The \"acceptance testing\" agent is removed (ADR-0039): E2E journeys are written by the test author, executed and attributed by scripts, fixed by the developer." | acceptance, failure |
| [00-vision-glossary.md:11](../design/00-vision-glossary.md) | "Every stage is completed and validated with everything it needs before the next one starts …" | request gate, other |
| [13-data-model.md:21](../design/13-data-model.md) | "AcceptanceCriterion (id, story_id, spec_ref, source: need\|mockup_state\|rule)" | acceptance |
| [05-execution.md:32](../design/05-execution.md) | "Full suite failure \| Attributed to stories; one fix round each" | failure |
| [ADR-0007:10](../decisions/ADR-0007-pipeline-order.md) | "**Acceptance testing** in the sandbox before the PR: the dev loop fixes issues without CI round trips. CI replays the tests as a gate." | acceptance (environments) |
| [ADR-0014:12](../decisions/ADR-0014-mutation-testing-per-request.md) | "**When**: once per request, run by script when all its stories have landed on the integration branch (ADR-0016), together with the full suite." | acceptance |
| [ADR-0014:14](../decisions/ADR-0014-mutation-testing-per-request.md) | "**Threshold**: 80 %, configurable per project. **Non-blocking**: the request ships." | acceptance |
| [ADR-0014:15](../decisions/ADR-0014-mutation-testing-per-request.md) | "automatically become stories for the test author (the dev never touches them, ADR-0011), queued and prioritized by the scheduler" | failure, other |
| [ADR-0014:16](../decisions/ADR-0014-mutation-testing-per-request.md) | "**Full pass** per sprint, non-blocking." | other |
| [ADR-0015:10](../decisions/ADR-0015-ui-acceptance-without-screenshots.md) | "UI acceptance is **deterministic**, with no screenshots and no image comparison:" | acceptance |
| [ADR-0015:11](../decisions/ADR-0015-ui-acceptance-without-screenshots.md) | "every screen and every state of a validated mockup (empty, loading, error, nominal) becomes an acceptance criterion" | acceptance |
| [ADR-0015:12](../decisions/ADR-0015-ui-acceptance-without-screenshots.md) | "**Design system compliance**: a script rejects hard-coded styles (colors, sizes, inline style) and any change to generated tokens." | acceptance |
| [ADR-0015:13](../decisions/ADR-0015-ui-acceptance-without-screenshots.md) | "**Structure**: a script compares the delivered structure (components, roles, hierarchy) with the validated mockup's." | acceptance |
| [ADR-0015:14](../decisions/ADR-0015-ui-acceptance-without-screenshots.md) | "**Review**: the reviewer reads the gap between delivered screens and validated mockups; a change no criterion justifies is a finding." | acceptance |
| [ADR-0015:15](../decisions/ADR-0015-ui-acceptance-without-screenshots.md) | "**E2E**: a single test per essential journey, on the real stack, without mocking our own services, without fixed waits." | acceptance (environments) |
| [ADR-0016:11](../decisions/ADR-0016-pr-and-full-suite-per-request.md) | "Every request (feature, bug, Epic, improvement) has an **integration branch**" | request gate, acceptance |
| [ADR-0016:13](../decisions/ADR-0016-pr-and-full-suite-per-request.md) | "A failure is assigned to the stories whose files are involved; each gets **one** fix round, then the suite runs again." | failure |
| [ADR-0016:14](../decisions/ADR-0016-pr-and-full-suite-per-request.md) | "On green, **a single PR** is opened, the project's CI runs, merge is automatic and deployment follows." | acceptance, other |
| [ADR-0039:8](../decisions/ADR-0039-no-acceptance-agent.md) | "E2E journeys are written by the test author, executed and attributed to stories by scripts, fixed by the developer" | acceptance, failure |
| [ADR-0039:11](../decisions/ADR-0039-no-acceptance-agent.md) | "Fourteen LLM agents in total, test author included (design section 02). Nothing judges in place of the tests (ADR-0017)." | other |

## Contradictions and gaps between sources

1. **Request-level gates and per-request checklists are fixed only by the lot 2.6 row.** [03-waves.md:82](../bootstrap/03-waves.md) fixes "gates on a request target; `checklists/<stage>.yaml` per request", but no design doc or ADR in scope mentions request-target gates or per-request checklist files. The closest the docs come: the acceptance stage is per request ([01-pipeline.md:17](../design/01-pipeline.md), [09-testing-acceptance.md:19](../design/09-testing-acceptance.md)) and its gate contract is request-level ([03-gates-questions.md:20](../design/03-gates-questions.md)). The code side (the kernel accepts story targets only) is mapped in [request-target-map.md](request-target-map.md).
2. **Who produces the acceptance checklist is not fixed.** The gate mechanism assumes the checklist is "written by the producing agent" ([03-gates-questions.md:6](../design/03-gates-questions.md), quoted in [design-dossier-sources.md](design-dossier-sources.md)), but the acceptance stage's agents are "(scripts)" ([01-pipeline.md:17](../design/01-pipeline.md)); no source in scope names which script or agent writes the acceptance checklist, nor its file.
3. **"Full pass per sprint" is undefined.** [ADR-0014:16](../decisions/ADR-0014-mutation-testing-per-request.md) says "Full pass per sprint, non-blocking" but no source in scope defines what a full pass is.
4. **Consistent — no human validation at acceptance.** The stage runs on scripts and agents ([01-pipeline.md:17](../design/01-pipeline.md)), attribution is by scripts ([ADR-0039:8](../decisions/ADR-0039-no-acceptance-agent.md), [02-agents.md:155](../design/02-agents.md)); the only human pause after design is production approval ([ADR-0025:20](../decisions/ADR-0025-roles-per-project.md), quoted in [scheduler-sources.md](scheduler-sources.md)). No contradiction.
5. **Consistent — the acceptance mechanics.** Full suite once per request on the integration branch ([01-pipeline.md:53](../design/01-pipeline.md), [09-testing-acceptance.md:20](../design/09-testing-acceptance.md), [ADR-0014:12](../decisions/ADR-0014-mutation-testing-per-request.md), [ADR-0016:11](../decisions/ADR-0016-pr-and-full-suite-per-request.md)); UI acceptance deterministic, without screenshots ([09-testing-acceptance.md:22](../design/09-testing-acceptance.md), [ADR-0015:10-15](../decisions/ADR-0015-ui-acceptance-without-screenshots.md)); mutation non-blocking ([01-pipeline.md:53](../design/01-pipeline.md), [09-testing-acceptance.md:23](../design/09-testing-acceptance.md), [ADR-0014:14](../decisions/ADR-0014-mutation-testing-per-request.md)); failures attributed to stories with one fix round each ([01-pipeline.md:53](../design/01-pipeline.md), [ADR-0016:13](../decisions/ADR-0016-pr-and-full-suite-per-request.md), [05-execution.md:32](../design/05-execution.md), [03-waves.md:82](../bootstrap/03-waves.md)); spec promotion by the Spec writer ([01-pipeline.md:17](../design/01-pipeline.md), [02-agents.md:98](../design/02-agents.md), [09-testing-acceptance.md:24](../design/09-testing-acceptance.md)). No contradiction across the sources.

## Appendix — commands

Run in the worktree at `origin/main` `f7df90f` (read-only; every line number above comes from these reads):

```bash
git rev-parse --short origin/main                     # f7df90f
sed -n '19,24p' docs/design/09-testing-acceptance.md  # the acceptance steps
sed -n '52,53p' docs/design/01-pipeline.md            # the Acceptance stage details
sed -n '19,20p' docs/design/03-gates-questions.md     # the Acceptance → PR contract
sed -n '82p' docs/bootstrap/03-waves.md               # the lot 2.6 row
cat docs/decisions/ADR-0014-mutation-testing-per-request.md docs/decisions/ADR-0015-ui-acceptance-without-screenshots.md docs/decisions/ADR-0039-no-acceptance-agent.md
```
