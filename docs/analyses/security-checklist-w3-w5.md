# Security checklist for W3, W4 and W5

- What this file is: the per-item checklist of [ADR-0068](../decisions/ADR-0068-security-baseline.md). Every W3, W4 and W5 lot that touches an area below lists the item ids in its request, and turns each one into an **acceptance criterion with a test** or a **review item**, as the item's "How" column says. Lot specs cite the ids (`SEC-023`), not the text.
- Written 2026-12-13, on `main` at `d842ec4`. W3 to W5 are outlines ([03-waves.md](../bootstrap/03-waves.md)): the lot names in the "Lots" column are the outline's areas, not specified lots. The plan of each wave maps them to its real lots.
- Amended 2026-12-23 (user need UN-34): SEC-031 extended and SEC-070 added for installs on another machine, from [ADR-0072](../decisions/ADR-0072-installs-on-another-machine.md) (proposed).
- Amended 2026-12-23 (checkpoint A1; rulings in [03-waves.md](../bootstrap/03-waves.md#w3--core)): SEC-021, SEC-052 and SEC-060, and the lots of the items that leave W3. "Switch lot" is the switch of authority to the database.
- Amended 2026-12-30 (ruling on the plan of W4): the switch goes to W5, and its W4 items go to lot 4.5 (secrets, audit trail, encrypted backup).
- Amended 2026-12-30 (user): SEC-091 has one dated exception, in [Exceptions](#exceptions).
- Amended 2026-12-31 (user): a USER item always waits for the user's yes before the merge ([ADR-0016](../decisions/ADR-0016-pr-and-full-suite-per-request.md#amendments)), and a risk that they validated by name is a choice, not a defect; that the accepted risk of SEC-091 is one is our reading ([ADR-0079](../decisions/ADR-0079-no-legacy.md#explanations-of-ours)).
- If an item becomes an executable rule (ADR-0022), the rule file keeps the same id (for example `.factory/rules/SEC-001.md`).
- Ids are grouped by section (secrets 001–019, database 020–039, authentication 040–059, API and web 060–074, SSE and push 075–088, Runner and agents 089–109, supply chain 110–129, logging and audit 130–149, process 150–); gaps are reserved for later items of the same section. An id is never reused for another requirement.

How an item is proved:
- **AC**: an acceptance criterion of the lot's story, with a test.
- **CHECK**: an automated check (an `fx check`, a lint rule, a CI step, a profile rule) that fails the build; the story that adds it proves it with a test.
- **REVIEW**: an item of the specs review or of the human PR review, cited by id in the review.
- **USER**: a setting or a confirmation only the user can make; recorded (audit event or review note). It always waits for the user's yes before the merge (user, 2026-12-31; [ADR-0016](../decisions/ADR-0016-pr-and-full-suite-per-request.md#amendments)).

## 1. Secrets (ADR-0068 section 1)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-001 | `fx check secrets` scans a given input (staged diff, story diff as a profile rule, state records before the landing commit, PR body before posting, prompt before the engine call, whole tree) with high-confidence patterns and exact-match canaries of every secret value the loader knows; reports the variable name or pattern id and a SHA-256 fingerprint, never the value; accepted false positives only in `.factory/security/secret-scan-allow.yaml` with reason and expiry; no `fx gate override` of a finding | CHECK + AC | 3.0 (patterns); canaries with the loader (SEC-003) |
| SEC-002 | `.gitignore` ignores `.env`, `.env.*` and `*.env` except `.env.example`; every Docker build context has a `.dockerignore` with the same entries | CHECK | 3.0; any lot adding a Dockerfile |
| SEC-003 | One config loader with a typed schema of every variable; fails closed at start on: missing or malformed value, placeholder or known default value, unknown variable, file mode wider than `0600` or directory wider than `0700`, file inside a git working tree; the message names the variable and the rule, never the value | AC (one test per refusal) | 4.5 |
| SEC-004 | The loader does not copy secrets into `process.env`; secrets are a `Secret` type printing `[redacted:<NAME>]` through `toString`, `toJSON` and `util.inspect`; a lint rule allows `reveal()` only in allowlisted modules | AC + CHECK | 4.5 |
| SEC-005 | No secret variable name starts with `FX_`, because `agentEnv` passes every `FX_*` variable except `FX_ACTOR` to agents (the loader refuses such a schema); a test runs `agentEnv` and `proofEnv` over a loader-populated environment and finds no secret | AC | 4.5 |
| SEC-006 | `.env.example` is committed with every variable, a placeholder, the command that generates it and its rotation cadence; a test checks it matches the loader schema and holds no real-looking value | CHECK | 4.5; every lot adding a variable |
| SEC-007 | Default secret files are `~/.config/factory/factory.env` and `~/.config/factory/db-admin.env` (overridable with `FACTORY_ENV_FILE`), outside every repository and worktree | AC | 4.5 |
| SEC-008 | A pre-commit hook running `fx check secrets --staged` is installed by `pnpm install` (`prepare` sets `core.hooksPath`) | AC | 3.0 |
| SEC-009 | CI runs an independent secret scanner (pinned by version and checksum, or an action pinned by SHA) over the full history (`fetch-depth: 0`) and `fx check secrets` over the tree, on every PR and on `main` | CHECK | 3.0 |
| SEC-010 | One-off scan of the whole existing history; the result (counts and fingerprints, no values) is recorded in the lot's PR; any finding follows the leak procedure | REVIEW | 3.0 |
| SEC-011 | Records and logs never hold a secret: the records writer and the logger redact `Secret` values; state records are scanned before the landing commit (ADR-0062), and their database replacement before insert | AC | 3.0 (scan before the landing commit); 3.1 (before insert); redaction of `Secret` with the loader (SEC-004) |
| SEC-012 | A secret found in a prompt is masked before sending (ADR-0027) and raises a security finding (inbox and audit event) | AC | 3.0 (scan); W3 Runner (Runner path) |
| SEC-013 | `fx request pr` scans the PR title and body and refuses to post on a finding | AC | 3.0 |
| SEC-014 | `docs/security/secrets-runbook.md`: the rotation table, the leak procedure (revoke first, check logs, remove, record, regress) and the incident file template `docs/security/incidents/<date>-<slug>.md` | REVIEW | 3.0 |
| SEC-015 | Every rotation writes an audit event (name, key version); the inbox reminds the user when a secret's last rotation is older than its cadence | AC | 4.5 (event); W4 inbox (reminder) |
| SEC-016 | No secret in compose files, Dockerfiles, build arguments or image layers; secrets injected at run time (`env_file` or Docker secrets files); the compose file requires them with `${VAR:?}` | CHECK + REVIEW | W5 deployment |

## 2. Database (section 2)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-020 | SQLite file outside every repository and worktree (default `~/.local/share/factory/factory.db`); directory `0700`, database, `-wal` and `-shm` `0600`; `umask 077`; the core refuses a path inside a git working tree or with wider modes | AC | W3 database |
| SEC-021 | Pragmas at every open: `foreign_keys = ON`, `trusted_schema = OFF`, `journal_mode = WAL`, `secure_delete = ON`, `busy_timeout` set and `synchronous` stated; every write in a short `BEGIN IMMEDIATE` transaction; one module opens the database and refuses SQLite older than 3.51.3; a test runs two writing processes | AC | W3 database |
| SEC-022 | The host has full-disk encryption; the user confirms it at setup (audit event) | USER | W3 database |
| SEC-023 | Parameterized queries only; raw SQL only in the data-access module; a lint rule forbids query building and the raw-SQL escape hatch elsewhere; identifiers only from a fixed allowlist | CHECK | W3 database and every later lot |
| SEC-024 | Migrations versioned, forward-only, applied by the migration command with the migration role, never at app start; a check refuses `GRANT … TO PUBLIC`, `ALTER ROLE`, `SUPERUSER`, `BYPASSRLS`, `SECURITY DEFINER`, an extension outside the allowlist and `DROP` of a table or column without a reviewed marker; every migration is reviewed | CHECK + REVIEW | W3 database; every migration |
| SEC-025 | Postgres roles `factory_owner` (no login), `factory_migrator`, `factory_app` (no superuser, createdb, createrole, replication or bypassrls; connection limit; statement and idle-in-transaction timeouts; DML on listed tables only; `INSERT`/`SELECT` only on the audit table), `factory_backup` (`pg_read_all_data`); a test connected as `factory_app` proves it cannot run DDL, update or delete audit rows, or change roles | AC | W5 deployment (Postgres) |
| SEC-026 | TLS required: `ssl = on`, `ssl_min_protocol_version = TLSv1.3`, `password_encryption = scram-sha-256`, `pg_hba.conf` with `hostssl … scram-sha-256` lines and a final `reject`; clients use `sslmode=verify-full`; development uses a script-generated CA; a test proves a non-TLS connection is refused | AC | W5 deployment (Postgres) |
| SEC-027 | Postgres listens on loopback or the compose network only; a published port is `127.0.0.1:…`; never `trust` authentication | CHECK + AC | W5 deployment |
| SEC-028 | Development container image pinned by digest; the init script generates every password (32 random bytes) into the secret files with mode `0600`; no default or example password works | AC | W5 deployment (Postgres) |
| SEC-029 | Superuser and migration passwords only in `db-admin.env`, read only by the database scripts; the core's schema does not contain them | AC | W5 deployment (Postgres) |
| SEC-030 | Dedicated schema; `REVOKE ALL ON DATABASE … FROM PUBLIC`; no `CREATE` for `PUBLIC` on any schema; extensions from an allowlist | AC | W5 deployment (Postgres) |
| SEC-031 | Row-level security (`ENABLE` and `FORCE`) on every tenant-scoped table as soon as a second tenant exists; and, for an install on another machine (UN-34, ADR-0072, proposed), on every table that holds project or company data, with a role without `BYPASSRLS`, the scope set per transaction and a test that tries to read across it | REVIEW | any lot introducing a second tenant (W6); W5 deployment |
| SEC-032 | Daily backups encrypted with `age` to a recipient public key (private key offline), stored off the database host's disk, 7 daily and 4 weekly | AC | 4.5; W5 deployment |
| SEC-033 | Restore test: automated in CI on a fixture database with a test key; a real restore by the user every quarter, recorded as an audit event | AC + USER | same as SEC-032 |
| SEC-034 | The SQLite to Postgres migration writes no dump in clear, or deletes it when it ends | AC | W5 deployment (Postgres) |
| SEC-035 | Query logs never contain parameter values | AC | W3 database |

## 3. Authentication and sessions (section 3)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-040 | Better Auth pinned to an exact version at or above the fixed version of every published advisory touching the features used, listed in the lot's PR; a high or critical advisory on them is patched within 7 days | REVIEW + CHECK (SEC-111) | W4 authentication; every upgrade |
| SEC-041 | Only Better Auth's core and its GitHub and Google social providers; a lint rule refuses imports of the plugins ADR-0068 excludes (two-factor, SSO, OIDC provider, MCP, OAuth proxy, OAuth provider, organization, device authorization, SCIM, magic link, email OTP, username, phone number, anonymous) | CHECK | W4 authentication |
| SEC-042 | A provider is enabled only when its client id and secret are set; scopes GitHub `read:user user:email`, Google `openid email profile`; login tokens never reach repositories; provider tokens not stored after sign-in, or encrypted (`encryptOAuthTokens`) | AC | W4 authentication |
| SEC-043 | Authorization code flow with `state`; **PKCE S256 for both providers** (a test asserts `code_challenge_method=S256` in the GitHub and Google authorization URLs); OAuth state in the database, never `storeStateStrategy: "cookie"`; Google ID-token sign-in off (`disableIdTokenSignIn`); in the redirect flow the factory itself asserts `iss` in {`https://accounts.google.com`, `accounts.google.com`}, `aud` = client id, `exp` in the future and `email_verified: true` (a `getUserInfo` override that returns null, which refuses the sign-in, unless the claims hold; one test per refusal) | AC | W4 authentication |
| SEC-044 | Redirect URIs exact and HTTPS (`http://localhost` in development only); `callbackURL` accepted only as a same-origin path (open-redirect test) | AC | W4 authentication |
| SEC-045 | No password, email-link, OTP, phone, username or anonymous sign-in route exists (a test over the registered routes) | AC | W4 authentication |
| SEC-046 | Allowlist in its own table, managed only by the local CLI (`fx auth allow`, `fx auth revoke`), the first administrator included (`fx auth allow github:<login> --role admin`). GitHub: the command resolves the numeric user id at allow time (`GET /users/{login}`), shows it for confirmation, and creates the user and its account row (provider `github`, account id = that number); sign-in matches by provider and account id. Google: the command writes a pending entry only; `databaseHooks.user.create.before` creates the user only for a pending Google entry with the same email and `email_verified: true`, and `databaseHooks.account.create.after` pins the `sub` and closes the entry; later sign-ins match by `sub` only. No sign-in ever goes through email matching | AC (one test per path and per refusal) | W4 authentication |
| SEC-047 | GitHub: `disableSignUp: true`. Every user creation outside the two paths of SEC-046 is refused by `databaseHooks.user.create.before`. A refused sign-in shows a generic message and writes an audit event | AC | W4 authentication |
| SEC-048 | `account.accountLinking.disableImplicitLinking: true` and `trustedProviders` empty: a sign-in with the same provider-verified email through a second provider, without a session, is refused with `account not linked` and gets no session (test); explicit `linkSocial` needs a fresh session and a pending allowlist entry for that identity, and is audited; unlinking the last provider is refused | AC | W4 authentication |
| SEC-049 | Session cookie `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no `Domain`, `__Secure-` or `__Host-` prefix | AC | W4 authentication |
| SEC-050 | Sessions stored in the database, cookie cache off; sliding lifetime 12 hours, refresh at most hourly, absolute lifetime 7 days; a new token at every sign-in; all sessions of a user revoked when their role or allowlist entry changes | AC | W4 authentication |
| SEC-051 | Fresh session (`freshAge` 10 minutes from the session's creation, after a provider round trip) for account linking and revoking other sessions. Documented limit: it proves a live provider session, not a new login (GitHub accepts only `prompt=select_account`; Google's `prompt` values do not force one). In W4, allowlist and role changes and rotation actions exist only in the local CLI, not in the web UI (a test over the route table finds no such route) | AC | W4 authentication |
| SEC-052 | The library's CSRF checks stay on (a check refuses `disableCSRFCheck`); `trustedOrigins` an exact list; the API middleware refuses a state change with an untrusted `Origin` or `Sec-Fetch-Site: cross-site`; state changes only as JSON on `POST`/`PUT`/`PATCH`/`DELETE`; no `GET` route changes state; from the first TCP port on, a request whose `Host` is not on an exact allowlist is refused | AC + CHECK | W4 authentication |
| SEC-053 | Logout deletes the session server side; the UI lists and revokes sessions; `fx auth revoke-sessions [--all]`; removing an allowlist entry revokes the user's sessions and push subscriptions | AC | W4 authentication; W4 PWA (subscriptions) |
| SEC-054 | Two-factor authentication on the allowlisted GitHub and Google accounts, preferably passkey or security key; the user's confirmation recorded as an audit event; the runbook says how to check it | USER + REVIEW | W4 authentication |
| SEC-055 | Roles (ADR-0025) read from the database at every request, never from provider claims; deny by default: one typed route table declares each route's role and project scope; a test fails on any registered route without a declaration; a resource of another project answers `404` | AC + CHECK | W3 API (route table); W4 authentication (roles) |
| SEC-056 | Better Auth `rateLimit` enabled in every environment, database storage, sign-in and callback 10 per minute per client; API limits per session and per client (`429` with `Retry-After`); IPv6 bucketed by `/64`; `ipAddressHeaders` only behind a proxy that overwrites the header | AC | W3 API (API limits); W4 authentication |
| SEC-058 | Passkey step-up (Better Auth passkey plugin, pinned after a check of its advisories) required for every sensitive action from the UI: allowlist and role changes, account linking, revoking other sessions, rotation actions, production approval, the yes of the user to an entry of `.factory/legacy.yaml` (ADR-0079); the first passkey enrolled only with a one-time code printed by the local CLI (`fx auth passkey-enrol`); a test proves each action is refused without a passkey assertion of the last 10 minutes | AC | W5 (before the sensitive actions reach the UI, production approval included) |
| SEC-057 | Lockout: 10 refused sign-ins or `401`/`403` from one client in 10 minutes block it with exponential back-off up to 1 hour, an audit event and an immediate alert | AC | W4 authentication |

## 4. API and web (section 4)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-060 | Until the authentication lot lands, the core listens only on a Unix socket in a `0700` folder: no TCP port, no route that changes state. From then on it binds `127.0.0.1` by default, with the login on every route and an exact `Host` allowlist; the loader refuses a non-loopback bind without TLS settings | AC | 3.2 (socket); W4 authentication (TCP); W5 deployment |
| SEC-061 | A schema validates every input at the edge (bodies, query strings, path parameters, read headers, `Last-Event-ID`, push subscriptions, agent output files, repository YAML, the `.env`); unknown keys refused; body size bounded (1 MiB default); a lint rule limits raw `JSON.parse` to the boundary module | AC + CHECK | W3 API and every lot adding a route or an input |
| SEC-062 | Same origin for UI and API, no CORS headers by default; in development an exact origin allowlist; never `*`, never a reflected `Origin` (test) | AC | W3 API; W4 UI |
| SEC-063 | On every response class (API, errors, static files, SSE): the CSP of ADR-0068 section 4 with `frame-ancestors 'none'`, HSTS on HTTPS, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, COOP and CORP `same-origin`; `Cache-Control: no-store` on authenticated API responses. One exception, the mockup route only (SEC-066): `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`. A test per class, the mockup route included | AC | W3 API; W4 UI; W5 design session (mockup route) |
| SEC-064 | A CSP exception needed by a pinned UI library is recorded in the override register with its reason; no `unsafe-inline` or `unsafe-eval` for scripts | REVIEW | W4 UI |
| SEC-065 | Untrusted content (specs, documents, agent outputs, repository files) rendered as text or through one sanitizing component; a lint rule forbids `dangerouslySetInnerHTML` elsewhere | CHECK | W4 UI |
| SEC-066 | Mockups render in an `<iframe sandbox>` without `allow-same-origin` (and without `allow-scripts` unless reviewed), served from the one mockup route with its own restrictive CSP, `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN` (the only framing exception of SEC-063) | AC | W5 design session |
| SEC-067 | One error format (`application/problem+json`, stable code, opaque error id); no stack trace, query, disk path, secret or library message in a response (test forcing an internal error) | AC | W3 API |
| SEC-068 | Outbound hosts from an allowlist; the server never fetches a client-supplied URL (except push endpoints, SEC-078) | AC + REVIEW | W3 API; W3 Runner; W4 PWA |
| SEC-069 | No file upload in the MVP; a lot that adds one amends ADR-0068 first | REVIEW | any |
| SEC-070 | Install on another machine (UN-34, ADR-0072, proposed): a gateway is the only entry (TLS, authentication before the core, request rate and size limits, access log without credentials); the core has no address reachable from outside the host; a test from outside the host reaches only the gateway | AC | W5 deployment |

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
| SEC-089 | **Before any further agent run, ahead of lot 3.0**: every agent run has the engine's OS sandbox in strict mode, through the settings the kernel already passes (`--settings`): `sandbox.enabled: true`, `sandbox.allowUnsandboxedCommands: false`, `sandbox.failIfUnavailable: true`; read denied for sandboxed commands (`sandbox.filesystem.denyRead`, `sandbox.credentials.files` deny entries) and for the built-in `Read` tool (`Read(...)` deny rules) on `~/.ssh`, `~/.gnupg`, `~/.config/gh`, `~/.config/factory`, `~/.local/share/factory`, `~/.aws`, `~/.docker/config.json`, `~/.netrc`, `~/.git-credentials`, `~/.npmrc`, `~/Library/Keychains` and the engine's credential file if on disk; `Bash(gh *)` and `Bash(security *)` denied; network limited to `sandbox.network.allowedDomains` (engine and registry hosts). AC: a real agent invocation fails to read `~/.ssh` through `Read`, `cat`, `node -e` and `python -c`, `gh auth token` fails, a host outside the allowlist is unreachable. Setting names re-checked against the installed CLI version | AC | its own one-story request (format of the ADR-0067 lane), before lot 3.0 |
| SEC-090 | One container per agent run: non-root, read-only root filesystem, only the run's worktree read-write (plus the engine's config directory), `tmpfs` for temporary files, all capabilities dropped, `no-new-privileges`, no Docker socket, no host network, no host home, no secret files, no SSH or `gh` configuration (a test inspects the run's container configuration) | AC | W3 Runner |
| SEC-091 | No **new** secret of value (anything but a local development database password) on a machine where agents run before SEC-090 lands; the secrets already there (SSH keys, `gh` token, engine login) are protected by SEC-089 meanwhile; W4's authentication lot depends on the Runner lot. One exception, for one secret on the user's Mac: [Exceptions](#exceptions) | REVIEW (wave plan and lot dependencies) | W3 plan; W4 plan |
| SEC-092 | Egress allowlist through a logging proxy (engine hosts, package registry); no inbound port | AC | W3 Runner |
| SEC-093 | Per-run limits: CPU, memory, process count, worktree disk quota, wall-clock timeout, output size; a ceiling of concurrent runs; the cost caps (ADR-0066) | AC | W3 Runner |
| SEC-094 | The engine sandbox of SEC-089 stays on inside the container (a test runs the SEC-089 checks in a container run) | AC | W3 Runner |
| SEC-095 | Agents receive no credential: a test proves that the run's environment and mounts hold none of the loader's secrets and no GitHub token | AC | W3 Runner |
| SEC-096 | Machine account as a GitHub App with contents and pull requests write, checks and metadata read, short-lived installation tokens, private key in the secret file; git operations only by kernel scripts outside the agent | AC + USER | first lot that needs the machine account; W5 switch |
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
| SEC-117 | Repository settings by the user: branch protection on `main` (PR required, required status checks, no force push, no deletion, conversation resolution), secret scanning with push protection, Dependabot alerts and security updates, CodeQL default setup, private vulnerability reporting. These are the settings of a public repository; once it is private, the amendment of ADR-0068 section 6 of 2026-12-23 says which ones stop and what takes their place (REQ-062) | USER | before lot 3.0 merges |
| SEC-118 | `SECURITY.md` says how to report a vulnerability privately | AC | 3.0 |

## 8. Logging and audit (section 7)

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-130 | Operational log: structured JSON, redaction of `cookie`, `authorization`, `set-cookie` and every `Secret`, no request or response body (test logs a request carrying them and asserts their absence) | AC | W3 API |
| SEC-131 | Audit table with the events of ADR-0068 section 7 (each lot adds its own events); fields time, actor, action, target, outcome, request id, client address truncated (IPv4 `/24`, IPv6 `/48`); never a secret, token, cookie or OAuth code | AC | 4.5 (table); every later lot emitting events |
| SEC-132 | Append-only: `INSERT`/`SELECT` grants only (Postgres), triggers aborting `UPDATE` and `DELETE` (SQLite); each row holds the hash of the previous one; the chain head (time, last row id, hash) is anchored outside the database every day, in the encrypted off-host backup and, from W4, in a push to the user's device; `core audit verify` checks the chain against the last anchor and raises a security alert on a mismatch | AC | 4.5; W5 deployment (Postgres); W4 PWA (push anchor) |
| SEC-133 | Security alerts (refused sign-ins over threshold, lockouts, role and allowlist changes, secret-scan findings, broken audit chain) notify the user immediately, outside ADR-0028's digest and minimum sample | AC | W3 measurement and alerts; W4 inbox |
| SEC-134 | Retention: audit log 13 months, operational logs 30 days, expired sessions deleted after 7 days, rate-limit records 24 hours; pruning by a scheduled, audited script | AC | 4.5; W4 authentication |
| SEC-135 | Engine raw outputs (`.factory/state/raw/`) in a `0700` directory, pruned after 30 days | AC | 3.0 |

## 9. Process

| Id | Requirement | How | Lots |
|---|---|---|---|
| SEC-150 | Each W3, W4 and W5 request lists the SEC ids it touches; the specs review checks that each one is an AC or a review item | REVIEW | every W3–W5 lot |
| SEC-151 | The reviewer's playbook gets a security section: it checks the cited SEC items and reports a missing one as a `fix` finding | AC | 3.0 |
| SEC-152 | Each wave review re-checks ADR-0068 and the library facts it relies on (Better Auth, Postgres, Claude Code) | REVIEW | W3, W4, W5 reviews |

## Exceptions

An exception names its item, each secret it covers and its end. What it does not name stays refused.

**SEC-091, the sign-in on the user's Mac.** Reasons, the user's words and what stays open: [ADR-0068, amendment of 2026-12-30](../decisions/ADR-0068-security-baseline.md#amendments). A script reads the block below (lot 4.6a); its form changes only with that script.

<!-- exception: SEC-091 -->
```yaml
item: SEC-091
accepted: 2026-12-30
secrets:
  - name: GITHUB_CLIENT_SECRET
    version: 1
ends_with: docs/bootstrap/reviews/W4.md
expires: 2027-03-31
```
<!-- /exception -->

- `secrets`: the GitHub client secret, alone. `version` follows the `secret_rotated` events of the audit trail (REQ-087 S-5); it is 1 while there is none. A rotation of the same secret changes the version here and needs no new question.
- The exception ends on the day the review named by `ends_with` is signed, after the day `expires` (UTC), or when no process driven by an agent runs any more under the account that can read the file (the kernel's runs, the sessions and the tests on the Mac), whichever comes first. The user accepted "une date de fin" and was told that it is at the latest the close of W4. **The day in `expires` was set by the factory**, so that a script has a date to read while W4 has none; the user has not been told it.
- Conditions, each one a criterion of lot 4.6a or 4.18:
  1. the page answers on this Mac only, and the core refuses any other address;
  2. the key of the sessions is made at each start and never written, and `BETTER_AUTH_SECRETS` is not in the file until lot 4.18;
  3. a real agent run and a command of the loop fail to read a marker file in the two folders of the factory, proved before the user puts the secret in the file;
  4. past the end, the page and the inbox say so and the question is asked again;
  5. before the page is reached from elsewhere: a new answer of the user, a new secret, the old one deleted at GitHub, every session ended.
- **Not covered by the protection**: every program that runs as the user (Claude Code sessions, tests run directly on the Mac, an installed package, another application). This is the risk that the user accepted. Our reading, not their words: they validated it by name, so it is a choice and not a defect ([ADR-0079](../decisions/ADR-0079-no-legacy.md#explanations-of-ours)).

## Lots and items

| Area of the outline | Items |
|---|---|
| **Engine sandbox request** (one story, before lot 3.0) | SEC-089 |
| **3.0 Security foundations** | SEC-001, SEC-002, SEC-008 to SEC-014, SEC-097, SEC-099, SEC-110 to SEC-114, SEC-118, SEC-135, SEC-151 |
| 3.1 Database (copy) | SEC-011, SEC-020 to SEC-024, SEC-035, SEC-061 |
| 3.2 API | SEC-055 (route table), SEC-056 (API limits), SEC-060 to SEC-063, SEC-067, SEC-068, SEC-130 |
| 3.2 Event stream | SEC-075 |
| 3.3 Runner | SEC-012, SEC-068, SEC-090, SEC-092 to SEC-095 |
| W3 and W4 plans | SEC-091 (its exception: 4.6a and 4.18) |
| 4.5 Secrets, audit trail, backup | SEC-001 (canaries), SEC-003 to SEC-007, SEC-011 (redaction), SEC-015 (event), SEC-032, SEC-033, SEC-131, SEC-132, SEC-134 |
| First lot that brings the machine account | SEC-096 |
| 3.7 Measurement and alerts | SEC-133 |
| W4 authentication | SEC-040 to SEC-057, SEC-060, SEC-076, SEC-134 |
| W4 UI (shell, views, inbox) | SEC-015 (reminder), SEC-062 to SEC-065, SEC-133 |
| W4 PWA and push | SEC-053, SEC-068, SEC-077 to SEC-080, SEC-132 (push anchor) |
| W5 design session | SEC-063 (mockup route), SEC-066 |
| W5 sensitive actions in the UI | SEC-058 |
| W5 switch | SEC-096, SEC-098 |
| W5 deployment, Postgres included | SEC-016, SEC-024 to SEC-034, SEC-058, SEC-060, SEC-070, SEC-116, SEC-132 |
| Every lot | SEC-023, SEC-061, SEC-069, SEC-115, SEC-150 |
| Any lot introducing a second tenant (W6) | SEC-031 |
| Wave reviews (W3, W4, W5) | SEC-152 |
| The user | SEC-022, SEC-033 (quarterly restore), SEC-054, SEC-112 (review), SEC-117 |

Ordering constraints: the engine sandbox request (SEC-089) lands before lot 3.0, and before any further agent run if the running lot allows it. Lot 3.0 lands before any database code. The Runner lot lands before W4's authentication lot (SEC-091). SEC-117 is set before lot 3.0 merges. Until the authentication lot lands, the core listens on a Unix socket only (SEC-060).

## Before lot 3.0: the engine sandbox request

One story in its own request (SEC-089), in the format of the hotfix lane (ADR-0067: the next free `REQ-nnn`, type `bug`, component `kernel`, one story, its own PR to `main`), built as soon as the running lot allows and **before lot 3.0**, which agents build. It depends on nothing else: the kernel already passes the engine's settings inline (`--settings` in `packages/kernel/src/engine/claude-code.ts`), and the story adds the `sandbox` block, the `Read(...)` and `Bash(...)` deny rules and the network allowlist. Its acceptance test runs a real agent invocation (reading `~/.ssh` through `Read`, `cat`, `node -e` and `python -c`; `gh auth token`; a host outside the allowlist) and fails before the change. Estimate: one code story, 2.40 to 3.30 USD.

## Lot 3.0: Security foundations

About four stories, before any database code. The secret loader is not in it: with SQLite and a Unix socket, W3 has no credential to load. It comes as the first story of the first lot that brings a secret. The lot's specs leave out what is already done.

| Content | Items |
|---|---|
| `fx check secrets` (patterns, fingerprints, the allowlist file with expiry, no override), its hook and CI step, wired to the state records, the pull request text and the prompts | SEC-001, SEC-002, SEC-008 to SEC-013 |
| Supply-chain checks still missing: release age, build script list, `pnpm audit`, pinned actions, new dependency flag | SEC-097, SEC-099, SEC-110 to SEC-114 |
| The specs gate refuses a W3 to W5 lot with no security item, and warns above five stories | the rule at the top of this file |
| Runbook, `SECURITY.md`, the reviewer's playbook section, raw output folder mode and 30-day pruning | SEC-014, SEC-118, SEC-135, SEC-151 |

Before the lot's PR merges, the user sets SEC-117 on the repository.
