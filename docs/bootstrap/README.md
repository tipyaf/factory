# Bootstrap: how the factory is built

The factory is built by waves, with autonomy earned step by step, and it obeys its own rules from the first line of code (design principle 8). This folder is the bootstrap SDD.

| File | Content |
|---|---|
| [01-autonomy-ladder.md](01-autonomy-ladder.md) | Levels L0–L4, promotion and demotion (ADR-0052), engine switch (ADR-0057) |
| [02-spec-format.md](02-spec-format.md) | `.factory/` layout, request and story files, AC, checklists, rules, state records, playbooks, agent output files (ADR-0054, ADR-0055, ADR-0062, ADR-0064) |
| [03-waves.md](03-waves.md) | Waves W0–W6, their lots and exit criteria (ADR-0053, ADR-0056) |
| [04-user-needs.md](04-user-needs.md) | User needs and orchestrator proposals, input for future specs |
| [context-handoff.md](context-handoff.md) | Handoff file checklist and template, for a session that clears its context (ADR-0069) |
| [reviews/](reviews/) | Wave reviews: [W0](reviews/W0.md), [W1](reviews/W1.md); W2's review is [reviews/W2.md](reviews/W2.md), written by the W2 close-out lot, with [the findings](reviews/W2-findings.md) and [the debt register](reviews/W2-debt.md) |

The specs of the current wave live in [`/.factory/requests`](../../.factory/requests).

## Rules that apply from L0
- Specs before tests, tests before code. Every AC has at least one test that names its ID.
- The code author never edits a test; a wrong test is disputed and fixed by the test author (ADR-0011).
- Scripts decide when a step is done; an agent's claim is never enough (ADR-0001).
- Every run is measured from the first one (ADR-0005).
- Spec files hold content only. Progress (step, status, gate results, runs) lives in state records, so changing a status never changes a fingerprint.
- **Every wave ends with a close-out lot; wave N+1 starts only on a GO signed by the user** (user, 2026-12-16). A rule of the factory's build, not of the tool that builds it; it is a trial during the bootstrap, and whether the factory product runs it for the apps it builds is decided after the W2 and W3 close-outs (UN-23, P-36). Its content is in the build process rules below and in [03-waves.md](03-waves.md).

## Build process rules (trial, 2026-12-16)
Decided by the user on 2026-12-16, after the W2 spec audit found decisions missing from the flow and lots left half done. They apply while the factory is built; whether the factory product enforces them is decided after the W2 and W3 close-outs (P-36).
- **The spec is the source of truth.** The repository holds what defines what we build and how we build it: specs, rules, ADRs, waves, user needs and these process rules. A decision that changes one of them goes into the repository, not only into a chat or a session's memory.
- **Handoffs stay out of the repository.** A handoff file only frees a session's context (ADR-0069); its content is never committed. What a handoff must contain is a rule, and lives in [context-handoff.md](context-handoff.md).
- **Parallel lots, always tracked.** Lots may run in parallel. For every lot in flight the orchestrator knows what is expected, what is done and what remains. These are computed by a script from the plan and the state records (the computed-status lot, 2.19), never copied by hand; until that script exists, the session that runs the lot reports them in the coordination log ([context-handoff.md](context-handoff.md)).
- **Every wave ends with a close-out lot.** It checks that nothing is forgotten, everything works as planned, no debt is untracked and the next wave is ready: an exit-check script, an independent audit by a session that built nothing in the wave, and a review in [reviews/](reviews/) with a GO or NO-GO signed by the user. The next wave starts only on GO (UN-23).
- **Determinism: status is computed, never declared** (user, 2026-12-16). What works and stays reliable is what a script checks. The state of a lot, a wave, a request or a need (in progress, done, specified) is computed by a script from the plan, the state records, git and CI; no document keeps a status by hand, no label is set by hand, no table of lots in flight is copied by hand. LLM judgments stay (specs, code, design, reviews), and each one leaves a structured record (gate, step, verdict, signed review) that a script checks. Everything added from now on applies it: whatever records a status must be checkable by a script. Model: the spec and status split of Kubernetes controllers, where people write the desired state and only the system writes the observed state ([controller](https://kubernetes.io/docs/concepts/architecture/controller/)). The plan file, `fx status` and the invariants that check this are lot 2.19 ([03-waves.md](03-waves.md)); the invariants it checks are listed in [03-waves.md](03-waves.md#exit-check-invariants).
- **No status words in plan and bootstrap documents.** The rule "no status in spec files" ([02-spec-format.md](02-spec-format.md)) extends to the waves plan, the user needs and proposals, and the READMEs: they hold the plan, the needs and the decisions; whether something is specified, in progress or done is read from the records, or from a link to the record (a request folder, a merged pull request, a signed review).
- **Prior art first, then adapt** (user, 2026-12-17). Before specifying anything, the orchestrator and the spec agents look for proven solutions to the same problem, then state what fits, what does not, and how we adapt it, with the sources cited. Never reinvent what exists, never adopt it blindly.
- **Tool selection** (user, 2026-12-17). A tool is proposed from research when a need calls for it, never installed on speculation. Each proposal states: (1) need fit and gaps; (2) security: known vulnerabilities, permissions it needs, supply chain, where data flows; (3) maintenance: releases, maintainers, owner, licence; (4) exit plan: the tool sits behind our own seam, keeps data in open formats, has a known replacement, and the factory survives if it dies. No install or download without the user's explicit agreement.
- **Security work starts from prior art and a threat model** (user, 2026-12-18). Any protection (sandbox, guard, secret handling, infrastructure) is specified only after a sourced search of how others solve it and its known limits, and a written threat model: what it guards against, what it does not, and which other layer covers that. Reviews judge it against that threat model. Lesson of PR #153: two review rounds were spent on bypasses of a command denylist, a class of check known to be bypassable ([arXiv 2606.15549](https://arxiv.org/abs/2606.15549)); the real control is the sandbox with network egress denied by default.
