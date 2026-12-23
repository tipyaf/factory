---
format: 1
request: REQ-060
---
## Modules
`packages/core` gains a read-only HTTP API over the copy of REQ-059, an events table that the import fills, and one command, `core serve`. Pure functions decide; a handler `(Request) => Promise<Response>` runs in process with no socket; one file translates between `node:http` and that handler.

- **Decisions** (`src/rules/**`, pure, mutated).
  - `routes.ts`: the route table, its check, the path match, the caller and the authorization.
  - `inputs.ts`: the check of path, query and header inputs.
  - `responses.ts`: the error table, the error body, the security headers and the log line.
  - `limits.ts`: the limits of a request and the rate limit.
  - `answers.ts`: the closed field list of each read route, and whether a check of the copy may be used again.
  - `boundary.ts` (REQ-059, the only file that may call `JSON.parse`): also reads the served fields of a run, a gate and a step.
  - `events.ts`: which events an import makes, and their numbers.
  - `stream.ts`: what a stream sends next, and the text of a block.
  - `socket.ts`: the judgement of the socket path, of the entry found there and of the lock file.
- **Database** (`src/db/**`, io): new named operations in `database.ts`, the only file with SQL; migration 3 in `migrations.ts`; the facts of one entry in `data-folder.ts`.
- **API** (`src/api/**`, io, new folder).
  - `api.ts`: the one path every request takes.
  - `copy-check.ts`: one check of the copy at a time.
  - `reads.ts`: the handlers of the read routes.
  - `events.ts`: the handler of the stream.
  - `server.ts`: `node:http` to `Request`, and `Response` to `node:http`.
  - `serve.ts`: lock, socket entry, listen, stop.
- **Import** (`src/import/status.ts`): `statusReport`, the status of an open copy, called by the API and by REQ-059's `runStatus`, which keeps its name and signature.
- **Commands** (`src/cli/main.ts`): `core serve` and its signals.

Path of a request, in this order: rate limit, method, route, body refused, inputs, authorization, handler, headers, log line. A handler never builds a `Response`: it returns an `Answer`, so it cannot leave out a header or add one.

Path of a read: get a check of the copy, then read the rows with the last `imports` id seen in the same read transaction. If an import landed since the check began, the check is made again.

From the kernel, by file path: `buildReport` and `isIsoDate` (`src/measure/report.ts`), `liveSteps` and `hasStep` (`src/story/steps.ts`), `targetKind` (`src/gate/required-items.ts`). No kernel file changes.

**By hand, in the build's pull request, before S-1**
- `.factory/project.yaml`: add `"src/api/**"` to the `io` list of the component `core`. Without it, the build refuses each file of the new folder with `FILE_UNCLASSIFIED`.

**By hand, in the build's pull request**
- The host tests of S-5, under `packages/core/test/integration/host/`: a person writes that folder and the loop never runs it.
- The line of `vitest.integration.macos.config.ts` that runs them in the macOS job.
- The documentation of the routes, the stream and `core serve`.

## Interfaces
- `Role` — `"user" | "maintainer"`, in this order; a maintainer may do what a user may (ADR-0025).
- `Route` — `{ name: string; path: string; inputs: readonly { name: string; in: "path" | "query" | "header"; kind: InputKind; required: boolean }[]; role: Role; scope: "project" | "each" }`, in `src/rules/routes.ts`. `project`: the path holds `:project`, and the role on it is checked before the handler runs. `each`: the route has no project in its path, and its handler leaves out every item of a project the caller has no role on.
- `ROUTES` — the table, method `GET` only, minimum role `user` for all. `status` `/api/status`; `projects` `/api/projects`; `requests` `/api/projects/:project/requests` (`limit`, `before` of kind `request`); `request` `…/requests/:request`; `stories` `…/requests/:request/stories`; `story` `…/requests/:request/stories/:story`; `runs` `/api/projects/:project/runs` and `gates` `/api/projects/:project/gates` (`target`, `limit`, `before` of kind `cursor`); `run` `…/runs/:record`; `gate` `…/gates/:record`; `cost` `/api/projects/:project/cost` (`by`, `target`, `agent`, `since`); `events` `/api/events` (header `Last-Event-ID`). Every query and header input is optional. `status`, `projects` and `events` have scope `each`, the others `project`.
- `routeProblems` — `(routes: readonly Partial<Route>[], registered: readonly string[]) => Problem[]`, pure. `ROUTE_UNDECLARED`: a registered name that no route has. `ROUTE_INCOMPLETE`: a route without a name, path, inputs, role or scope, a path part `:x` with no input `x`, or scope `project` without `:project`. `ROUTE_DUPLICATE`: a name or a path twice.
- `matchRoute` — `(routes: readonly Route[], pathname: string) => { route: Route; params: Readonly<Record<string, string>> } | null`, pure. Exact match, part by part, on the path of the parsed URL: a `%`, an empty part or a final `/` matches nothing.
- `Caller` — `{ everywhere: Role | null; roles: Readonly<Record<string, Role>> }`: a role on every project, or roles by project key.
- `localOwner` — `() => Caller`, `{ everywhere: "maintainer", roles: {} }`: the only caller before the login, and the one function W4 replaces.
- `authorize` — `(caller: Caller, project: string, minimum: Role) => boolean`, pure: the only place that decides who may see a project. The read routes, the replay and the live events call it. A project with no role gives false; only an own key of `roles` counts.
- `InputKind` — `project` (`^[a-z0-9][a-z0-9-]{0,63}$`), `request` and `target` (the shapes the kernel's `targetKind` accepts), `story` (`^S-[1-9]\d*$`), `record` (a whole number from 1 to `Number.MAX_SAFE_INTEGER`), `limit` (1 to 200, 50 when absent), `cursor` (`<at>~<record>`, `at` as `toISOString()` writes it), `group` (`request`, `target`, `agent`, `step` or `effort`; `request` when absent), `agent` (`^[a-z][a-z0-9-]{0,39}$`), `since` (the kernel's `isIsoDate`), `event-id` (`^[0-9a-f]{32}:(0|[1-9]\d{0,14})$`).
- `parseInputs` — `(route: Route, params: Readonly<Record<string, string>>, query: URLSearchParams, headers: Headers) => { ok: true; values: InputValues } | { ok: false; input: string | null }`, pure, in `src/rules/inputs.ts`. Refused: an unknown query name, a name twice, a value of another form. `input` is the declared name, or null for an unknown one: nothing the client sent is repeated. A header no route declares is not read. `InputValues` holds one typed value per declared name.
- `API_ERRORS` — closed table, in `src/rules/responses.ts`, code to status: `INPUT_INVALID` 400, `BODY_REFUSED` 400, `NOT_FOUND` 404, `METHOD_NOT_ALLOWED` 405 (`Allow: GET`), `RATE_LIMITED` 429, `STREAM_LIMIT` 429 (`Retry-After: 60`), `COPY_BUSY` 503 (`Retry-After: 1`), `INTERNAL` 500.
- `errorBody` — `(code: ApiErrorCode, errorId: string, input?: string | null) => { type: "about:blank"; title: string; status: number; code: ApiErrorCode; error_id: string; input?: string | null }`, pure, the only builder of an error. `title` is the standard phrase of the status. `input` is present for `INPUT_INVALID` only. `error_id` is 32 random hex digits, new for each error. The content type is `application/problem+json`.
- `SECURITY_HEADERS` — constant: the `Content-Security-Policy` of ADR-0068 section 4, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, a `Permissions-Policy` that denies camera, microphone, geolocation, payment, USB and the other listed features, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Cache-Control: no-store`. On every response, errors and stream included. No `Access-Control-` header and no `Strict-Transport-Security`.
- `logLine` — `(entry: { time: string; route: string | null; method: string; status: number; duration_ms: number; error_id: string | null }) => string`, pure: one JSON line with these six fields and nothing else. `method` is a standard method name, else `OTHER`. A stream has one line, written when its response starts.
- `REQUEST_LIMITS` — `{ perMinute: 600, urlLength: 2048 }`, in `src/rules/limits.ts`. A longer URL is `INPUT_INVALID` with `input` null.
- `takeRequest` — `(times: readonly number[], now: number) => { ok: true; times: readonly number[] } | { ok: false; times: readonly number[]; retryAfter: number }`, pure: at most 600 accepted requests in any 60 seconds. `retryAfter` is the whole number of seconds, at least 1, until the oldest one leaves. A refused request is not counted.
- `Clock` — `{ now: () => Date; steady: () => number; after: (ms: number, run: () => void) => () => void }`: the time of day, a time in milliseconds that never goes back, and a timer that returns its own cancel. Tests inject it.
- `Answer` — `{ kind: "json"; body: unknown } | { kind: "stream"; body: ReadableStream<Uint8Array> } | { kind: "error"; code: ApiErrorCode }`.
- `Handler` — `(input: { values: InputValues; caller: Caller }) => Promise<Answer>`.
- `createApi` — `(input: { routes: readonly Route[]; handlers: ReadonlyMap<string, Handler>; caller: () => Caller; clock: Clock; errorId: () => string; log: (line: string) => void }) => { ok: true; handle: (request: Request) => Promise<Response>; refuse: (code: ApiErrorCode, method: string) => Response } | { ok: false; problems: Problem[] }`, in `src/api/api.ts`. `problems` are those of `routeProblems`. A method other than `GET` is 405 on any path. A path that matches nothing, a route with no handler and a project the caller has no role on give the same 404. A `Content-Length` other than 0 or any `Transfer-Encoding` is `BODY_REFUSED`. A handler that throws is `INTERNAL`, and nothing of the error is in the response or the log. `refuse` gives the same response, headers and log line for a request that could not become a `Request`.
- `lint: outgoing requests` — in `packages/core/src/**`, an error for the globals `fetch`, `WebSocket` and `EventSource`, also through `globalThis`, and for a static or dynamic import of `https`, `http2`, `net`, `tls`, `dgram` (with or without `node:`) or `undici`. `node:http` is refused too, except the import of `createServer` and of types in `src/api/server.ts`.
- `StatusReport` — `{ state: "current" | "stale" | "failed"; epoch: string | null; lastImport: CopyState["lastImport"]; checkouts: readonly { path: string; project: string | null; importedCommit: string | null; currentCommit: string | null }[]; problems: Problem[] }`: the JSON of `core status`.
- `statusReport` — `(input: { database: CoreDatabase; folder: string }) => StatusReport`, io, synchronous, in `src/import/status.ts`: `copyState`, then `readSources`, `reportedCheckouts` and `copyStatus` of REQ-059. REQ-059's `runStatus({ folder, home })` opens the copy, calls it and closes; the output of `core status` does not change.
- `CopyView` — `{ importId: number | null; importAt: string | null; epoch: string }`: the last `imports` row, whatever its result, and the epoch. Each read operation below returns it, read in the same transaction as its rows.
- `copyView` — `() => CopyView | { problems: Problem[] }`, operation of `CoreDatabase`.
- `projectRows` — `() => { view: CopyView; projects: readonly { key: string; records: number; lastAt: string | null }[] } | { problems: Problem[] }`, operation of `CoreDatabase`, ordered by key. In every operation, a project of the copy is one that a `checkouts` row refers to: REQ-059 never deletes a row of `projects`, so one with no checkout left is absent.
- `targetRows` — `(input: { project: string }) => { view: CopyView; targets: readonly { target: string; records: number; firstAt: string; lastAt: string }[] | null } | { problems: Problem[] }`, operation of `CoreDatabase`; `targets` is null when the copy has no such project.
- `RecordRow` — `{ id: number; at: string; target: string | null; text: string; onMain: boolean }`; `text` is the column `records.line`; `onMain` is true when a sighting has a source of origin `main`.
- `recordRows` — `(input: { project: string; kind: RecordKind; target: string | null; before: { at: string; id: number } | null; limit: number | null }) => { view: CopyView; records: readonly RecordRow[] | null } | { problems: Problem[] }`, operation of `CoreDatabase`, newest first by `at` then id. The target `REQ-n` also gives its stories. `records` is null when the copy has no such project. Only the cost, the stories and the story give a null `limit`.
- `recordRow` — `(input: { project: string; kind: RecordKind; id: number }) => { view: CopyView; record: RecordRow | null } | { problems: Problem[] }`, operation of `CoreDatabase`: null when the id is absent, of another project or of another kind.
- `parseRun` — `(row: RecordRow) => RunRecord | null`, pure, in `src/rules/boundary.ts`: the fields of the kernel's `RunRecord` that `buildReport` and `RunView` read, with `raw_ref` always the empty text. Null when `run_id`, `step`, `agent`, `attempt`, `tokens`, `status`, a cost or the duration is missing or has another form. `parseGate` and `parseStep` do the same for `GateView` and `StepView`. A word must match `^[a-z][a-z0-9_-]{0,63}$` and a code `^[A-Z][A-Z0-9_]{0,63}$`; an optional field of another form is null.
- `RunView` — `{ record, request, story, at, on_main, detail: { run_id, step, agent, attempt, engine_version, requested_model, effort, tokens, duration_ms, turns, cost_computed, cost_reported, status, reason_code } | null }`. `detail` is null when `parseRun` is. In every view, `request` (`REQ-n`) and `story` (`S-n`) are null when the target has another shape.
- `GateView` — `{ record, request, story, at, on_main, detail: { stage, result, overridden, problem_codes, verifier: readonly { id, verdict }[] | null } | null }`.
- `StepView` — `{ record, at, on_main, step, kind, stage, result, verdict, n, attempt, run_id }`, null for a field the step does not have.
- `StoryView` — `{ request, story, first_at, last_at, records, landed_at, last_step: { step, at } | null, left_out }`; the route `story` adds `steps: readonly StepView[]` and `cost: ReportGroup | null`. `steps` are the kernel's `liveSteps` of its step records ordered by `at` then record id; `landed_at` and `last_step` come from them. `left_out` is the number of step and run records that could not be read.
- `RequestView` — `{ request, first_at, last_at, records, stories }`, `stories` a number; the route `request` adds `cost: { build: ReportGroup | null, gates: ReportGroup | null, left_out }`, the two groups that `buildReport` by `request` gives. The list is ordered by request number, highest first.
- `CostView` — `{ by, target, groups: readonly ReportGroup[], left_out }`: the result of `buildReport` on the runs whose target is a request or a story. `left_out` counts the other runs and those that `parseRun` refuses.
- `ReadBody` — `{ copy: { state, reasons, epoch, last_import_at, checked_at }, data, next? }`, the body of every read route. `reasons` are the distinct problem codes, sorted, with no message and no path. `next` is only on the lists with `before`: the value to send for the next page, null at the end. `data` of `status` is `{ last_import: { at, result, code } | null, checkouts: readonly { project, imported_commit, current_commit }[] }`, without a checkout whose project is not known; `data` of `projects` is a list of `{ project, records, last_at }`.
- `checkUsable` — `(check: { startedAt: number; importId: number | null }, now: number, importId: number | null) => boolean`, pure, in `src/rules/answers.ts`: at most 5,000 ms since the check started, and the same last `imports` id.
- `readGit` — `(checkout: string, args: GitArguments, timeoutMs = GIT_TIMEOUT_MS) => GitRun`, io, in `src/import/git.ts` (REQ-059), with the new constant `GIT_TIMEOUT_MS`, 30000. A git that has not ended by then is killed with `SIGKILL` and gives `status` null, already reported as `SOURCE_UNREADABLE`.
- `createCopyCheck` — `(input: { status: () => Promise<StatusReport>; lastImport: () => number | null; clock: Clock }) => { get: (importId?: number | null) => Promise<CopyCheck> }`, io, in `src/api/copy-check.ts`. `CopyCheck` is `{ startedAt: number; checkedAt: string; importId: number | null; report: StatusReport | null }`. One check at a time; the requests that wait share it. `importId` is read before the status, and `checkedAt` is the start of the check. A `status` that throws, or has not ended after 30 seconds (its late result is ignored), gives `report` null, shown as `failed` with the reason `CHECK_FAILED`; it is never replaced by an earlier result.
- `readHandlers` — `(input: { database: CoreDatabase; check: ReturnType<typeof createCopyCheck> }) => ReadonlyMap<string, Handler>`, io, in `src/api/reads.ts`: one handler for each route but `events`. If the view of the rows has another `importId` than the check, the check is made again and the rows are read again, three times at most, then `COPY_BUSY`. With a null report, `data` of `status` is null. `DATABASE_BUSY` is `COPY_BUSY`; another database problem is `INTERNAL`. A project, request, story or record that is not there is `NOT_FOUND`; an empty list of a project that exists is an empty list.
- `CopyEvent` — `{ project: string; kind: RecordKind | "copy"; record: number | null; request: string | null; story: string | null; at: string }`, in `src/rules/events.ts`; `at` is the time of the import.
- `projectMarks` — `(input: { checkouts: readonly { project: string; path: string; mainCommit: string }[]; sightings: readonly { project: string; kind: RecordKind; sha256: string; checkout: string; origin: "checkout" | "main"; line: number }[] }) => ReadonlyMap<string, string>`, pure: one fingerprint per project of its main commits and of the given sightings, whatever the order of the input. The import gives it the sightings of the records held before it, before and after.
- `importEvents` — `(input: { first: boolean; newEpoch: boolean; at: string; added: readonly { project: string; kind: RecordKind; record: number; target: string | null }[]; before: ReadonlyMap<string, string>; after: ReadonlyMap<string, string> }) => { reset: boolean; events: readonly CopyEvent[] }`, pure. `reset`, with no event, for the first successful import or a new epoch. Else one event per added record, in the order of the record ids, then one `copy` event for each project whose mark changed, whether or not it has added records.
- `numberEvents` — `(last: number, change: { reset: boolean; events: readonly CopyEvent[] }) => { last: number; dropThrough: number; rows: readonly (CopyEvent & { n: number })[] }`, pure. The numbers follow `last` without a gap. A reset raises `last` by one, with no row, and drops every row held. Otherwise `dropThrough` leaves the newest 10,000, and `rows` holds no row that would be dropped at once.
- `events migration` — migration 3 of `MIGRATIONS` (number 2 is the table `live_runs` of REQ-061): the table `events` and the column `copy.last_event`, as `Data changes` describes them.
- `replaceCopy events` — `replaceCopy` of REQ-059, same signature: in its one transaction it also writes the rows of `numberEvents`, deletes the dropped ones and stores `last_event`. A superseded, refused or failed import writes no event and leaves the counter.
- `StreamState` — `{ epoch: string; last: number; floor: number }`; `floor` is the number before the oldest event held, or `last` when none is held.
- `eventsAfter` — `(input: { after: number; limit: number }) => StreamState & { events: readonly (CopyEvent & { n: number })[] } | { problems: Problem[] }`, operation of `CoreDatabase`, one read transaction, ordered by `n`.
- `streamStep` — `(position: { epoch: string; n: number } | null, state: StreamState) => "ready" | "reset" | "events" | "wait"`, pure, in `src/rules/stream.ts`. `ready`: no position. `reset`: another epoch, `n` above `last` or below `floor`, or more than 1,000 behind `last`. `wait`: `n` equals `last`. The same rule serves the connection and each later poll.
- `STREAM_LIMITS` — `{ streams: 5, replay: 1000, page: 100, pollMs: 1000, heartbeatMs: 15000, idleMs: 60000 }`.
- `stream format` — `text/event-stream; charset=utf-8`, blocks ended by an empty line. `ready` and `reset`: `id: <epoch>:<last>`, `event: ready` or `event: reset`, `data: {"id":"<epoch>:<last>"}`. An event: `id: <epoch>:<n>`, `event: change`, `data:` the JSON of `{ id, kind, project, subject: { record, request, story }, at }`. When the last events read belong to projects the caller has no role on: a block with an `id:` line only, which moves the client's position and sends no message. Heartbeat: the comment `: heartbeat`.
- `createEventStream` — `(input: { database: CoreDatabase; clock: Clock }) => { handler: Handler; close: () => void }`, io, in `src/api/events.ts`. Nothing is read from the database before the reader asks for the next block. A sixth stream is `STREAM_LIMIT`. Each event passes `authorize`. A stream ends, and frees its place once, when the client leaves, when no block is asked for during 60 seconds, when a database read fails, or on `close`. After `close`, a stream asked is done at once.
- `socketPathProblems` — `(path: string) => Problem[]`, pure, in `src/rules/socket.ts`: `SOCKET_PATH_LONG` over 103 bytes (bytes, not characters).
- `EntryFacts` — `{ path: string; kind: "socket" | "file" | "link" | "other"; mode: number; links: number }`, read by `readEntry`, `(path: string) => EntryFacts | null`, io, in `src/db/data-folder.ts`, with `lstat` only.
- `socketEntryProblems` — `(entry: EntryFacts | null) => Problem[]`, pure: none for no entry or a socket, `SOCKET_PATH_OCCUPIED` for a link or anything else.
- `lockProblems` — `(entry: EntryFacts | null) => Problem[]`, pure: none for no entry or a regular file with one name and no group or other permission; else `LOCK_UNSAFE`, naming the path.
- `takeLock` — `(folder: string) => { ok: true; release: () => void } | { ok: false; problems: Problem[] }`, in `src/db/database.ts`: an exclusive transaction, with no wait, on `<folder>/serve.lock`, a separate SQLite file made with the `wx` flag and mode `0600`, never in WAL mode. `lockProblems` comes before the open. An entry made meanwhile by another start is judged by `lockProblems` and used. `SERVER_RUNNING` when another process holds it. The system frees it when the process dies.
- `apiServer` — `(api: { handle, refuse }) => Server`, io, in `src/api/server.ts`. Headers and request within 10 seconds, checked every second; 64 connections at most. A connection on which no byte of a waiting answer has moved for 60 seconds is destroyed, whatever the answer: this is Node's own inactivity limit (`server.timeout`), which counts progress and not the total time, so a slow reader that still reads is kept; Node may need up to twice the limit to see it. A URL that does not start with `/` is refused with `INPUT_INVALID`; a method `Request` refuses (`TRACE`) with `METHOD_NOT_ALLOWED`; any other failure to build the `Request` with `INPUT_INVALID`. A block is read from the body only when the one before has been handed to the system. When the client leaves, the body is cancelled; for a `text/event-stream` response, when the body ends while a write waits (seen without reading from it), the connection is destroyed; any other body that ends lets its last write finish, then ends the response. Node writes no answer of its own: a missing `Host` is allowed, an `Expect` header goes to the handler, and a request Node cannot parse closes the connection with no answer.
- `serve` — `(input: { folder: string; home: string; clock: Clock; log: (line: string) => void }) => Promise<{ ok: true; socket: string; stop: () => Promise<void> } | { ok: false; problems: Problem[] }>`, io, in `src/api/serve.ts`. Order: `socketPathProblems`, `openCopy` (the data path check), `takeLock`, `readEntry` and `socketEntryProblems`, removal of a stale socket, listen, mode `0600`. A failure frees what was taken. `stop`: `close()` of the event stream, then no new connection, all connections closed, socket removed (absent is no error), database closed, lock freed last; a second call returns the same promise. A signal received during the start runs `stop` as soon as the start has ended. A `listen` that fails is `SOCKET_LISTEN_FAILED` with the system's error code.
- `core serve` — `core serve [--data <folder>] [--json]`, socket `<data folder>/api.sock`. Once it listens, it prints the socket's path on stdout, or with `--json` the one document `{ socket, problems }`; log lines go to stderr. `SIGINT` or `SIGTERM`: `stop`, exit 0. It refuses to start with exit 1 and its problems, `socket` being null. It never migrates or imports.

## Data changes
Migration 3, forward only, with no `DROP`. After this version is installed, every core command answers `SCHEMA_OUTDATED` until `core migrate` runs. No record, sighting or epoch changes.

- `copy` gains `last_event INTEGER NOT NULL DEFAULT 0`: the counter behind `n`.
- `events`, `STRICT`, `WITHOUT ROWID`:

| Column | Content |
|---|---|
| `company_id` | required reference to `companies` |
| `project_id` | required reference to `projects` |
| `n` | the event's number |
| `kind` | a record kind or `copy` |
| `record_id` | reference to `records`; null exactly when `kind` is `copy` (a `CHECK`) |
| `request`, `story` | `REQ-n` and `S-n`, nullable |
| `at` | the time of the import |

The primary key is `company_id`, `project_id`, `n`. A second index on `company_id`, `n`, which is not unique, gives the order of the stream. An import that sets a new epoch deletes the events before the records they refer to.

Three entries appear in the data folder: `api.sock` (`0600`, only while the server runs), `serve.lock` (`0600`, empty, stays) and SQLite's `serve.lock-journal`, which may stay after a kill and is removed by the next holder. No state file and no kernel format changes.

Measured on 2026-12-23 on a Mac with the 7,224 records of this repository: a page of 50 runs 1.3 ms, the targets of a project 9 ms, the cost of all 2,553 runs 9 ms, 28,896 sightings read in 16 ms, 10,000 events inserted in 9 ms. Reading, hashing, parsing and scanning one set of state files takes about 0.3 s: this is the part of a check that blocks.

## Stories
### S-1 — Declare every route and answer all of them with one input check, error format, header set, rate limit and log
Component: core
Depends on: none
Interfaces: Role, Route, ROUTES, routeProblems, matchRoute, Caller, localOwner, authorize, InputKind, parseInputs, API_ERRORS, errorBody, SECURITY_HEADERS, logLine, REQUEST_LIMITS, takeRequest, Clock, Answer, Handler, createApi, lint: outgoing requests
Predicted files:
- packages/core/lint.config.js
- packages/core/src/rules/routes.ts
- packages/core/src/rules/inputs.ts
- packages/core/src/rules/responses.ts
- packages/core/src/rules/limits.ts
- packages/core/src/api/api.ts

### S-2 — Serve read routes for the copy's state, projects, requests, stories, runs, gates and cost, scoped by project
Component: core
Depends on: S-1
Interfaces: ROUTES, authorize, Clock, Answer, Handler, createApi, StatusReport, statusReport, CopyView, copyView, projectRows, targetRows, RecordRow, recordRows, recordRow, parseRun, RunView, GateView, StepView, StoryView, RequestView, CostView, ReadBody, checkUsable, readGit, createCopyCheck, readHandlers
Predicted files:
- packages/core/src/rules/boundary.ts
- packages/core/src/rules/answers.ts
- packages/core/src/import/status.ts
- packages/core/src/api/copy-check.ts
- packages/core/src/api/reads.ts
- packages/core/src/db/database.ts
- packages/core/src/cli/main.ts

### S-3 — Write events with epoch ids in the same transaction as the imported change
Component: core
Depends on: none
Interfaces: CopyEvent, projectMarks, importEvents, numberEvents, events migration, replaceCopy events
Predicted files:
- packages/core/src/rules/events.ts
- packages/core/src/db/migrations.ts
- packages/core/src/db/database.ts

### S-4 — Serve the event stream with bounded replay, explicit reset, heartbeat, idle timeout and stream cap
Component: core
Depends on: S-1, S-3
Interfaces: authorize, API_ERRORS, Clock, Answer, Handler, createApi, CopyEvent, StreamState, eventsAfter, streamStep, STREAM_LIMITS, stream format, createEventStream
Predicted files:
- packages/core/src/rules/stream.ts
- packages/core/src/api/events.ts
- packages/core/src/db/database.ts

### S-5 — Serve the API on a Unix socket with a command that stops cleanly and refuses a second start
Component: core
Depends on: S-2, S-4
Interfaces: ROUTES, localOwner, Clock, createApi, createCopyCheck, readHandlers, createEventStream, socketPathProblems, EntryFacts, socketEntryProblems, lockProblems, takeLock, apiServer, serve, core serve
Predicted files:
- packages/core/src/rules/socket.ts
- packages/core/src/db/data-folder.ts
- packages/core/src/db/database.ts
- packages/core/src/api/server.ts
- packages/core/src/api/serve.ts
- packages/core/src/cli/main.ts

## Decisions
- D-1 — `node:http` and Node's own `Request`, `Response` and `ReadableStream`, with no web or schema library: every criterion but the socket's is proved in process (cites: P-1, ADR-0038)
- D-2 — A handler returns an `Answer`, never a `Response`: headers, error format and log have one author, so no route can forget them (cites: ADR-0068, CODE-004)
- D-3 — The route table is data, checked by a pure function when the API is built: a registered route with no declaration stops the start and fails the test (cites: ADR-0068, CODE-002)
- D-4 — S-1 declares all twelve routes; one with no handler yet answers 404 as an unknown path, so the table is complete before S-2 and S-4 land (cites: ADR-0068)
- D-5 — The minimum role of every read is `user`, the lowest role of the MVP; the local owner is a maintainer everywhere (cites: ADR-0025)
- D-6 — A path with a `%` matches nothing, since no valid id needs an escape; the URL parser still folds dot parts, and authorization runs on the folded path (cites: ADR-0068)
- D-7 — The rate limit counts the requests of the last 60 seconds, not of a clock minute, which would let twice the limit through around its edge (cites: ADR-0068)
- D-8 — Runs and gates are also served one by one, by record id: an event holds ids only, and its client needs a way to fetch what changed (cites: ADR-0068, ADR-0010)
- D-9 — A record whose fields have another form is served with `detail` null or counted in `left_out`, never dropped in silence: REQ-059 checks the envelope only (cites: ADR-0062, ADR-0068)
- D-10 — Words and codes taken from a record must match a short pattern: a closed list of fields does not stop free text placed in one of them (cites: ADR-0068)
- D-11 — Cost, live steps and target shapes come from the kernel's functions, imported by path; a request keeps the two cost groups `buildReport` gives and the core adds nothing up (cites: ADR-0062, CODE-004)
- D-12 — Steps are ordered by time, then record id, before `liveSteps`: `fx status` also sorts them by time, and the order of a merged copy is not the order of a file (cites: ADR-0062)
- D-13 — Each read returns the last `imports` id of its own transaction, compared with the check's: rows and state cannot come from two imports (cites: ADR-0062)
- D-14 — The age of a check counts from its start: a source that moves while it runs may be missed (cites: ADR-0062)
- D-15 — A list is paged by time and record id, not by page number, so an import between two pages neither repeats nor skips a record already in the copy (cites: ADR-0010)
- D-16 — The events of an import are computed by pure functions from the marks before and after, then written by `replaceCopy` in its one transaction (cites: ADR-0062, CODE-004)
- D-17 — A reset raises the counter by one with no row: the first import keeps the epoch, and without the raise a client connected before it would see nothing (cites: ADR-0062)
- D-18 — The primary key is company, project, number, with a plain index for the order of the stream: row-level security finds both ids in every unique key (cites: ADR-0036, ADR-0068)
- D-19 — One rule decides replay, live events and reset, at the connection and at each poll: a slow client falls behind to a reset, never to an unbounded backlog (cites: ADR-0068, ADR-0010)
- D-20 — The server polls the database each second: the import is another process, and SQLite sends no signal between processes (cites: ADR-0009)
- D-21 — The lock is a SQLite transaction on a file of its own: the system frees it on a kill, and it never blocks an import (cites: ADR-0068, ADR-0009)
- D-22 — The socket's entry is judged after the lock is held: only then is a socket found there known to be stale (cites: ADR-0068)
- D-23 — What Node would answer by itself goes to the one error builder or closes the connection: its own answers carry no security header (cites: ADR-0068)
- D-24 — Unit tests prove `src/rules`; integration tests prove the database, the handler and the translation over an in-memory connection; host tests prove only the socket, its modes and a real client (cites: TST-004, TST-005, CODE-004)

## Risks
- **REQ-059 is merged.** These specs were compared on 2026-12-23 with its code.
- **The new folder needs a hand edit.** Without `"src/api/**"` in `.factory/project.yaml`, S-1 cannot pass its checks. The request does not list this edit.
- **Lint blocks replace each other.** In the flat configuration, a later block with the same rule id replaces the options of an earlier one for the same files. S-1 must merge its refusals into REQ-059's options; a test keeps one refusal of each earlier rule.
- **Tests of REQ-059 and REQ-061 that name schema version 2**, list the tables or refuse every nullable reference change with S-3, which names them.
- **S-2 and S-3 both change `database.ts`** and do not depend on each other. They run one after the other.
- **Host tests are not run by the loop.** Until a person writes and runs them, only the in-memory tests cover S-5: that `listen` works, the socket's mode, a kill and a real reconnection are not proved.
- **A check blocks the server.** REQ-059 reads, runs git, parses and scans in synchronous calls: 0.42 s for one checkout of this repository, measured on 2026-12-23, at most once in 5 seconds unless imports land. The cost grows with the checkouts and the records; a heartbeat may be late by that much. No timer runs meanwhile, so the 30 second limit of a check cannot end it. Each git call has its own limit of 30 seconds (S-2): a git that hangs stops the server, its heartbeats and its stop included, for 30 seconds at most for each call. The limit is long because the import uses it too, on a busy machine.
- **The idle limit sees what the system tells it.** A client that stops reading is noticed when the system's own buffer is full and a write waits. With heartbeats only, that takes far longer than 60 seconds. The caps on streams and connections bound the damage, and a write that waits without progress ends its connection after 60 to 120 seconds.
- **One rate limit for all**: a runaway client of the same user also blocks the others for up to a minute.
- **An internal error leaves only its id in the log.** The closed fields of D9 leave out the cause; the operator finds the route and the time, not the reason. A later lot may add a stable cause code.
- **A database made again under a running server.** The server keeps the deleted file open and answers from it. The documentation says to stop `core serve` first.
- **A client that connects before the first import** gets `ready`, then a `reset` when the import lands: an empty copy is `stale` with `COPY_NEVER_IMPORTED`, not an error.
- **Gaps in `n`** and blocks with only an `id:` tell a caller that something happened in a project they cannot see, nothing more. This matters from W4.
- **A changed role during a stream.** The caller is read once per connection. W4 must close or check again the streams of a revoked session (SEC-076).
