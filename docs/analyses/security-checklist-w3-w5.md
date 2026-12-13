# Security checklist for W3, W4 and W5

- What this file is: the per-item checklist of [ADR-0068](../decisions/ADR-0068-security-baseline.md). Every W3, W4 and W5 lot that touches an area below lists the item ids in its request, and turns each one into an **acceptance criterion with a test** or a **review item**, as the item's "How" column says. Lot specs cite the ids (`SEC-023`), not the text.
- Written 2026-12-13, on `main` at `d842ec4`. W3 to W5 are outlines ([03-waves.md](../bootstrap/03-waves.md)): the lot names in the "Lots" column are the outline's areas, not specified lots. The plan of each wave maps them to its real lots.
- If an item becomes an executable rule (ADR-0022), the rule file keeps the same id (for example `.factory/rules/SEC-001.md`).

How an item is proved:
- **AC**: an acceptance criterion of the lot's story, with a test.
- **CHECK**: an automated check (an `fx check`, a lint rule, a CI step, a profile rule) that fails the build; the story that adds it proves it with a test.
- **REVIEW**: an item of the specs review or of the human PR review, cited by id in the review.
- **USER**: a setting or a confirmation only the user can make; recorded (audit event or review note).

## 1. Secrets (ADR-0068 section 1)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-001 | `fx check secrets` scans a given input (staged diff, story diff as a profile rule, state records before the landing commit, PR body before posting, prompt before the engine call, whole tree) with high-confidence patterns and exact-match canaries of every secret value the loader knows; reports the variable name or pattern id and a SHA-256 fingerprint, never the value; accepted false positives only in `.factory/security/secret-scan-allow.yaml` with reason and expiry; no `fx gate override` of a finding | CHECK + AC | 3.0 |
| SEC-002 | `.gitignore` ignores `.env`, `.env.*` and `*.env` except `.env.example`; every Docker build context has a `.dockerignore` with the same entries | CHECK | 3.0; any lot adding a Dockerfile |
| SEC-003 | One config loader with a typed schema of every variable; fails closed at start on: missing or malformed value, placeholder or known default value, unknown variable, file mode wider than `0600` or directory wider than `0700`, file inside a git working tree; the message names the variable and the rule, never the value | AC (one test per refusal) | 3.0 |
| SEC-004 | The loader does not copy secrets into `process.env`; secrets are a `Secret` type printing `[redacted:<NAME>]` through `toString`, `toJSON` and `util.inspect`; a lint rule allows `reveal()` only in allowlisted modules | AC + CHECK | 3.0 |
| SEC-005 | No secret variable name starts with `FX_` (the loader refuses such a schema); a test runs `agentEnv` and `proofEnv` over a loader-populated environment and finds no secret | AC | 3.0 |
| SEC-006 | `.env.example` is committed with every variable, a placeholder, the command that generates it and its rotation cadence; a test checks it matches the loader schema and holds no real-looking value | CHECK | 3.0; every lot adding a variable |
| SEC-007 | Default secret files are `~/.config/factory/factory.env` and `~/.config/factory/db-admin.env` (overridable with `FACTORY_ENV_FILE`), outside every repository and worktree | AC | 3.0 |
| SEC-008 | A pre-commit hook running `fx check secrets --staged` is installed by `pnpm install` (`prepare` sets `core.hooksPath`) | AC | 3.0 |
| SEC-009 | CI runs an independent secret scanner (pinned by version and checksum, or an action pinned by SHA) over the full history (`fetch-depth: 0`) and `fx check secrets` over the tree, on every PR and on `main` | CHECK | 3.0 |
| SEC-010 | One-off scan of the whole existing history; the result (counts and fingerprints, no values) is recorded in the lot's PR; any finding follows the leak procedure | REVIEW | 3.0 |
| SEC-011 | Records and logs never hold a secret: the records writer and the logger redact `Secret` values; state records are scanned before the landing commit (ADR-0062), and their database replacement before insert | AC | 3.0; W3 state records to database |
| SEC-012 | A secret found in a prompt is masked before sending (ADR-0027) and raises a security finding (inbox and audit event) | AC | 3.0 (scan); W3 Runner (Runner path) |
| SEC-013 | `fx request pr` scans the PR title and body and refuses to post on a finding | AC | 3.0 |
| SEC-014 | `docs/security/secrets-runbook.md`: the rotation table, the leak procedure (revoke first, check logs, remove, record, regress) and the incident file template `docs/security/incidents/<date>-<slug>.md` | REVIEW | 3.0 |
| SEC-015 | Every rotation writes an audit event (name, key version); the inbox reminds the user when a secret's last rotation is older than its cadence | AC | W3 audit (event); W4 inbox (reminder) |
| SEC-016 | No secret in compose files, Dockerfiles, build arguments or image layers; secrets injected at run time (`env_file` or Docker secrets files); the compose file requires them with `${VAR:?}` | CHECK + REVIEW | W3 Postgres; W5 deployment |

## 2. Database (section 2)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-020 | SQLite file outside every repository and worktree (default `~/.local/share/factory/factory.db`); directory `0700`, database, `-wal` and `-shm` `0600`; `umask 077`; the core refuses a path inside a git working tree or with wider modes | AC | W3 database |
| SEC-021 | Pragmas at every open: `foreign_keys = ON`, `trusted_schema = OFF`, `journal_mode = WAL`, `secure_delete = ON` | AC | W3 database |
| SEC-022 | The host has full-disk encryption; the user confirms it at setup (audit event) | USER | W3 database |
| SEC-023 | Parameterized queries only; raw SQL only in the data-access module; a lint rule forbids query building and the raw-SQL escape hatch elsewhere; identifiers only from a fixed allowlist | CHECK | W3 database and every later lot |
| SEC-024 | Migrations versioned, forward-only, applied by the migration command with the migration role, never at app start; a check refuses `GRANT … TO PUBLIC`, `ALTER ROLE`, `SUPERUSER`, `BYPASSRLS`, `SECURITY DEFINER`, an extension outside the allowlist and `DROP` of a table or column without a reviewed marker; every migration is reviewed | CHECK + REVIEW | W3 database; every migration |
| SEC-025 | Postgres roles `factory_owner` (no login), `factory_migrator`, `factory_app` (no superuser, createdb, createrole, replication or bypassrls; connection limit; statement and idle-in-transaction timeouts; DML on listed tables only; `INSERT`/`SELECT` only on the audit table), `factory_backup` (`pg_read_all_data`); a test connected as `factory_app` proves it cannot run DDL, update or delete audit rows, or change roles | AC | W3 Postgres |
| SEC-026 | TLS required: `ssl = on`, `ssl_min_protocol_version = TLSv1.3`, `password_encryption = scram-sha-256`, `pg_hba.conf` with `hostssl … scram-sha-256` lines and a final `reject`; clients use `sslmode=verify-full`; development uses a script-generated CA; a test proves a non-TLS connection is refused | AC | W3 Postgres |
| SEC-027 | Postgres listens on loopback or the compose network only; a published port is `127.0.0.1:…`; never `trust` authentication | CHECK + AC | W3 Postgres; W5 deployment |
| SEC-028 | Development container image pinned by digest; the init script generates every password (32 random bytes) into the secret files with mode `0600`; no default or example password works | AC | W3 Postgres |
| SEC-029 | Superuser and migration passwords only in `db-admin.env`, read only by the database scripts; the core's schema does not contain them | AC | W3 Postgres |
| SEC-030 | Dedicated schema; `REVOKE ALL ON DATABASE … FROM PUBLIC`; no `CREATE` for `PUBLIC` on any schema; extensions from an allowlist | AC | W3 Postgres |
| SEC-031 | Row-level security (`ENABLE` and `FORCE`) on every tenant-scoped table as soon as a second tenant exists | REVIEW | any lot introducing a second tenant (W6) |
| SEC-032 | Daily backups encrypted with `age` to a recipient public key (private key offline), stored off the database host's disk, 7 daily and 4 weekly | AC | W3 database (SQLite); W3 Postgres; W5 deployment |
| SEC-033 | Restore test: automated in CI on a fixture database with a test key; a real restore by the user every quarter, recorded as an audit event | AC + USER | same as SEC-032 |
| SEC-034 | The SQLite to Postgres migration writes no dump in clear, or deletes it when it ends | AC | W3 Postgres |
| SEC-035 | Query logs never contain parameter values | AC | W3 database |

## 3. Authentication and sessions (section 3)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-040 | Better Auth pinned to an exact version at or above the fixed version of every published advisory touching the features used, listed in the lot's PR; a high or critical advisory on them is patched within 7 days | REVIEW + CHECK (SEC-111) | W4 authentication; every upgrade |
| SEC-041 | Only Better Auth's core and its GitHub and Google social providers; a lint rule refuses imports of the plugins ADR-0068 excludes (two-factor, SSO, OIDC provider, MCP, OAuth proxy, OAuth provider, organization, device authorization, SCIM, magic link, email OTP, username, phone number, anonymous) | CHECK | W4 authentication |
| SEC-042 | A provider is enabled only when its client id and secret are set; scopes GitHub `read:user user:email`, Google `openid email profile`; login tokens never reach repositories; provider tokens not stored after sign-in, or encrypted (`encryptOAuthTokens`) | AC | W4 authentication |
| SEC-043 | Authorization code flow with `state`; PKCE S256 for Google, and for GitHub if it supports it at pinning time (recorded); OAuth state in the database, never `storeStateStrategy: "cookie"`; Google ID token verified (signature, `iss`, `aud`, `exp`, `nonce`) | AC | W4 authentication |
| SEC-044 | Redirect URIs exact and HTTPS (`http://localhost` in development only); `callbackURL` accepted only as a same-origin path (open-redirect test) | AC | W4 authentication |
| SEC-045 | No password, email-link, OTP, phone, username or anonymous sign-in route exists (a test over the registered routes) | AC | W4 authentication |
| SEC-046 | Allowlist in the database, managed by `fx auth allow` / `fx auth revoke` and the bootstrap administrator from `FACTORY_BOOTSTRAP_ADMIN_EMAIL`; an entry matches only a provider-verified email; pinned to the provider's immutable account id at first sign-in; a later sign-in with another id is refused | AC (one test per refusal) | W4 authentication |
| SEC-047 | `disableSignUp: true` per provider and a `databaseHooks.user.create.before` refusal; a refused sign-in shows a generic message and writes an audit event | AC | W4 authentication |
| SEC-048 | No implicit account linking (`trustedProviders` empty): a sign-in with a second provider and the same verified email, without a session, gets no session on the existing user; explicit linking needs a fresh session and an allowlisted identity, and is audited; unlinking the last provider is refused | AC | W4 authentication |
| SEC-049 | Session cookie `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no `Domain`, `__Secure-` or `__Host-` prefix | AC | W4 authentication |
| SEC-050 | Sessions stored in the database, cookie cache off; sliding lifetime 12 hours, refresh at most hourly, absolute lifetime 7 days; a new token at every sign-in; all sessions of a user revoked when their role or allowlist entry changes | AC | W4 authentication |
| SEC-051 | Fresh session (10 minutes, new sign-in at the provider) for: allowlist and role changes, account linking, revoking other sessions, rotation actions, production approval | AC | W4 authentication; W5 deployment (approval) |
| SEC-052 | The library's CSRF checks stay on (a check refuses `disableCSRFCheck`); `trustedOrigins` an exact list; the API middleware refuses a state change with an untrusted `Origin` or `Sec-Fetch-Site: cross-site`; state changes only as JSON on `POST`/`PUT`/`PATCH`/`DELETE`; no `GET` route changes state | AC + CHECK | W3 API (middleware); W4 authentication |
| SEC-053 | Logout deletes the session server side; the UI lists and revokes sessions; `fx auth revoke-sessions [--all]`; removing an allowlist entry revokes the user's sessions and push subscriptions | AC | W4 authentication; W4 PWA (subscriptions) |
| SEC-054 | Two-factor authentication on the allowlisted GitHub and Google accounts, preferably passkey or security key; the user's confirmation recorded as an audit event; the runbook says how to check it | USER + REVIEW | W4 authentication |
| SEC-055 | Roles (ADR-0025) read from the database at every request, never from provider claims; deny by default: one typed route table declares each route's role and project scope; a test fails on any registered route without a declaration; a resource of another project answers `404` | AC + CHECK | W3 API (route table); W4 authentication (roles) |
| SEC-056 | Better Auth `rateLimit` enabled in every environment, database storage, sign-in and callback 10 per minute per client; API limits per session and per client (`429` with `Retry-After`); IPv6 bucketed by `/64`; `ipAddressHeaders` only behind a proxy that overwrites the header | AC | W3 API (API limits); W4 authentication |
| SEC-057 | Lockout: 10 refused sign-ins or `401`/`403` from one client in 10 minutes block it with exponential back-off up to 1 hour, an audit event and an immediate alert | AC | W4 authentication |

## 4. API and web (section 4)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-060 | The core binds `127.0.0.1` by default; the loader refuses a non-loopback bind without TLS settings, and refuses any non-loopback bind until the authentication lot has landed | AC | W3 API; W4 authentication; W5 deployment |
| SEC-061 | A schema validates every input at the edge (bodies, query strings, path parameters, read headers, `Last-Event-ID`, push subscriptions, agent output files, repository YAML, the `.env`); unknown keys refused; body size bounded (1 MiB default); a lint rule limits raw `JSON.parse` to the boundary module | AC + CHECK | W3 API and every lot adding a route or an input |
| SEC-062 | Same origin for UI and API, no CORS headers by default; in development an exact origin allowlist; never `*`, never a reflected `Origin` (test) | AC | W3 API; W4 UI |
| SEC-063 | On every response class (API, errors, static files, SSE): the CSP of ADR-0068 section 4, HSTS on HTTPS, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, COOP and CORP `same-origin`; `Cache-Control: no-store` on authenticated API responses (test per class) | AC | W3 API; W4 UI |
| SEC-064 | A CSP exception needed by a pinned UI library is recorded in the override register with its reason; no `unsafe-inline` or `unsafe-eval` for scripts | REVIEW | W4 UI |
| SEC-065 | Untrusted content (specs, documents, agent outputs, repository files) rendered as text or through one sanitizing component; a lint rule forbids `dangerouslySetInnerHTML` elsewhere | CHECK | W4 UI |
| SEC-066 | Mockups render in an `<iframe sandbox>` without `allow-same-origin` (and without `allow-scripts` unless reviewed), served with their own restrictive CSP | AC | W5 design session |
| SEC-067 | One error format (`application/problem+json`, stable code, opaque error id); no stack trace, query, disk path, secret or library message in a response (test forcing an internal error) | AC | W3 API |
| SEC-068 | Outbound hosts from an allowlist; the server never fetches a client-supplied URL (except push endpoints, SEC-078) | AC + REVIEW | W3 API; W3 Runner; W4 PWA |
| SEC-069 | No file upload in the MVP; a lot that adds one amends ADR-0068 first | REVIEW | any |

## 5. SSE and PWA push (section 4)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-075 | SSE: per-event authorization hook (events of projects the user has a role on), ids and summaries only, no secret; `Origin` checked; at most 5 streams per user; heartbeat and idle timeout; `Last-Event-ID` replay bounded and authorized like live events; no credential in a query string | AC | W3 SSE (hook, caps, content); W4 authentication (session wiring) |
| SEC-076 | A revoked session's streams close within 60 seconds | AC | W4 authentication |
| SEC-077 | VAPID key pair generated by a script; private key only in the secret file; public key served | AC | W4 PWA |
| SEC-078 | Subscribe and unsubscribe need a session and pass the CSRF middleware; a subscription is bound to the user and session; it is removed on that session's logout or revocation, on allowlist removal, and on a `404` or `410` from the push service; the endpoint must be HTTPS on an allowlisted push service host | AC | W4 PWA |
| SEC-079 | Push payloads minimal and generic (count and id); content fetched after authentication; sends rate-limited per user | AC | W4 PWA |
| SEC-080 | The service worker caches only the static shell, never an authenticated API response, and clears its caches at logout; the manifest holds no secret | AC | W4 PWA |

## 6. Runner and agents (section 5)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-090 | One container per agent run: non-root, read-only root filesystem, only the run's worktree read-write (plus the engine's config directory), `tmpfs` for temporary files, all capabilities dropped, `no-new-privileges`, no Docker socket, no host network, no host home, no secret files, no SSH or `gh` configuration (a test inspects the run's container configuration) | AC | W3 Runner |
| SEC-091 | No secret of value (anything but a local development database password) on a machine where agents run before SEC-090 lands; W4's authentication lot depends on the Runner lot | REVIEW (wave plan and lot dependencies) | W3 plan; W4 plan |
| SEC-092 | Egress allowlist through a logging proxy (engine hosts, package registry); no inbound port | AC | W3 Runner |
| SEC-093 | Per-run limits: CPU, memory, process count, worktree disk quota, wall-clock timeout, output size; a ceiling of concurrent runs; the cost caps (ADR-0066) | AC | W3 Runner |
| SEC-094 | Interim, until SEC-090: deny rules on reading the secret directory, `~/.ssh`, `~/.config/gh` and the database directory in the engine's settings; the engine's own sandbox mode if the pinned CLI offers one | AC | 3.0 (deny rules); W3 Runner (sandbox check) |
| SEC-095 | Agents receive no credential: a test proves that the run's environment and mounts hold none of the loader's secrets and no GitHub token | AC | W3 Runner |
| SEC-096 | Machine account as a GitHub App with contents and pull requests write, checks and metadata read, short-lived installation tokens, private key in the secret file; git operations only by kernel scripts outside the agent | AC + USER | W3 Runner; W5 switch |
| SEC-097 | `pnpm` dependency lifecycle scripts off except an explicit `onlyBuiltDependencies` list | CHECK | 3.0 |
| SEC-098 | The factory takes work only from allowlisted GitHub accounts and never runs code of a PR it did not create | AC | W5 switch |
| SEC-099 | A dependency added to the lockfile is flagged by a check on the lockfile diff and becomes a review item | CHECK + REVIEW | 3.0 |

## 7. Supply chain and CI (section 6)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-110 | `--frozen-lockfile` everywhere; exact versions in every `package.json` (a check refuses ranges) | CHECK | 3.0 |
| SEC-111 | `pnpm audit --audit-level high` fails CI; exceptions in `.factory/security/audit-allow.yaml` (advisory id, reason, expiry at most 30 days) | CHECK | 3.0 |
| SEC-112 | Dependabot for npm and GitHub Actions, weekly, grouped, never auto-merged; security updates reviewed within 7 days (48 hours if critical) | CHECK (config) + USER | 3.0 |
| SEC-113 | `minimumReleaseAge` of 3 days (4320 minutes) in `pnpm-workspace.yaml` | CHECK | 3.0 |
| SEC-114 | Every `uses:` pinned by full commit SHA with the version in a comment (a check refuses others); a pinned workflow linter (zizmor or actionlint) runs in CI | CHECK | 3.0 |
| SEC-115 | Every workflow: top-level `permissions: contents: read`, raised per job only; `persist-credentials: false`; no `pull_request_target` checking out PR code; no self-hosted runner; `timeout-minutes` on every job | CHECK (linter) + REVIEW | every workflow change |
| SEC-116 | No secret in CI beyond `GITHUB_TOKEN`, never a model API key (ADR-0065), CI never runs agents; a deployment workflow uses a GitHub environment with a required reviewer, added by an amendment of ADR-0068 | REVIEW | every workflow change; W5 deployment |
| SEC-117 | Repository settings by the user: branch protection on `main` (PR required, required status checks, no force push, no deletion, conversation resolution), secret scanning with push protection, Dependabot alerts and security updates, CodeQL default setup, private vulnerability reporting | USER | before lot 3.0 merges |
| SEC-118 | `SECURITY.md` says how to report a vulnerability privately | AC | 3.0 |

## 8. Logging and audit (section 7)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-130 | Operational log: structured JSON, redaction of `cookie`, `authorization`, `set-cookie` and every `Secret`, no request or response body (test logs a request carrying them and asserts their absence) | AC | W3 API |
| SEC-131 | Audit table with the events of ADR-0068 section 7 (each lot adds its own events); fields time, actor, action, target, outcome, request id, client address truncated (IPv4 `/24`, IPv6 `/48`); never a secret, token, cookie or OAuth code | AC | W3 database (table); every lot emitting events |
| SEC-132 | Append-only: `INSERT`/`SELECT` grants only (Postgres), triggers aborting `UPDATE` and `DELETE` (SQLite); each row holds the hash of the previous one; `fx audit verify` checks the chain | AC | W3 database; W3 Postgres |
| SEC-133 | Security alerts (refused sign-ins over threshold, lockouts, role and allowlist changes, secret-scan findings, broken audit chain) notify the user immediately, outside ADR-0028's digest and minimum sample | AC | W3 measurement and alerts; W4 inbox |
| SEC-134 | Retention: audit log 13 months, operational logs 30 days, expired sessions deleted after 7 days, rate-limit records 24 hours; pruning by a scheduled, audited script | AC | W3 database; W4 authentication |
| SEC-135 | Engine raw outputs (`.factory/state/raw/`) in a `0700` directory, pruned after 30 days | AC | 3.0 |

## 9. Process

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-150 | Each W3, W4 and W5 request lists the SEC ids it touches; the specs review checks that each one is an AC or a review item | REVIEW | every W3–W5 lot |
| SEC-151 | The reviewer's playbook gets a security section: it checks the cited SEC items and reports a missing one as a `fix` finding | AC | 3.0 |
| SEC-152 | Each wave review re-checks ADR-0068 and the library facts it relies on (Better Auth, Postgres, Claude Code) | REVIEW | W3, W4, W5 reviews |

## Lots and items

| Area of the outline | Items |
|---|---|
| **3.0 Security foundations** (first W3 lot) | SEC-001 to SEC-014, SEC-094 (deny rules), SEC-097, SEC-099, SEC-110 to SEC-114, SEC-118, SEC-135, SEC-151 |
| W3 database (SQLite) and state records to the database | SEC-011, SEC-015, SEC-020 to SEC-024, SEC-032, SEC-033, SEC-035, SEC-131, SEC-132, SEC-134 |
| W3 API | SEC-052 (middleware), SEC-055 (route table), SEC-056 (API limits), SEC-060 to SEC-063, SEC-067, SEC-068, SEC-130 |
| W3 SSE | SEC-075 |
| W3 Runner | SEC-012, SEC-068, SEC-090, SEC-092 to SEC-096 |
| W3 Postgres | SEC-016, SEC-024 to SEC-030, SEC-032 to SEC-034, SEC-132 |
| W3 measurement and alerts | SEC-133 |
| W4 authentication | SEC-040 to SEC-057, SEC-060, SEC-076, SEC-134 |
| W4 UI (shell, views, inbox) | SEC-015 (reminder), SEC-062 to SEC-065, SEC-133 |
| W4 PWA and push | SEC-053, SEC-068, SEC-077 to SEC-080 |
| W5 design session | SEC-066 |
| W5 switch | SEC-096, SEC-098 |
| W5 deployment | SEC-016, SEC-027, SEC-032, SEC-033, SEC-051, SEC-060, SEC-116 |
| Every lot | SEC-023, SEC-061, SEC-115, SEC-150 |
| The user | SEC-022, SEC-033 (quarterly restore), SEC-054, SEC-112 (review), SEC-117 |

Ordering constraints: lot 3.0 lands before any database code. The Runner lot lands before W4's authentication lot (SEC-091). SEC-117 is set before lot 3.0 merges. Until the authentication lot lands, the core listens on loopback only (SEC-060).

## First W3 lot: 3.0 Security foundations

A request of seven stories (ADR-0056 allows 3 to 8), built by the loop like any lot, its request number assigned when its specs are written. It lands **before any database code**: once the database lot starts, credentials exist, and the loader, the scanners and the redaction must already be there. Estimate from W2's figures: about 17 to 23 USD of builds (2.40 to 3.30 USD a code story).

| Story | Content | Items | Depends on |
|---|---|---|---|
| S-1 | Ignore rules and example file: `.gitignore` entries, `.env.example` with its sync test, `SECURITY.md`, the runbook with the rotation table, the leak procedure and the incident template | SEC-002, SEC-006, SEC-014, SEC-118 | — |
| S-2 | The config loader: schema, fail-closed checks, default paths outside the repository, `Secret` type, no `process.env` copy, the `reveal()` lint rule, no `FX_` secret and the `agentEnv`/`proofEnv` test | SEC-003, SEC-004, SEC-005, SEC-007 | S-1 |
| S-3 | `fx check secrets`: patterns, canaries from the loader, fingerprints, the allowlist file with expiry, no override; added to the stack profile as rule `SEC-001`; the pre-commit hook | SEC-001, SEC-008 | S-2 |
| S-4 | Scans wired into the kernel: state records before the landing commit, the PR title and body before `fx request pr` posts, prompts before the engine call (mask and finding); raw output directory `0700` and its 30-day pruning | SEC-011, SEC-012, SEC-013, SEC-135 | S-3 |
| S-5 | Agent interim controls: deny rules on the secret directory, `~/.ssh`, `~/.config/gh` and the database directory in the engine settings | SEC-094 | S-2 |
| S-6 | CI and supply chain: the history secret-scan job and `fx check secrets` in CI, the one-off history scan, `pnpm audit` with its allow file, Dependabot configuration, `minimumReleaseAge`, `onlyBuiltDependencies`, the exact-version and pinned-`uses:` checks, the workflow linter, the lockfile-diff flag for new dependencies | SEC-009, SEC-010, SEC-097, SEC-099, SEC-110 to SEC-114 | S-3 |
| S-7 | The reviewer's playbook security section | SEC-151 | — |

Before the lot's PR merges, the user sets SEC-117 on the repository.
