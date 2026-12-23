---
format: 1
id: REQ-060
type: improvement
title: Read-only API and event stream of the core on a Unix socket
wave: W3
components: [core]
---
## Need
Lot 3.2 of the [W3 plan](../../../docs/bootstrap/03-waves.md#w3--core). The copy of [REQ-059](../REQ-059/request.md) has no reader but its own commands. The screen of W4 and the later lots need one typed, safe way to read it and to learn that it changed. Until the login lands, the core listens only on a Unix socket and changes nothing ([ADR-0068](../../../docs/decisions/ADR-0068-security-baseline.md), amendment of 2026-12-23).

## Scope
- A route table: each route declares its name, path, inputs, minimum role and project scope. A test fails on a registered route that lacks a declaration.
- One error format, one set of security headers and one input check for every route.
- Read routes for the copy's state, projects, requests, stories, runs, gates and cost. A resource of another project answers like an absent one.
- An event stream: an events table written in the same transaction as the change, ids that carry the epoch, bounded replay, an explicit reset, heartbeat, idle timeout, a stream cap.
- A command that serves all this on a Unix socket, stops cleanly and refuses a second start.

## Out of scope
- Any TCP port and any route that changes state.
- Login, sessions, roles read from a users table (W4); the UI.
- The live state of a run (lot 3.3, story 5); alerts and metrics (lot 3.7).
- The state of a lot or request (planned to merged): it needs `plan.yaml`, the request folders and the branches, which the copy does not hold. The W4 board needs it: this request's specs pull request names it in the [W4 plan](../../../docs/bootstrap/03-waves.md) as an entry item of the first board lot.
- Running an import from the API: the copy changes only through `core import`.
- Any text written freely in a record (reasons, questions, problem messages): not served.

## Stories
- S-1 — Declare every route and answer all of them with one input check, error format, header set, rate limit and log
- S-2 — Serve read routes for the copy's state, projects, requests, stories, runs, gates and cost, scoped by project
- S-3 — Write events with epoch ids in the same transaction as the imported change
- S-4 — Serve the event stream with bounded replay, explicit reset, heartbeat, idle timeout and stream cap
- S-5 — Serve the API on a Unix socket with a command that stops cleanly and refuses a second start

## Notes
**Design step skipped**: this request changes no screen.

**Stories in mind** (the planner writes the list; five at most): (1) route table, error format, headers, input checks, rate limit and operational log; (2) the read routes; (3) the events table and the event stream, which may be split in two (written, then served); (4) the socket and the serve command. All criteria are proved in process, except story 4: it holds every host test of the lot (socket creation, modes, a real client that reconnects).

**Probe** (2026-12-23, macOS 27.2.1, Node 26.14.0, throwaway files):
- A handler `(Request) => Response` with a streamed body and an abort runs in the kernel's command sandbox with no socket. In the same sandbox, listening on a Unix socket or on `127.0.0.1` and connecting to a socket give `EPERM`; `node:sqlite` works.
- A socket path of 104 bytes is accepted, 105 is `EINVAL`.
- The socket file takes its mode from the umask. A socket with mode `000` refuses a connection of its owner (`EACCES`).
- **`listen` on a dangling symbolic link succeeds and creates the socket at the link's target.**
- After `SIGKILL`, and after `SIGTERM` with no handler, the socket file stays: `listen` gives `EADDRINUSE`, a connection `ECONNREFUSED`. A connected client sees `ECONNRESET`.
- An exclusive SQLite transaction held by a process refuses a second one, and is free as soon as the process is killed.

**Decisions**:
- D1, no dependency. `node:http`, and the `Request`, `Response` and `ReadableStream` built into Node: the handler takes a `Request` and returns a `Response`, and one small file translates for the socket. Inputs are checked by hand-written pure functions that refuse unknown keys, as the kernel and REQ-059 do. No schema or web library.
- D2, what the copy can say. The copy holds only the state records. A request or a story is what a record names as its target (`REQ-<n>` or `REQ-<n>/S-<n>`, no other shape in the records today). Costs and story progress are computed with the kernel's own functions (`buildReport`, `liveSteps`), never a second rule. Each route has a closed list of fields: no free text of a record, no `raw_ref`, no path.
- D3, who asks. Before the login there is one caller, the local owner, with the Maintainer role ([ADR-0025](../../../docs/decisions/ADR-0025-roles-per-project.md)) on every project. One function gives the caller; W4 replaces it. Authorization goes through one function, used by the routes, the replay and the live events.
- D4, fresh or stale. Every read response carries the copy's state (`current`, `stale` or `failed`), its epoch, the time of the last import and `checked_at`, the time of the check. The state comes from the function of `core status`, which reads and scans every source and starts git, so a response does not pay for it each time: one check runs at a time, the requests that wait for it share its result, and a result may be reused for at most 5 s. A new `imports` row cancels the reuse. A check that fails, or has not ended after 30 s, is reported as `failed`, never replaced by the previous result. Tests inject the clock. The rows of a response are never read from an older view than the state sent with them. With no fetch, `current` can be behind GitHub.
- D5, events. An event is `{ id, kind, project, subject: { record, request, story }, at }`; `kind` is a record kind or `copy`, a closed list; `request` and `story` are null when the target has another shape. An import that adds records makes one event per added record. For each project where an import changes a main commit, or the `onMain` mark or the sightings of a record held before it, it writes one event of kind `copy`, with all subject ids null, whether or not it adds records there. An import that changes nothing writes none. An import that sets a new epoch empties the table in the same transaction. Such an import, and the first successful import of a copy (which keeps the epoch, as REQ-059 says), write no event for their records: a client gets `reset` and lists again; an open stream gets it on the same connection. Any other import follows the rule above, even when it adds more records than the replay limit.
- D6, ids. The id is `<epoch>:<n>`. `n` comes from a counter on the company's `copy` row, raised in the same transaction: it increases and is never reused. The primary key is company, project, `n`, so that row-level security (UN-34) finds `company_id` and `project_id` in every unique key from the first migration of the table.
- D7, replay. The table keeps the newest 10,000 events. A connection replays at most 1,000. An unknown epoch, an `n` that is not yet given or no longer held, or a longer backlog gives a `reset` event that carries the current id, in a `200` stream: a client of the standard does not reconnect after an error status. An open stream gets the same `reset`, on the same connection, when the epoch changes under it. A connection with no `Last-Event-ID` first gets the current id. A value of another form is `400`.
- D8, limits. Only `GET`; no request body. At most 5 streams; 600 requests a minute, then `429` with `Retry-After` (one limit for all: the socket gives no client identity); heartbeat every 15 s; a stream that asks for no block for 60 s is closed, which a client that reads nothing causes once the system's buffer is full; the database is polled every second; headers must arrive within 10 s; 64 connections at most.
- D9, errors and log. `application/problem+json` with a stable code and a random error id, and nothing from a library, a query or a path. The log is one JSON line per request with named fields only (time, route name, method, status, duration, error id): no header, no query, no body.
- D10, the socket. `<data folder>/api.sock`, in the `0700` data folder that REQ-059 already judges (inside home, outside git, no link). Order: data path check, lock, then the entry at the socket path: a link or anything that is not a socket is refused and left; a socket is stale, since the lock is held, and is removed. Listen, set `0600`. A path over 103 bytes is refused before anything. `SIGINT` and `SIGTERM` close the connections and remove the socket. The lock is an exclusive SQLite transaction on its own file, taken through the data-access module.

**Security items.** SEC-055: the route table, deny by default, `404` for another project; roles read from the database wait for W4. SEC-056: the API limit of D8; sign-in limits, IPv6 `/64` and proxy headers wait for W4. SEC-060: the socket; TCP and TLS wait for W4 and W5. SEC-061: D1, D8, and `Last-Event-ID`. SEC-062: no response carries an `Access-Control-` header; the `Origin` check has no meaning on a socket that no browser opens, W4. SEC-063: the headers of ADR-0068 section 4 on every response, errors and stream included, and `Cache-Control: no-store` on all; HSTS needs HTTPS, W4; static files and the mockup route come with the UI. SEC-067: D9. SEC-068: the core makes no outgoing request, and lint refuses an HTTP client in its source. SEC-075: D5, D7, D8 and the authorization of D3 on each event; the session wiring and `Origin` wait for W4. SEC-130: D9. SEC-023 and SEC-024: every SQL text stays in the data-access module, and the new table is a numbered, forward-only migration.

Items this request cites: SEC-023, SEC-024, SEC-055, SEC-056, SEC-060, SEC-061, SEC-062, SEC-063, SEC-067, SEC-068, SEC-075, SEC-130

**Prior art** (read on 2026-12-23):
- [unix(7)](https://man7.org/linux/man-pages/man7/unix.7.html): permissions of the socket file are not portable protection; protect the folder.
- [ssh-agent(1)](https://man.openbsd.org/ssh-agent.1): a socket for the current user only; root or another process of the same user can still use it.
- [Node, IPC paths](https://nodejs.org/api/net.html#identifying-paths-for-ipc-connections): typical path limits of 103 bytes on macOS and 107 on Linux; a socket file stays after a crash.
- [Server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html): a reconnection sends `Last-Event-ID`; a non-200 answer ends the reconnections.
- [Kubernetes watch](https://kubernetes.io/docs/reference/using-api/api-concepts/): a version too old answers `410 Gone`, and the client lists again. Our `reset`.
- [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html): write the change and its message in one transaction; the reader may see a message twice.
- [OWASP API1:2023](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization): check authorization wherever an id from the client reaches a record, and test it.
- [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457): the problem format; no implementation detail in it.

**Threat model.** Protected: the records in the copy, their separation by project, and the truth of what the API says about them.

| Threat | Guard | Not guarded here, and who covers it |
|---|---|---|
| Another user of the machine | the `0700` data folder | root: full-disk encryption covers only a stopped machine (SEC-022) |
| Another process of the same user | nothing | it reads the database and the state files directly; the API adds no right, it changes nothing |
| An agent or a proof command in a sandbox | the sandboxes allow no Unix socket (probe: `EPERM`; a host test keeps it on macOS) | Linux: the home folder is hidden from the box, to check at build |
| A web page (CSRF, DNS rebinding) | no TCP port | from W4: `Host` allowlist and login |
| A replaced or linked socket folder or socket path | REQ-059's data path check, then the check of the socket entry (D10) | a process of the same user that swaps the entry between the check and `listen` |
| A second start, a stale socket file | the lock, then removal of a stale socket only | — |
| An error that shows a query, a path or a secret | one error builder; a test forces an internal error | — |
| A free text or a secret of a record served | closed field lists (D2) | the import scan of lot 3.0 is the second layer |
| A slow or idle reader | bounded replay, data produced only as it is read, idle timeout, stream and connection caps | a process of the same user that holds the 5 streams |
| Replay used to read another project | one authorization function on replay and live events | from W4: the gaps in `n` show that something happened elsewhere, and `status` lists the reason codes of every source, hidden projects included |
| A stale copy shown as fresh | D4: the response says when it was checked | a source that moved in the last 5 s; commits never fetched; a database file put back from a backup keeps its epoch, so a client behind it may miss events until it lists again |

**Limits of the stream.** A source that moves between two imports makes the copy stale and writes no event, and a failed import writes none either: clients read the state.

**Interfaces of REQ-059 this request relies on.** They are specified ([architecture](../REQ-059/architecture.md)), not built: the build compares this list with the code first. `openCopy`; `CoreDatabase` and its operations (`copyState`, `lastDone`, `replaceCopy` and its single write transaction); `copyChange` (`newEpoch`), `onMain` and the sightings; `MIGRATIONS`, `migrationProblems`, `schemaProblems`, `core migrate`; `copyStatus`, `readSources`, `parseStateFile`, `scanProblems`; `parseCommandLine` and the `core command` rules (exit codes, umask `077`, default data folder); `readDataPath`, `dataPathProblems`, `createPrivate`; the tables `copy` (`epoch`, `company_id`), `projects` (`key`), `records` (`id`, `kind`, `at`, `target`, `text`); the lint blocks of `packages/core/lint.config.js`. REQ-059 names no function that runs a whole status (`src/import/status.ts`): this lot needs one it can call.

**For the build.** Host tests live in `packages/core/test/integration/host/`. The macOS job runs only the kernel's host folder: one line of `vitest.integration.macos.config.ts`, outside the component, is added by hand in the build's pull request. No file of `packages/kernel` changes.

**Definition of done:** `core serve` answers each read route on the socket from a copy of two projects, a resource of the other project is not found, a client that reconnects gets the events it missed or a `reset`, and no route changes anything.
