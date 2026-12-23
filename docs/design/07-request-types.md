# 07 — Request types and journeys

## A. Change requests
Same eight stages; each adapts to the type.

| Type | Design | Specs | Build specifics |
|---|---|---|---|
| New application | Full design; structural choices (stack, hosting, costs) validated by the human; repository, CI and deployment setup are stories of their own | Whole product | Scaffold stories first |
| Feature | Impact on the existing product; product agent accounts for existing UI/UX, rules and specs; mockups only if an interface is touched | Existing specs **updated, not rewritten** | Standard |
| Bug | Light: reproduction, expected behavior, scope | Expected behavior | First test reproduces the bug and fails |
| Improvement (UX, performance, debt, refactoring) | Measurable objective and how it is verified | Objective + strict non-regression | Characterization tests where missing (ADR-0030); objective measured before and after |

> Amended 2026-12-22 (user): a bug that changes no screen skips the design step automatically, with the reason recorded. If a screen changes, design is mandatory, with the user's validation. In doubt, the user is asked. The bug itself is always fixed.

For feature, bug and improvement: codebase analysis, impact analysis and conflict detection with in-flight requests run during design.

## B. Consultation requests (read-only)
Answered by the intake agent (section 02), fast and cheap, never modifying anything, filtered by the user's rights (ADR-0025):
- progress of requests, Epics, stories, sprints — **answered by database queries, no LLM** when the question maps to a known query;
- technical questions on existing features (code index + specs);
- history of a feature: when and why it changed, which requests, decisions and rules;
- also (ADR-0048): "what would this change impact?" (impact analysis without a request), "which rules apply to X?", "what did the factory decide without me this week?", "why did story X fail?", cost of a request or sprint.

## Project index (ADR-0048)
Kept by scripts after every delivery: specs and ADRs (Markdown index), request and decision history (database), code symbol index (parser-based, per language), test map (test → AC → spec), git history per file. Agents query it instead of reading the repository.
