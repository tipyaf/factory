# ADR-0072 — Installs on another machine: gateway and row-level security

- Status: Accepted for the need, what the row-level security separates, and the reach (user, 2026-12-23); the rest is proposed until the W5 deployment specs
- Date: 2026-12-23
- Need: UN-34 ([04-user-needs.md](../bootstrap/04-user-needs.md)). Decided by the user on 2026-12-23: an install on another machine needs, at the least, a gateway and row-level security; the row-level security separates companies and projects; the install is reached through a private network only. Everything else here is a proposal, the gateway product included.
- Builds on: ADR-0008, ADR-0009, ADR-0036, ADR-0068
- Changes, once accepted: two points of [ADR-0068](ADR-0068-security-baseline.md), below. ADR-0068 is **not edited now**: requests in progress cite it and their gates would become stale. A pointer to this ADR is written in ADR-0068 once REQ-057 and REQ-059 are built.
- Checklist: SEC-031 and SEC-070 of [security-checklist-w3-w5.md](../analyses/security-checklist-w3-w5.md)

## Context
ADR-0068 was written for one company per installation on the user's own machine. It says row-level security (RLS) is not required until a second tenant exists (section 2.2), and that the core binds `127.0.0.1`, the W5 deployment being reached through a private network only (section 4). The user's machine has full-disk encryption (SEC-022, confirmed on 2026-12-23). The user now states that the project can also be installed elsewhere, and that such an install needs a gateway and RLS.

SQLite has no row-level security: RLS applies to Postgres (ADR-0009), which arrives with the W5 deployment.

## What counts as "elsewhere" (proposed)
Any install on a machine other than the user's own machine, the one whose full-disk encryption the user confirmed: a server, a virtual machine, or another computer. It is judged by where the core and the database run, not by who connects.

Consequence, to accept or to change: **no install elsewhere is supported before the W5 deployment**, since it needs Postgres and the login of W4. The local install keeps SQLite behind one module (REQ-059) and is not changed by this ADR.

## The two points of ADR-0068 this changes
1. **Section 2.2, row-level security** ("not required now", and "RLS before a second tenant exists" in "Options not taken"): for an install elsewhere, RLS is required from its first day, with one company or several. The rule for a second tenant stays as written.
2. **Section 4, network exposure**: for an install elsewhere, a gateway is the only entry. The core is never reachable from outside its host, on the private network included. "Exposing it beyond the machine requires TLS and an explicit configuration value" becomes "is done only through the gateway". A public internet exposure still needs its own ADR.

## Threat model
- **The gateway guards against**: a client on the network speaking to the core directly; unencrypted traffic; unauthenticated requests reaching application code; floods and oversized bodies; access with no trace.
- **It does not guard against**: a flaw in the application behind a valid session; a compromised host; a stolen session or device.
- **RLS guards against**: a query of the application that forgets its project or company filter.
- **It does not guard against**: an application that sets the wrong scope; SQL injection, which can set the scope itself (covered by SEC-023, parameterized queries); the `postgres` superuser, the migration role and the backup role; disk theft (SEC-022, backups encrypted).
- With one company per installation (ADR-0036), company-level RLS separates nothing by itself: its value is per project, and in case a second company comes.

## Decision (proposed)

### Gateway
- The only published port of the install. TLS 1.2 or later, HTTP redirected or closed.
- Authentication **before** the core: a request with no valid proof does not reach it. Which proof is chosen at the W5 deployment specs (a session check by subrequest, or a client certificate); the private network alone is not one. The application's own login and per-route authorization (ADR-0068 section 3) stay: the gateway adds a layer and replaces nothing.
- Limits: request rate per client, stricter on sign-in paths; body size at most the core's (1 MiB by default); time limits, with a long read timeout and no buffering for the event stream.
- Access log, structured, naming fields one by one, so no `Cookie`, `Authorization` or query string is written.
- It overwrites the client address header and passes a `Host` the core allows (SEC-060).
- The core listens on a Unix socket shared with the gateway only, or on loopback of the same host. Nothing else of the install is published, Postgres included.

### Row-level security (Postgres)
- `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` on every table that holds project or company data, child tables included, with a policy for reads and for writes.
- The application connects as `factory_app`, without `BYPASSRLS` and not the owner (ADR-0068 section 2.2). Superusers and `BYPASSRLS` roles always bypass RLS; an owner does unless the table is forced ([PostgreSQL, Row Security Policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)).
- The scope (company and project) is set per transaction, never per connection, so a pooled connection keeps nothing. A query with no scope returns no row.
- Each table carries the columns its policy reads: no policy that joins to another table.
- Unique keys and foreign keys include the scope: referential integrity checks bypass RLS (same page), so a key without it can reveal that a row of another scope exists.
- Tests, connected as `factory_app`: for every table, a read, an update, a delete and an insert aimed at another scope fail or return nothing; a check lists the tables and fails on one without forced RLS.

### Gateway product
Compared on 2026-12-23 from the official documentation and release pages.

| | nginx | Caddy | Traefik |
|---|---|---|---|
| TLS certificate without a public port | External ACME client: the [ACME module](https://nginx.org/en/docs/http/ngx_http_acme_module.html) has no DNS challenge | [DNS challenge](https://caddyserver.com/docs/automatic-https) with a community provider module (custom build) | [DNS challenge](https://doc.traefik.io/traefik/https/acme/) built in |
| Client certificate (mTLS) | [Built in](https://nginx.org/en/docs/http/ngx_http_ssl_module.html) | [Built in](https://caddyserver.com/docs/caddyfile/directives/tls) | [Built in](https://doc.traefik.io/traefik/reference/routing-configuration/http/tls/tls-options/) |
| Authentication by subrequest | [`auth_request`](https://nginx.org/en/docs/http/ngx_http_auth_request_module.html), a build option; presence in the official packages inferred, not confirmed | [`forward_auth`](https://caddyserver.com/docs/caddyfile/directives/forward_auth) | [ForwardAuth](https://doc.traefik.io/traefik/middlewares/http/forwardauth/) |
| Rate limit | [`limit_req`](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html) | Not found in the standard build | [RateLimit](https://doc.traefik.io/traefik/middlewares/http/ratelimit/) |
| Upstream on a Unix socket | [Yes](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) | [Yes](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) | Not found in the pages read |
| Log | [Fields named one by one](https://nginx.org/en/docs/http/ngx_http_log_module.html), JSON escaping | [JSON, sensitive headers redacted by default](https://caddyserver.com/docs/caddyfile/directives/log) | [JSON, headers dropped by default](https://doc.traefik.io/traefik/observability/access-logs/) |
| Latest release, license | 1.30.9 stable, BSD 2-clause ([nginx.org](https://nginx.org/)) | 2.11.9 ([releases](https://github.com/caddyserver/caddy/releases/latest)) | 3.8.3 ([releases](https://github.com/traefik/traefik/releases/latest)) |
| 2026 advisories | [About 43 CVE ids](https://nginx.org/en/security_advisories.html), no severity given there | [At least 20, 7 high](https://github.com/caddyserver/caddy/security/advisories) | [At least 20, 18 high, October to December alone](https://github.com/traefik/traefik/security/advisories) |
| Exit | Configuration file only | Caddyfile only | Static and dynamic configuration, certificate store |

**Recommendation, not a decision: nginx.** Its official distribution covers limits, mTLS, the log and the socket without a custom build. Its cost: certificates come from a second tool (an ACME client with a DNS challenge, or the certificate of the private network) and the SSE settings are explicit. Caddy is the second choice: less to configure, but rate limiting and the DNS challenge need community modules in a build of our own, to pin and follow. To check before adoption: `auth_request` in the pinned image, the advisories of the pinned version, the licenses not verified here (Caddy, Traefik).

Exit for any of the three: the core knows nothing of the gateway but one client address header and the allowed `Host`, so replacing it changes deployment files only.

## What W3 and W4 must already do
- Every table that holds project or company data, in every schema, carries `company_id` and `project_id` (or `company_id` alone when it belongs to no project), and its unique keys include them.
- Lot 3.1 (REQ-059, architecture read on branch `claude/req-059-specs` at `15a8266f`) does **not** do this fully: `copy`, `imports` and `projects` carry `company_id` and `projects` is unique on company and key; `checkouts` and `records` carry `project_id` but no `company_id`; `sources` and `sightings` carry neither. Proposed: **do not change lot 3.1**. Its database is a copy rebuilt from the state files, and the W5 Postgres lot writes the schema again (REQ-059, proposal P-1): that lot adds the columns. The cost appears only if the switch of authority (W4) comes first: a forward-only migration that fills the columns from the existing references.
- Lots that add tables after 3.1 (live run state in 3.3, later lots) add both columns from their first migration.

## Consequences
- The deployment gains one service, its certificate and its configuration, all to patch and test.
- Every query of the server runs inside a transaction that sets the scope; a forgotten scope shows as an empty result.
- Extra columns, wider keys, one policy per table and their tests.
- The W5 deployment lots carry SEC-031 and SEC-070; they are named at the W5 specs (no W5 lot is in the plan file today).

## Options not taken
- No gateway, the private network and the core's login alone: refused by the user's decision.
- The core terminating TLS and limiting itself: it would be exposed, against the same decision.
- RLS in SQLite: it does not exist. Views or filters in the application are not an equivalent.
- One database or one schema per project: more migrations and backups, and no help to the reads across projects the board needs.
- RLS on the local install, by moving it to Postgres: heavier setup for the machine already covered; not asked.
- A hosted gateway service: a cloud dependency, against ADR-0008.

## Decided by the user (2026-12-23)
1. **What the row-level security separates**: the company **and** the project. Companies only was the other choice: simpler, but it separates nothing while an install holds one company.
2. **From where an install elsewhere is reached**: a private network (or VPN) only, as in ADR-0068. The public internet was the other choice; it would need stronger protections and its own ADR.
