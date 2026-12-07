# 03 — Waves and lots

A **lot** is one request, delivered by one PR, 3 to 8 stories (ADR-0056). A **wave** is several lots and ends with a **wave review**: promotion criteria (ADR-0052), measurements, plan for the next wave. Specs of a wave are written at its start; later waves below are outlines and will change.

| Wave | Goal | Level while building | Target level at exit |
|---|---|---|---|
| W0 | Bootstrap kernel | L0 | L1 |
| W1 | One complete, measured story loop | L1 | L2 |
| W2 | Chained stages for a whole request | L1 → L2 | L2 |
| W3 | Core: API, database, Runner, events | L2 | L2 |
| W4 | UI, authentication, PWA and push | L2 | L2 |
| W5 | Switch: the factory builds itself; deployment, mutation, UI acceptance | L2 → L3 | L3 |
| W6 | Onboarding, multiple providers, improvement | L3 | L3 → L4 |

## W0 — Bootstrap kernel (specified)
Built with Claude Code in interactive mode; every story validated by the user. Specs: [`/.factory/requests`](../../.factory/requests).

| Lot | Request | Stories |
|---|---|---|
| 0.1 | REQ-001 Toolchain and CLI | 4 |
| 0.2 | REQ-002 Spec format and validator | 6 |
| 0.3 | REQ-003 Gate script (layers 1 and 2) | 5 |
| 0.4 | REQ-004 Story loop on headless Claude Code | 7 |
| 0.5 | REQ-005 Run measurement | 4 |

Order: 0.1 → 0.2 → 0.3; 0.5 can start after 0.1; 0.4 needs 0.2, 0.3 and 0.5.
**Exit**: kernel suite green, mutation ≥ 80 % on `spec/` and `gate/` code, one demo story run end to end by `fx story run` → promotion to L1.
**Review**: [reviews/W0.md](reviews/W0.md) — exit criteria met; promotion to L1 waits for the user's validation; W1 adjusted there (new lot 1.0, disputes early).

## W1 — One complete, measured story loop (outline)
| Lot | Content |
|---|---|
| 1.1 | Playbooks v1: spec writer, test author, developer, reviewer (engine-independent, header per design section 02) |
| 1.2 | Build checks: stack profile rules on the diff (ADR-0022), forbidden patterns, test budget (ADR-0012), AC ↔ test coverage |
| 1.3 | Review step: reviewer proves each bug by a run, one fix round (ADR-0017); disputes (ADR-0011) |
| 1.4 | Independent verifier (gate layer 3), escalation ladder (ADR-0042), defects and blocking questions as files, `fx level check` |
| 1.5 | Spike ADR-0046: Vercel AI SDK on each MVP provider; ADR-0046 accepted or amended |

**Exit**: 10 consecutive stories with no human correction of a gate → L2.

## W2 — Chained stages (outline)
Design dossier files and a command-line design session; breakdown, architecture and specs stages with their gates; per-request integration branch, full suite once, PR; a file-based scheduler that chains stages and serializes predicted overlaps (ADR-0024). Stuck-detection thresholds calibrated from W1 data.
**Exit**: requests flow from validated design to PR with the human only at design and PR review.

## W3 — Core (outline)
Headless core in TypeScript (ADR-0038): API, SQLite database and migration path to Postgres, state records moved from files to the database, typed SSE events, Runner on the chosen library with the A/B harness (ADR-0057), measurement and comparability groups (ADR-0047), alerts (ADR-0028).

## W4 — UI (outline)
Pinned libraries (ADR-0060) and design system (ADR-0051): shell and three layouts, board, request view, context panel, inbox and questions, decisions with Contest, command palette, document reader; authentication with Better Auth (ADR-0058) and roles; last lot: PWA and web push (ADR-0061). UI acceptance at 390, 1024 and 1440 px.

## W5 — Switch (outline)
Design session in the UI with mockups and annotations; the factory takes its own requests through its UI and Runner; acceptance stage complete (E2E, UI acceptance ADR-0015, mutation ADR-0014, spec promotion); deployment stage (ADR-0032).
**Exit**: 2 requests end to end without human action outside design and PR review → L3.

## W6 — Reach (outline)
Onboarding existing projects (design section 08), other providers and confidentiality routing (ADR-0027), project index and consultation (ADR-0048), continuous improvement at level "suggestion" (ADR-0029, ADR-0059), host-application integration after that.
