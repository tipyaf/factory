# ADR-0009 — State: knowledge in git, operational state in a database

- Status: Accepted
- Date: 2026-12-06

## Decision
- **Knowledge** in versioned Markdown/YAML files in git: design dossier, specs, AC, ADRs, rules, agent playbooks.
- **Operational state** in a database: runs, statuses, queues, measurements, users, annotations, notifications. **SQLite** locally, **Postgres** on a server.

## Consequences
- Traceability and diffs readable by humans and agents; real time, concurrency and analytical queries on the database side.
- The database references git artifacts by path + commit (fingerprint); this is how the gate detects an artifact modified after validation.
- Artifact location for a project: see ADR-0018.
