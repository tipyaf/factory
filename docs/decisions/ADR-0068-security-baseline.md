# ADR-0068 — Security baseline for W3, W4 and W5

- Status: Proposed (accepted when the user merges its PR)
- Date: 2026-12-13
- Builds on: ADR-0008, ADR-0009, ADR-0010, ADR-0022, ADR-0025, ADR-0027, ADR-0031, ADR-0036, ADR-0061, ADR-0062, ADR-0065
- Amends: ADR-0058 and ADR-0040 (authentication: no local accounts, no passwords, no two-factor plugin, no SSO plugin in the MVP; section 3), ADR-0028 (security alerts are immediate, not in the daily digest; section 7), design section 10 (authentication paragraph) and design section 11 (secrets paragraph) for the MVP
- Checklist: [security-checklist-w3-w5.md](../analyses/security-checklist-w3-w5.md) — every rule below has a `SEC-nnn` id there, which lot specs cite

## Context
W3 builds the core (API, SQLite then Postgres, state records in the database, SSE events, Runner), W4 the interface, authentication and the PWA, W5 the switch and deployment. From W3 the factory holds secrets for the first time (database credentials, then OAuth client secrets, the session secret, VAPID keys, the GitHub machine account key) and, from W4, it answers HTTP requests. The user requires a very secure result, with three explicit rules:
- (a) database credentials and every secret live only in local `.env` files and never reach GitHub;
- (b) authentication through GitHub and/or Google (OAuth), the most secure option available;
- (c) strong security everywhere, including the database.

Facts this ADR starts from (checked 2026-12-13 on `main` at `d842ec4`, unless dated otherwise):
- The repository is **public** ([fork-pr-approval.md](../analyses/fork-pr-approval.md), note of 2026-12-13T21:01:37Z). Anything pushed, a PR body included, must be treated as published and scraped within minutes.
- `main` had **no branch protection** when last read (same analysis, §1, 2026-12-13T13:29Z), although ADR-0031 relies on "the repository's protection rules".
- `.gitignore` does not list `.env` files today.
- Agents run as the user's OS user, through headless Claude Code with `--permission-mode dontAsk`, `Read` and `Bash` allowed without a path restriction (`packages/kernel/src/engine/claude-code.ts`, `READ_TOOLS`). The permission rules restrict **edits**, not reads: an agent can read any file the user can, a `.env` file included. The engine's environment is an allowlist (`packages/kernel/src/engine/env.ts`, `agentEnv`): the proof variables, `CLAUDE_CONFIG_DIR` and **every variable starting with `FX_`**.
- State records are committed with each landing (ADR-0062) until W3 moves them to the database; their history stays public.
- CI already runs `pnpm install --frozen-lockfile`, pins its three actions by commit SHA, sets `permissions: contents: read` and `persist-credentials: false` (`.github/workflows/ci.yml`).
- Better Auth (ADR-0058), checked in its documentation and source on 2026-12-13:
  - its two-factor plugin gates only the credential sign-in paths (`/sign-in/email`, `/sign-in/username`, `/sign-in/phone-number`); a social (OAuth) sign-in is **never** gated by it;
  - it stores the OAuth `state` and the PKCE verifier (database by default, or an encrypted cookie with `storeStateStrategy: "cookie"`); it checks `Origin` and Fetch Metadata headers on its own routes against `trustedOrigins` (`advanced.disableCSRFCheck` turns all of that off); cookies default to `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` on HTTPS or with `advanced.useSecureCookies`;
  - it offers `disableSignUp` per provider, `databaseHooks.user.create.before` to refuse a user, `requireEmailVerification` per provider, `account.accountLinking` with `trustedProviders`, `account.encryptOAuthTokens`, `session.freshAge` with a fresh-session middleware, versioned secrets (`BETTER_AUTH_SECRETS`) for non-destructive rotation, and a `rateLimit` option;
  - published 2026 advisories include an account takeover through OAuth auto-linking to an unverified pre-registered email (CVE-2026-53516, fixed in 1.6.11), an OAuth `state` mismatch accepted with cookie-stored state and no PKCE (GHSA-wxw3-q3m9-c3jr), a two-factor bypass through the session cookie cache (GHSA-xg6x-h9c9-2m83), an IPv6 rate-limit bypass (CVE-2026-45364), pre-account hijacking through magic link and email OTP (GHSA-qq9h-g4jm-xgf3), and several critical or high advisories in the SSO, OIDC provider, MCP, OAuth proxy, OAuth provider, organization, device authorization and SCIM plugins (vendor's "Security update: June 2026" and the GitLab advisory index). The fixed versions are to be re-checked when the version is pinned (ADR-0058).

## Decision

### 1. Secrets

**1.1 Where secrets live.** Every secret (database passwords, `BETTER_AUTH_SECRET`/`BETTER_AUTH_SECRETS`, OAuth client secrets, VAPID private key, the GitHub App private key, a `claude setup-token` token if a server ever uses one, backup keys) lives **only in a local `.env` file**:
- default path `~/.config/factory/factory.env` (XDG config directory; overridable with `FACTORY_ENV_FILE`), **outside every repository and worktree**; directory mode `0700`, file mode `0600`, owned by the user that runs the factory;
- a separate file for administration secrets the running core never needs (the Postgres superuser and the migration role passwords: `~/.config/factory/db-admin.env`, same modes), read only by the database scripts;
- `.env`, `.env.*` and `*.env` are git-ignored anyway (except `.env.example`), and excluded from every Docker build context (`.dockerignore`), as a second barrier;
- a committed **`.env.example`** lists every variable with a placeholder (`<generate: 32 random bytes, base64>`), the scripts that generate it, and its rotation cadence. Never a real value, never a working default.

Rationale: outside the repository a `.env` cannot be added by `git add -A`, copied into a worktree, a build context or an archive of the repository. Rejected: a `.env` at the repository root as the only barrier (one `.gitignore` mistake from a public commit); an OS keychain or a vault (the user asked for `.env` files; a vault adds a service to run and secure; can be added later behind the same loader); secrets stored encrypted in the database as design section 11 describes (not needed while the installation has one company and one project, ADR-0036; it comes back with its own ADR if W6 needs per-project secrets, with envelope encryption under a key from the `.env`).

**1.2 One validated config loader.** The core, the kernel and every script read configuration through **one loader module** (a small shared package, placed by the first W3 lot, SEC-003):
- a typed **schema** of every variable (type, required or not, secret or not, format and minimum length; generated secrets at least 32 random bytes);
- **fails closed at start**: missing or malformed variable, a value equal to the `.env.example` placeholder or to a known default (`postgres`, `password`, `changeme`…), an unknown variable in the file (typo), the file's mode wider than `0600` or its directory wider than `0700`, the file inside a git working tree → the process exits with a message naming the variable and the rule, **never the value**;
- reads the file into memory and **does not copy secrets into `process.env`**, so no child process inherits them;
- returns secrets wrapped in a `Secret` type whose `toString`, `toJSON` and `util.inspect` print `[redacted:<NAME>]`; only an explicit `reveal()` gives the value, and a lint rule limits `reveal()` to an allowlisted set of modules (the database client, the auth setup, the push sender, the GitHub client);
- **no secret variable name starts with `FX_`**: `agentEnv` passes every `FX_*` variable to agents, so the loader refuses a schema that declares one.

**1.3 Where a secret must never appear.** Git history (any branch), PR titles and bodies, issues and comments, state records (`.factory/state/*.jsonl` while they exist, then the database tables that replace them), operational logs, the security audit log, agent prompts, agent environments, agent output files (`.fx/`), engine raw outputs (`.factory/state/raw/`), SSE events, push payloads, error responses, CI logs and CI configuration.

**1.4 Secret scanning, three layers.**
- **Kernel: `fx check secrets`** (an executable rule, ADR-0022, rule id `SEC-001` in the stack profile's `rules[]`). It scans a given input — the staged diff, a story's diff at the build gate, the state records before the landing commit (ADR-0062), a PR body before `fx request pr` posts it, a prompt before the engine call, or the whole tree — with two detectors: high-confidence patterns (private key blocks, GitHub, Google, Anthropic and cloud token formats, database URLs with a password) and **exact-match canaries: every secret value the loader knows**, which gives no false positive. A finding is reported by variable name or pattern id and the SHA-256 fingerprint of the match, never the value. An accepted false positive goes into `.factory/security/secret-scan-allow.yaml` (fingerprint, reason, expiry date), reviewed like code. A secret-scan failure **cannot be overridden** with `fx gate override`.
- **Pre-commit hook** running `fx check secrets --staged`, installed by `pnpm install` (a `prepare` script setting `core.hooksPath`). A hook can be skipped, so it is a convenience, not the barrier.
- **CI**: a job runs an independent scanner (gitleaks, binary pinned by version and checksum, or an action pinned by SHA) over the **full history** (`fetch-depth: 0`) on every PR and on `main`, plus `fx check secrets` on the tree. And, set by the user on the repository: **GitHub secret scanning with push protection** (free for public repositories), which refuses a push that carries a known token format.
- A one-off scan of the existing history (public since 2026-12-07) is part of the first W3 lot.

Rejected: gitleaks alone (cannot know the local values, the strongest signal); an in-house scanner alone (one implementation, no second opinion on history); masking secrets in records instead of refusing (a secret that reached a record has already leaked: masking hides the incident).

Prompts follow ADR-0027: a secret found in a prompt is masked before sending, and the run raises a security finding (inbox and audit log), because the secret came from a file that is already somewhere it must not be.

**1.5 Agents never hold secrets.** The engine's environment stays an allowlist (`agentEnv`, `proofEnv`); a test proves that a loader-populated environment passes no secret through it. Git pushes, PRs and merges are made by kernel scripts outside the agent process with the machine account (ADR-0031). Until agents run under OS-level isolation (section 5), an agent can read any file of the user, the `.env` included: **no secret of value (anything but a local development database password) is placed on a machine where agents run before the isolation of section 5 lands** (SEC-091). The engine's own login (`CLAUDE_CONFIG_DIR`) must stay reachable by the engine; that is residual risk R-3.

**1.6 Rotation.** Every secret has a cadence and a procedure in `.env.example` and in the runbook `docs/security/secrets-runbook.md` (written by the first W3 lot):

| Secret | Cadence | Procedure |
|---|---|---|
| `BETTER_AUTH_SECRETS` (session and token encryption) | yearly, and on suspicion | add a new version first (`2:<new>,1:<old>`), restart; old data is decrypted by version, re-encrypted on write; drop the old version after the longest session lifetime |
| GitHub and Google OAuth client secrets | yearly, and on suspicion | create a second secret at the provider, swap in the `.env`, restart, delete the old one at the provider |
| Postgres app and migration role passwords | yearly, and on suspicion | `ALTER ROLE … PASSWORD` (SCRAM) with a generated value, update the `.env`, restart; app role first |
| GitHub App private key | yearly, and on suspicion | generate a new key in the App settings, swap, delete the old key |
| VAPID key pair | only on suspicion (rotation drops every push subscription) | new pair, clients resubscribe on next visit |
| `claude setup-token` token (server only, if used) | before its one-year expiry | new token, revoke the old one |
| Backup encryption key | yearly | new recipient for new backups; old private keys kept offline until the last backup they open expires |

Every rotation writes an audit event (name and key version, never the value). The inbox reminds the user when a secret's last rotation event is older than its cadence.

**1.7 After a leak.** A secret found anywhere it must not be is **compromised**, whatever the exposure time (the repository is public). In order:
1. **Revoke or rotate at the source first** (minutes, not hours), then restart the factory.
2. Read the audit log and the provider's logs for use of the secret since the leak.
3. Remove it where it leaked (edit the PR body, delete the log or record, rewrite git history only when the secret cannot be revoked). Removal never replaces rotation.
4. Record the incident in `docs/security/incidents/<date>-<slug>.md`: what, where, exposure window, actions, no value.
5. Add a regression: a scanner pattern, a test, or a checklist item.

### 2. Database

**2.1 SQLite phase (W3).**
- The database file lives **outside the repository and every worktree**: default `~/.local/share/factory/factory.db` (XDG data directory, configurable). Directory `0700`; database, `-wal` and `-shm` files `0600`; the core sets `umask 077`. The core refuses to open a database whose path is inside a git working tree or whose modes are wider.
- No credentials. Pragmas at every open: `foreign_keys = ON`, `trusted_schema = OFF`, `journal_mode = WAL`, `secure_delete = ON`.
- Encryption at rest is the host's **full-disk encryption** (FileVault or LUKS), a setup prerequisite the user confirms. Rejected: SQLCipher (native build and a key that would sit in the same `.env` the same OS user can read: no gain against the threats that remain once the disk is encrypted).
- The SQLite to Postgres migration script runs locally; any dump it writes is encrypted (as backups) or deleted when it ends.

**2.2 Postgres phase.**
- **Roles, least privilege.** `factory_owner` (`NOLOGIN`, owns the schema and every object); `factory_migrator` (login, may `SET ROLE factory_owner`, used only by the migration command, its password only in `db-admin.env`); `factory_app` (login, `NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`, a connection limit, `statement_timeout` and `idle_in_transaction_session_timeout` set on the role, `SELECT/INSERT/UPDATE/DELETE` on the listed tables only, **`INSERT` and `SELECT` only on the audit table**, no `TRUNCATE`, no DDL); `factory_backup` (member of `pg_read_all_data`, used only by the backup script). The `postgres` superuser has a generated password, kept in `db-admin.env`, used only by the init script. Objects live in a dedicated schema; `REVOKE ALL ON DATABASE … FROM PUBLIC` and no `CREATE` on any schema for `PUBLIC`. Extensions from an allowlist only.
- **TLS required, everywhere.** Server: `ssl = on`, `ssl_min_protocol_version = TLSv1.3`, `password_encryption = scram-sha-256`, `pg_hba.conf` with `hostssl … scram-sha-256` lines only and a final `reject`; client: `sslmode=verify-full` with the CA certificate. The local development container uses a CA and certificate generated by a script, so development runs the same path as production.
- **Network.** Postgres listens only on loopback or on the compose network; a published port is bound to `127.0.0.1`. Never `0.0.0.0`, never `trust` authentication (`POSTGRES_HOST_AUTH_METHOD` is never set to `trust`).
- **Local development through a container** (ADR-0008): image pinned by digest; credentials injected from the `.env` at run time (`env_file` or Docker secrets files), the compose file references them with `${VAR:?}` so a missing value fails; **never a default or example password**: the init script generates every password (32 random bytes).
- **Row-level security.** One company per installation (ADR-0036): no second tenant exists, so RLS is **not required now**; project-level access is enforced in the API (section 3.6). The first lot that introduces a second tenant (company) makes RLS mandatory on every tenant-scoped table, with `factory_app` without `BYPASSRLS` (already so) and tables `FORCE ROW LEVEL SECURITY`.

**2.3 Queries and migrations (both phases).**
- **Parameterized queries only.** No SQL built by string concatenation or template literals with values; identifiers (rare) come from a fixed allowlist. Raw SQL is allowed only in the data-access module; a lint rule forbids query-building calls and the raw-SQL escape hatch of the chosen library elsewhere.
- **Migrations**: versioned files, forward-only, applied by the migration command with the migration role, **never by the app at start**. A check refuses, outside an explicit reviewed marker, `GRANT … TO PUBLIC`, `ALTER ROLE`, `SUPERUSER`, `BYPASSRLS`, `SECURITY DEFINER`, `CREATE EXTENSION` outside the allowlist and `DROP` of a table or column. Every migration is a **review item** of the human PR review.
- Query logs never contain parameter values.

**2.4 Backups.** Daily (SQLite online backup or `VACUUM INTO`; Postgres `pg_dump` with `factory_backup`), **encrypted** with `age` to a recipient public key (the private key is kept offline, in the user's password manager, not on the factory machine), stored outside the database host's disk, retention 7 daily and 4 weekly. **Restore test**: automated in CI on a fixture database with a test key (proves the procedure), and a real restore by the user every quarter, recorded as an audit event.

### 3. Authentication and sessions

Amends ADR-0058 and ADR-0040 for the MVP: **OAuth only**, through Better Auth's core and its social providers.

- **Providers.** GitHub and Google, each enabled only when its client id and secret are set. Scopes minimal: GitHub `read:user user:email`; Google `openid email profile`. Login tokens are **never** used to reach repositories (that is the machine account, ADR-0031). The library stores no provider access or refresh token beyond the sign-in when it allows that; otherwise `account.encryptOAuthTokens: true`.
- **Flow.** Authorization code flow, server side, with `state` (always) and **PKCE S256** (where the provider supports it: Google does; GitHub's support is checked at pinning time and recorded), OAuth state kept in the database (the default), **never** `storeStateStrategy: "cookie"` (the advisory class of GHSA-wxw3-q3m9-c3jr). Google's ID token is verified (signature, `iss`, `aud`, `exp`, `nonce`) by the library. Redirect URIs are exact, HTTPS (`http://localhost` only in development), registered at each provider; no open redirect: `callbackURL` values must be same-origin paths.
- **No passwords at all.** No email-and-password, username, magic-link, email-OTP, phone or anonymous sign-in; the factory stores no password and no password hash.
- **Plugins.** Not used in the MVP: two-factor (it cannot gate an OAuth sign-in), SSO, OIDC provider, MCP, OAuth proxy, OAuth provider, organization, device authorization, SCIM. Each needs an ADR amendment to be added.
- **Version.** Pinned to an exact release at the start of W4 (ADR-0058), at or above the fixed version of every published advisory touching the features used; a high or critical advisory touching them is patched within 7 days.
- **Allowlist, no stranger sign-up.** Only allowlisted identities get a session:
  - the allowlist is in the database, managed by a local CLI command (`fx auth allow`, `fx auth revoke`) and, later, by an administrator in the UI with a fresh session; the first administrator comes from `FACTORY_BOOTSTRAP_ADMIN_EMAIL` in the `.env`;
  - an entry is a provider plus a **verified** email; at the first successful sign-in the entry is **pinned to the provider's immutable account id** (GitHub numeric user id, Google `sub`), and every later sign-in must match that id: a re-assigned or changed email never gives access;
  - the email must be verified by the provider (Google `email_verified`; GitHub's `/user/emails` `verified` flag on the primary address); an unverified email never matches;
  - users are created only by the allowlist command; `disableSignUp: true` on each provider and a `databaseHooks.user.create.before` refusal are both set (defense in depth). A refused sign-in shows a generic message and writes an audit event.
- **Account linking.** **No implicit linking**: a sign-in with a second provider never attaches to an existing user because the emails match (`trustedProviders` empty; the advisory class of CVE-2026-53516). Linking a second provider is an explicit action from a signed-in session with a fresh session (below), for an identity that is itself allowlisted, and is audited. Unlinking the last provider is refused.
- **Session cookies.** `HttpOnly`, `Secure` (`useSecureCookies: true`; the `__Secure-` or, where the library allows it, `__Host-` prefix), `SameSite=Lax`, `Path=/`, no `Domain` (no cross-subdomain cookies). Rejected: `SameSite=Strict` (breaks every deep link opened from outside the app, ADR-0010, and push notifications; CSRF is covered below).
- **Lifetime and rotation.** Sessions are stored in the database; **cookie cache off** (revocation must take effect at the next request; the advisory class of GHSA-xg6x-h9c9-2m83). Sliding lifetime 12 hours (`expiresIn`), refreshed at most every hour (`updateAge`), **absolute lifetime 7 days** from creation (checked by the API middleware). A new session token at every sign-in (no fixation); every session of a user is revoked when a role or allowlist entry of that user changes. **Fresh session** (`freshAge` 10 minutes, with a new sign-in at the provider, `prompt=login` or its equivalent) for sensitive actions: allowlist and role changes, account linking, revoking other sessions, rotation-related actions, production approval (ADR-0025, ADR-0032).
- **CSRF.** The library's origin and Fetch Metadata checks stay on (`disableCSRFCheck` is never set; a check refuses it in the config); `trustedOrigins` is an exact list from configuration, no wildcard. The factory's own API routes, which the library does not protect, get a middleware that rejects any state-changing request whose `Origin` is not trusted or whose `Sec-Fetch-Site` is `cross-site`, and accepts state changes only as JSON (`Content-Type: application/json`) on `POST`, `PUT`, `PATCH`, `DELETE`; `GET` never changes state.
- **Logout and revocation.** Logout deletes the session server side and clears the cookie; the UI lists the user's sessions and can revoke any or all; `fx auth revoke-sessions [--all]` from the local CLI for emergencies; removing an allowlist entry revokes the user's sessions and push subscriptions. Rotating `BETTER_AUTH_SECRETS` is the last resort.
- **Two-factor authentication.** **Delegated to the identity provider and required**: the allowlisted GitHub and Google accounts must have two-factor authentication on, preferably with a passkey or a security key. The factory cannot verify this for an OAuth sign-in; the setup records the user's confirmation as an audit event, and the runbook says how to check it at each provider. Residual risk R-2. A factory-side second factor (a Better Auth passkey as step-up for sensitive actions) is open question 2.
- **Roles and per-route authorization.** Roles per project (ADR-0025; MVP: User and Maintainer, plus the company administrator), read from the database at every request, **never** from provider claims or GitHub organization membership. **Deny by default**: every route declares its required role and project scope in one typed route table; a test lists every registered route and fails if one has no declaration. Object-level checks: a resource of another project answers `404`, as an absent one.
- **Rate limiting and abusive clients.** The library's `rateLimit` is **enabled in every environment** (its default enables it only in production), with database storage (not memory) and tight rules on sign-in and callback paths (10 per minute per client). The API adds per-session and per-client limits (`429` with `Retry-After`). IPv6 clients are bucketed by `/64`. `ipAddressHeaders` is set only behind a reverse proxy that overwrites the header. **Lockout**: repeated refused sign-ins or `401`/`403` from one client (10 in 10 minutes) block it with exponential back-off up to one hour, with an audit event and an immediate alert.

### 4. API and web

- **Network exposure.** The core binds `127.0.0.1` by default. Exposing it beyond the machine requires TLS and an explicit configuration value. The default deployment of W5 is reachable only **through a private network** (a VPN or tailnet with HTTPS), not from the public internet: see open question 1.
- **Input validation on every boundary.** HTTP bodies, query strings, path parameters, headers the code reads, SSE `Last-Event-ID`, push subscription objects, OAuth callback parameters (the library's), agent output files (ADR-0064), files and YAML read from repositories, the `.env` (section 1.2), webhook payloads if any: a schema validates each input at the edge, **unknown keys are refused**, sizes are bounded (request body 1 MiB by default, smaller per route). Types come from the schemas; `JSON.parse` output is never used without validation (a lint rule limits raw parsing to the boundary module).
- **CORS.** The UI is served by the core from the **same origin** as the API: no CORS headers at all by default. In development (Vite dev server) an exact origin allowlist with credentials; never `*`, never the request's `Origin` reflected.
- **Security headers** on every response, errors and static files included: `Content-Security-Policy` `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'` (no `unsafe-inline` or `unsafe-eval` for scripts; any style exception the pinned UI libraries need is recorded in the override register with its reason); `Strict-Transport-Security: max-age=63072000; includeSubDomains` on HTTPS; `X-Content-Type-Options: nosniff`; `X-Frame-Options: DENY`; `Referrer-Policy: no-referrer`; `Permissions-Policy` denying camera, microphone, geolocation, payment, USB and the rest by default; `Cross-Origin-Opener-Policy: same-origin`; `Cross-Origin-Resource-Policy: same-origin`; `Cache-Control: no-store` on every authenticated API response.
- **Untrusted content in the UI.** Specs, documents, agent outputs and repository files are untrusted: rendered as text or through a sanitizer; no `dangerouslySetInnerHTML` outside one reviewed sanitizing component (lint rule). Mockups (W5 design session) render in an `<iframe sandbox>` without `allow-same-origin` and `allow-scripts` unless reviewed, served with their own restrictive CSP.
- **Errors.** One error format (`application/problem+json`) with a stable code and an opaque error id; **no stack trace, query, path on disk, secret or library message** in a response; details only in the server log under that id. Authentication and authorization failures do not reveal whether a resource exists.
- **Outbound requests.** The server never fetches a URL supplied by a client, except push endpoints validated as below. Outbound hosts are an allowlist: GitHub API, the identity providers, the push services, the engine's own hosts.
- **SSE.** The stream is authenticated by the session cookie, checks `Origin`, and is **authorized per event** (a user receives only events of projects they have a role on), not only at connection. No secret and no full record content in events: ids and summaries; the client fetches details through the authorized API. A revoked session's streams close within 60 seconds. At most 5 concurrent streams per user; heartbeat and idle timeout; `Last-Event-ID` replay bounded and authorized like live events; no credential in a query string.
- **PWA and web push (ADR-0061).** VAPID key pair generated by a script, **private key only in the `.env`**, public key served. Subscribe and unsubscribe require a session and pass the CSRF middleware; a subscription is bound to the user and the session that created it, and is removed on logout of that session, on session revocation, on allowlist removal, and when the push service answers `404` or `410`. The endpoint must be HTTPS on a known push service host (allowlist), which prevents server-side request forgery. Payloads are minimal and generic ("1 question waits", an id); the content is fetched after authentication. Push sends are rate-limited per user. The service worker caches only the static shell, **never** authenticated API responses, and clears its caches at logout; the manifest holds no secret.
- **File uploads.** None in the MVP. A lot that adds one amends this ADR with size and type limits, content sniffing, storage outside the served paths under random names, and no execution.

### 5. Runner and agents

- **OS-level isolation is the boundary, not the engine's permission rules** (they restrict edits, not reads or `Bash`). The Runner (W3) runs every agent in **one container per run** (ADR-0008): non-root user, read-only root filesystem, only the run's worktree mounted read-write (and the engine's config directory, R-3), `tmpfs` for temporary files, all capabilities dropped, `no-new-privileges`, no Docker socket, no host network, no host home directory, no `.env`, no SSH or `gh` configuration.
- **Network egress allowlist**: the engine's hosts and the package registry (through a proxy that logs), nothing else. No inbound ports.
- **Resource limits** per run: CPU, memory, process count, disk quota of the worktree, wall-clock timeout, output size, plus the cost caps (ADR-0066) and a ceiling of concurrent runs.
- **Interim, until the container lands**: the controls already in place (worktree per run, `agentEnv`, `--tools=Bash,Read,Write,Edit`, edit rules, `--strict-mcp-config`), plus deny rules on reading the secret paths (the `.env` directory, `~/.ssh`, `~/.config/gh`, the database directory) as a speed bump, and the rule of section 1.5: no secret of value on the machine. The engine's own sandbox mode is used if the pinned CLI version offers one (checked by the Runner lot).
- **No credential beyond the allowlist.** Agents never receive the GitHub App key or tokens, database credentials, session secret, OAuth or VAPID secrets. Git operations are kernel scripts outside the container (ADR-0031). The machine account is a **GitHub App** with the minimum repository permissions (contents and pull requests write, checks read, metadata read), short-lived installation tokens, its private key in the `.env`.
- **Untrusted code and content.** Agent-written code and dependency scripts run only inside the container, without secrets. `pnpm` dependency lifecycle scripts stay off except an explicit `onlyBuiltDependencies` list. The factory never runs code from a PR it did not create, and never takes work (requests, issues, PR comments) from a GitHub account that is not allowlisted. Content an agent reads from outside (issues, pages, dependency files) is data, and the agent has no secret and no open network to exfiltrate to, which is what makes prompt injection survivable. A new dependency added by an agent is a **review item** and is flagged by a check on the lockfile diff.

### 6. Supply chain and CI

- **Lockfile frozen** (`--frozen-lockfile`, as today) in CI and in every factory install; exact versions in `package.json` (no ranges), as today.
- **Dependency audit** in CI: `pnpm audit --audit-level high` fails the build; an exception lives in `.factory/security/audit-allow.yaml` with the advisory id, reason and expiry date (at most 30 days).
- **Update policy**: Dependabot for npm and GitHub Actions, weekly, grouped, **never auto-merged**; security updates reviewed within 7 days (48 hours for critical); `minimumReleaseAge` in `pnpm-workspace.yaml` (3 days) so a freshly published, possibly compromised version is not taken at once.
- **GitHub Actions pinned by full commit SHA** (as today), with the version in a comment; a check refuses an unpinned `uses:`. A workflow linter (zizmor or actionlint, pinned) runs in CI.
- **Minimal workflow permissions**: `permissions: contents: read` at the top of every workflow, raised per job only when needed; `persist-credentials: false` on checkout; no `pull_request_target` that checks out PR code; no self-hosted runner for this public repository; `timeout-minutes` on every job.
- **No secret in CI beyond `GITHUB_TOKEN`.** In particular never a model API key: the engine runs on the user's subscription login, never on an API key (ADR-0065), and CI never runs agents. A deployment workflow (W5) uses a GitHub environment with a required reviewer and its own scoped secrets, added by an amendment of this ADR.
- **Code scanning**: GitHub CodeQL default setup for JavaScript/TypeScript (free on a public repository), set by the user.
- **Repository settings, set by the user** (the factory's machine account has no admin right, ADR-0031): branch protection on `main` (PR required, required status checks, no force push, no deletion, conversation resolution), secret scanning with push protection, Dependabot alerts and security updates, private vulnerability reporting, a `SECURITY.md` saying how to report a vulnerability.

### 7. Logging and audit

- **Two streams.** The operational log (structured JSON, with a redaction list: `cookie`, `authorization`, `set-cookie`, any `Secret`, request and response bodies never logged) and the **security audit log**, an append-only database table.
- **Audit events**: sign-in success, refusal (not allowlisted, unverified email, id mismatch) and error; logout; session revocation; account link and unlink; allowlist and role changes; lockouts; config load (which file, which secret **names**, key versions, never values); secret rotation; `.env` or database permission refusal at start; secret-scan findings; migration applied (version, role); backup and restore; push subscription added and removed; local administration commands; overrides of a security check where one is allowed.
- Each event: time, actor (user id, `kernel`, `agent:<run id>`, `system`), action, target, outcome, request id, client address truncated (IPv4 `/24`, IPv6 `/48`). **Never a secret value**, a token, a cookie or an OAuth code.
- **Append-only**: Postgres, `factory_app` has `INSERT` and `SELECT` only on the table; SQLite, triggers abort `UPDATE` and `DELETE`. **Tamper evidence**: each row carries a hash of the previous row; `fx audit verify` checks the chain.
- **Alerts**: refused sign-ins over the threshold, lockouts, role and allowlist changes, secret-scan findings and a broken audit chain notify the user **immediately**. This amends ADR-0028 for security events only (its daily digest and its 10-run minimum sample do not apply to them).
- **Retention**: audit log 13 months; operational logs 30 days; engine raw outputs (`.factory/state/raw/`, directory `0700`) 30 days; expired sessions deleted after 7 days; rate-limit records 24 hours; backups as in section 2.4. Pruning is a scheduled script, itself audited.

### 8. Threat model

**Assets.** A1 the engine's subscription login; A2 the GitHub machine account key and tokens; A3 the other secrets (OAuth client secrets, session secret, VAPID private key, database passwords, backup key); A4 the database (state, specs, identities, audit log); A5 the integrity of the repository, `main` and CI; A6 the host machine and the user's files on it; A7 availability and the subscription's usage limits.

**Actors.** The owner; a future allowlisted user; an internet attacker; a scraper of public repositories; a malicious contributor sending a PR to the public repository; a supply-chain attacker (npm package, GitHub Action); hostile content read by an agent (prompt injection); a misbehaving agent (confused deputy); malware already on the host (out of scope, noted).

| STRIDE | Threat | Main mitigations |
|---|---|---|
| Spoofing | Sign-in as the owner through a stranger's provider account, a re-assigned email or implicit linking | Allowlist pinned to the provider account id, verified email, no implicit linking, no sign-up (3) |
| Spoofing | Stolen session cookie | `HttpOnly`, `Secure`, short sliding and absolute lifetime, server-side revocation, private network exposure (3, 4) |
| Tampering | CSRF on the factory's API | `SameSite=Lax`, `Origin` and Fetch Metadata middleware, JSON only, no state change on `GET` (3) |
| Tampering | A malicious PR or dependency changes code or workflows | Branch protection, PR review, SHA-pinned actions, frozen lockfile, audit, release age, no PR code with secrets (6) |
| Tampering | Audit log edited to hide an intrusion | Append-only grants and triggers, hash chain, `fx audit verify` (7) |
| Repudiation | A role change or approval nobody admits | Audit events with actor and fresh session for sensitive actions (3, 7) |
| Information disclosure | A secret committed, posted in a PR body, a record, a log or a prompt | `.env` outside the repository, loader with `Secret` type, three scan layers with canaries, push protection (1) |
| Information disclosure | An agent reads the `.env` or the user's files | Container per run, no secret on the machine before it, egress allowlist (1.5, 5) |
| Information disclosure | XSS through rendered specs, documents or mockups | Strict CSP, sanitizer, sandboxed iframes (4) |
| Information disclosure | Database reached over the network or from a stolen disk | Loopback binding, TLS `verify-full`, SCRAM, full-disk encryption, encrypted backups (2) |
| Denial of service | Sign-in floods, SSE connection exhaustion, runaway agents | Rate limits and lockout, stream caps, per-run resource limits, cost caps (3, 4, 5) |
| Elevation of privilege | A route without an authorization check | Deny by default, route table, test over every route (3) |
| Elevation of privilege | SQL injection, or the app role altering the schema | Parameterized queries, lint rule, app role without DDL, migrations by a separate role (2) |
| Elevation of privilege | An agent pushes to `main` or escapes its worktree | Git operations outside the agent, GitHub App without admin, branch protection, container (5, 6) |

**Top risks**, ordered by likelihood times impact:
- R-1 — **An agent reads secrets or the user's files today** (no OS isolation yet). Mitigation: no secret of value before the container lands (SEC-091), container per run (SEC-090). Until then the user's own files (SSH keys, `gh` token) are readable by agents: a reason to land the isolation early in W3.
- R-2 — **The owner's provider account is taken over**, which gives the factory too. Mitigation: two-factor required at the provider, a fresh sign-in for sensitive actions, immediate alerts; open question 2 for a factory-side factor.
- R-3 — **The engine's login is readable by the agent process**, by construction. Mitigation: the container exposes only the engine's config directory, the egress allowlist limits where it can go, the login is revocable from the account settings.
- R-4 — **A secret reaches the public repository.** Mitigation: section 1 and the leak procedure.
- R-5 — **`main` has no protection**, so one bad push bypasses every check. Mitigation: branch protection by the user before W3's first lot merges.
- R-6 — **A compromised dependency or action.** Mitigation: section 6.
- R-7 — **An authentication library advisory.** Mitigation: minimal feature set, pinning above every fixed version, 7-day patch rule.

## Consequences
- The first W3 lot is a **security foundations lot**, before any database code: the `.gitignore` and `.env.example`, the config loader, `fx check secrets` with the pre-commit hook and the CI scan, the history scan, the redaction of records, logs and prompts, and the dependency audit and update policy (checklist, "First W3 lot"). Its specs cite the SEC ids.
- Every W3, W4 and W5 lot spec lists the SEC items it touches, as acceptance criteria (with tests) or review items. The specs review and the PR review check it; a specs-gate check that refuses a lot without them can come later, by its own request.
- The Runner lot of W3 must land the container isolation before W4 adds the first OAuth client secret on a machine where agents run.
- The user changes repository settings (branch protection, secret scanning with push protection, Dependabot alerts, CodeQL, private vulnerability reporting) before the first W3 lot merges; the factory cannot (ADR-0031).
- Design section 10's "local accounts with strong password policy and MFA, plus OIDC SSO" and design section 11's "secrets stored encrypted at rest" are amended for the MVP by sections 3 and 1.1.
- Costs: a few more stories in W3 (seven for the foundations lot, plus the container work in the Runner lot), a slower first sign-in setup (allowlist command), and occasional re-authentication at the provider for sensitive actions.
- Each section is re-checked at every wave review; library facts (Better Auth, Postgres, Claude Code) are re-checked when their version is pinned.

## Open questions for the user
1. **Network exposure of the deployed factory (W5).** Recommendation: reachable only through a private network (VPN or tailnet with HTTPS), never from the public internet; a public exposure would need its own ADR (reverse proxy, WAF-like limits, stricter lockout).
2. **A factory-side second factor.** Two-factor at GitHub/Google cannot be verified by the factory. Recommendation: no extra factor at sign-in in W4; add a **passkey step-up** (Better Auth passkey plugin) for the sensitive actions of section 3 in W5, after a check of that plugin's advisories.
3. **GitHub, Google, or both.** Recommendation: GitHub first (the user's development identity, numeric id pinning, required 2FA culture), Google as an optional second provider linked explicitly.

## Sources
- Better Auth documentation and source (checked 2026-12-13 through the Context7 index of `better-auth/better-auth`): `docs/content/docs/reference/security.mdx` (CSRF, OAuth state and PKCE, secret rotation), `docs/content/docs/concepts/oauth.mdx` (`requireEmailVerification`), `docs/content/docs/concepts/users-accounts.mdx` (account linking, `trustedProviders`), `docs/content/docs/concepts/session-management.mdx` (`expiresIn`, `updateAge`, `freshAge`), `docs/content/docs/concepts/cookies.mdx`, `docs/content/docs/reference/options.mdx` (`socialProviders`, `rateLimit`), `packages/better-auth/src/plugins/two-factor/index.ts` (gated sign-in paths), `packages/better-auth/src/cookies/index.ts` (cookie defaults), `packages/better-auth/src/oauth2/utils.ts` (`encryptOAuthTokens`).
- https://better-auth.com/blog/security-update-june-2026 and https://advisories.gitlab.com/pkg/npm/better-auth/ (advisories, read 2026-12-13).
- Repository: `packages/kernel/src/engine/env.ts`, `packages/kernel/src/engine/claude-code.ts`, `.github/workflows/ci.yml`, `.gitignore`, [fork-pr-approval.md](../analyses/fork-pr-approval.md).
