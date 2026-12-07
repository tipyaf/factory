# 04 — Knowledge and rules

## What can be stored
Business knowledge and rules, glossary, infrastructure and architecture descriptions, project-specific rules, clean code and conventions, company processes (review, validation, release), security and compliance rules, design system and brand guidelines, examples of good work. Additional kinds: API and data contracts of external systems, incident post-mortems, non-functional requirements (performance, availability, accessibility targets).

## Levels and conflicts (ADR-0019)
Company → project → team → request. Each rule is **mandatory** or **default**. A more specific level may replace a default rule; a mandatory rule can only be bypassed by a time-limited, traced exception approved by its owner. Conflicts are detected when a rule is saved and during design.

## Formats
Upload (Markdown, PDF, Word, others converted to Markdown on import, original kept) and in-app editing, all versioned. Knowledge of a project lives in its repository folder; company knowledge in the factory configuration repository (ADR-0018). Each document has a confidentiality level (ADR-0027).

## Rule anatomy
```yaml
id: SEC-012
title: Never log access tokens
level: company            # company | project | team | request
kind: mandatory           # mandatory | default
owner: security-team
scope:
  stages: [build, review]
  agents: [developer, reviewer]
  paths: ["src/**"]        # optional file globs
  tags: [logging, auth]
check:                    # optional: makes the rule executable (ADR-0022)
  command: "grep -rnE 'log.*(token|authorization)' $CHANGED_FILES && exit 1 || exit 0"
version: 3
```

## Selecting rules per agent (ADR-0041)
Deterministic, no LLM:
1. Filter by **scope**: stage, agent, file globs matched against the story's predicted or changed files, tags matched against the story's tags.
2. **Executable rules are not injected** into prompts: they run as checks (ADR-0022). Only their IDs and titles are listed, so the agent knows they exist.
3. Large knowledge documents are **chunked and indexed** at import; the selector retrieves the top chunks for the story's tags and terms (lexical index first; embeddings optional).
4. The injected set is recorded in the run record (traceability) and its size measured; an oversized injected rule raises an improvement alert (ADR-0028).

## Proving a rule was respected
- Executable rules: check command exit code, recorded per story.
- Non-executable rules: the reviewer cites the rule ID for each related finding or confirmation.
- Decisions: every decision in the dossier, plan or spec cites the rule IDs that justify it; the gate script checks that cited IDs exist.

## Rules during design
Applicable rules steer the questions (the domain and product checklists include the rules in scope), and the design gate checks that no validated decision contradicts a mandatory rule without an approved exception.

## Rule changes while requests are in flight (ADR-0041)
A rule version is pinned per request at design validation. A new version applies to requests validated afterwards; for in-flight requests, a **mandatory** rule change creates a non-blocking question ("apply now?") unless the rule owner flags it as immediate, in which case affected stories re-run their checks.
