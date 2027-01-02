# `core` command reference

The core (`packages/core`) keeps a database that is a copy of the state files ([ADR-0062](../decisions/ADR-0062-state-records-committed-with-landing.md)). The files stay the truth; the copy can be deleted and made again.

```
node packages/core/src/cli/main.ts <command> [--json] [--data <folder>]
```

The data folder is `~/.local/share/factory` without `--data`. It holds the database and `checkouts.yaml`, the list of the checkouts to read, written by hand:

```yaml
format: 1
checkouts:
  - path: /absolute/path/of/a/checkout
```

| Command | What it does |
|---|---|
| `migrate` | Creates the database, or brings its schema to the version of the code. The only command that does either |
| `import` | Reads every checkout of the list again and replaces the copy of each one that is sound (below) |
| `status` | Says whether the copy is up to date with the checkouts, and which commit of each one it holds |
| `usage` | Sums the runs in groups that can be compared, and shows the known usage limits (below) |
| `alerts` | Names each cause of an alert once, with its figures and its proposals (below) |
| `errors` | Lists every error with its owner and what closed it (below) |
| `export <folder>`, `compare <folder>` | Rehearsal of the switch of authority: writes the state files from the copy, then compares them with the checkouts |
| `live` | Copies the runs in progress (below) |
| `serve` | Answers the read-only API on a Unix socket, until it is stopped (below) |
| `service <checkout>` | Keeps the scheduler and the copy of one checkout going, until it is stopped (below) |

## `core import` and a checkout with a problem

A checkout with a problem keeps what the copy held from it (nothing, when it was never imported); the others are imported (REQ-072/S-1). The import then reports every problem, exits 1 and is recorded as `failed` with the numbers added and removed; `core status` stays `failed` until an import succeeds. When every checkout has a problem, or the list or the database is refused, nothing is written and the four values are `null`.

`usage`, `alerts` and `errors` read the copy and the spec files of the listed checkouts, compute their answer each time and write nothing. Run `core import` first: nothing does it for you yet. They print ids, codes, numbers, times and names, never a title, a message or another free text of a record.

## `core usage`

- **Groups**: the runs are put together by project, request type, step, agent, stack and size. The size is `S` (at most 2 predicted files and 3 criteria), `M` (at most 4 and 5) or `L`. A group whose type, stack or size is `unknown` is shown with `comparable: false` and is never compared.
- **Sums** of each group: runs, `cost_computed`, `duration_ms` and `turns`; `cost_unknown` is the number of runs with no computed cost.
- **Limits** of each project: the last known usage windows, each `near`, `below` or `unknown`. A window is `near` from 90 % of use, the weekly one from 95 %, and `unknown` once its reset time has passed. A project whose runs report no limit has `known: false`: that is not "no limit".
- **Facts**: `facts` says for each request where its spec files were read (`from`), and `unread` why they were not: `link`, `too-large`, `invalid` or `unreadable`.

## `core alerts [--digest [--since <ISO time>]]`

Prints `causes` and `not_compared`, the number of runs of groups that cannot be compared. It exits 0 with or without a cause.

| Cause | When | Level |
|---|---|---|
| `runs` | The cost, the duration, the number of turns or the context peak of a run of a comparable group is above the threshold of its earlier successful runs ([ADR-0028](../decisions/ADR-0028-alert-thresholds-from-history.md)). At least 10 of them are needed | `immediate`, or `digest` for a smaller deviation in 3 of the last 10 runs |
| `secret-found` | An import refused a record that holds a secret | `immediate` |
| `usage-near` | A usage window is `near` | `immediate` |
| `model-errors` | An agent makes too many errors with one model (`core errors --by-model`) | `immediate` |

- A cause of runs is one group at one level, with its measures, a finding and proposals. It is `cleared` once 3 later successful runs are under the threshold for each of its measures. `secret-found` is cleared by the next successful import.
- **Without `--digest`**: the active causes only.
- **With `--digest`**: only causes of runs, those whose last occurrence is after `--since` (24 hours before now without it): the active ones of level `digest`, and every `immediate` one, active or cleared.
- `--since` needs `--digest` and an ISO time with its zone, else `USAGE`.

## `core errors [--open | --by-model]`

Prints `entries`, sorted by time then id, and `advisory`, the number of advisory remarks with no answer. The ledger is computed from the records each time: nobody writes or closes an entry by hand. `--open` keeps the open entries only.

| Source | Record | Closed by |
|---|---|---|
| `run` | A run that did not succeed | A later successful run of the same step on the target or, for a story, a later `build` pass |
| `gate` | A gate that failed and was not overridden | A later pass of the stage, or a correction that names it |
| `defect` | A `defect` step | A later `build` pass |
| `finding` | Each finding of a `review` step | A correction that names it or, for the class `fix`, a later `review_fixed` step |
| `correction` | A correction with no `closes` | Its own commit, or a later correction that names it |
| `alert` | An `immediate` cause of `core alerts`, `usage-near` and `model-errors` left out | The runs, or the import, that cleared the cause |

- **States**: `open`, `advisory` (a remark of the class `advisory`, outside the open list), `closed`, `overridden` (a gate or a defect that a person passed over; a later real pass closes it), `superseded` (a finding whose review was replaced) and `dropped` (its story is in no listed checkout any more).
- **Evidence**: each closed, overridden or superseded entry names the record, the run or the commit that gave its state. A pass that was overridden is never evidence.
- **To close an entry by a correction**: `fx story correct <story> --reason "<text>" --cause <cause> --commit <commit> --closes <entry id>`. Without `--commit` it closes nothing.
- **Owner**: the agent, the model and the run behind the error, each `unknown` (or `null` for the run) when the records do not give it.

`--by-model` prints `agents` instead: for each agent and model, the runs of comparable groups, those with an error, the rate from 0 to 1, whether the model is `faulty`, and a `replacement`. Runs refused for a usage limit are left out, and so are the groups where only one model of the agent ran, when the agent has several. A model is faulty with at least 10 runs and a rate at least 0.20 above the median of the other models of the agent that have at least 10 runs too. `why` says why there is no comparison or no replacement. It is a proposal: nothing is changed. `--by-model` with `--open` is `USAGE`.

## `core live`

Each agent run has one file in `.fx/live` of its main checkout while it lives. `core live` reads these files in every checkout of the list and brings the table `live_runs` in line with them, in one transaction (REQ-061/S-5). It changes no other table, no file and no process, and it does one pass, then ends.

- **Before it**: `core migrate`, also after an update of the code (the table comes with schema version 2), then `core import`: the project of a checkout comes from the last import. A checkout that is not imported yet is `LIVE_NOT_IMPORTED`, and the others are still copied.
- **What is copied**: a run whose process lives, or whose process cannot be checked. A run whose process has ended is not.
- **What is removed**: a row whose process has ended, whose file is gone from a checkout that was read whole, or whose checkout an import gave to another project. A row that may be alive stays when its files cannot be read.
- **Output**: `live` (rows in the table) and `removed` (rows removed by this pass); both are `null` with `--json` when the pass was refused.
- **Problems**, each with the path of its checkout: `LIVE_NOT_IMPORTED`, `LIVE_CHECKOUT_ABSENT` (no folder there), `LIVE_FOLDER_UNSAFE` (`.fx/live` cannot be listed, or its owner or its rights are not safe) and `LIVE_RUN_INVALID` (a file that is not a live run, or a time limit that cannot be stored).

## `core serve`

`core serve` answers the read-only API ([api.md](api.md)) on the Unix socket `api.sock` of the data folder, until it is stopped (REQ-060/S-5). There is no TCP port: only the owner of the machine can connect (mode `0600`), and a sandboxed command of a story cannot.

```
node packages/core/src/cli/main.ts serve
curl --unix-socket ~/.local/share/factory/api.sock http://localhost/api/status
```

- **Before it**: `core migrate`, then `core import`. The server never does either. An import made while it runs is seen by the next request and by the open streams.
- **Output**: the path of the socket once it listens, or `{ socket, problems }` with `--json`. The log goes to stderr, one line per request, with no path, query or header. The server goes on when the reader of its output or its log is gone; the lines are then lost.
- **To stop it**: `Ctrl-C` or `SIGTERM`. It closes the open streams and connections, removes the socket and exits with 0. Something else put at the socket's path meanwhile is left there.
- **Before the database is deleted and made again**: stop the server first. It keeps the old file open, and would answer from it.
- **One server per data folder**: a lock on `serve.lock` refuses a second one. The file stays after a stop: do not delete it. After a crash, the next start replaces the socket left behind.

| Problem | What to do |
|---|---|
| `SERVER_RUNNING` | a server already uses this data folder: use it, or stop it |
| `SOCKET_PATH_LONG` | the path of the socket is over 103 bytes, a limit of the system: choose a shorter data folder |
| `SOCKET_PATH_OCCUPIED` | something that is not a socket is at the socket's path, or at `new.sock`, its name while the server starts. It is left as it is: look at it, then remove it |
| `LOCK_UNSAFE` | `serve.lock` is a link, has a second name, or is open to other users: look at it, then remove it |
| `SOCKET_LISTEN_FAILED` | the system refused the socket; the problem holds its error code |

The problems of the database (`DATABASE_MISSING` and the others) are the same as for the other commands.

## `core service`

`core service <checkout>` runs the chain without a person who watches (REQ-074/S-7). It is a process of its own, not a part of `core serve`. It writes nothing in the checkout: only `fx` does.

```
node packages/core/src/cli/main.ts service /absolute/path/of/a/checkout
```

- **Before it**: `core migrate`, and the checkout in `checkouts.yaml` (`CHECKOUT_UNLISTED`). It refuses inside an agent run (`SCHEDULE_AGENT_RUN`). A person starts it: nothing starts it at login.
- **The scheduler**: it runs `fx schedule run --open-pr --json` in the checkout, with the kernel installed beside this core and with `FX_ACTOR=orchestrator`. It runs it again when a state file, `backlog.yaml` or `project.yaml` changes, after an outcome `updated`, and else 5 minutes later, or earlier when a usage pause ends. After a refusal (`refused`, `max-starts`, `lost`, or a result it cannot read) and with no change, it waits 1, 2, 5, then 15 minutes.
- **The copy**: `core import`, then `core live`, when a state file changed, at most once a minute.
- **When a person must act**: it prints `waits for a person: <request> <stage> <codes>`. It prints a refusal and its codes once. While a stage waits for the turn of the machine, it prints the line of the scheduler that names the holder: `<request> <stage> is waiting for the machine turn: <holder>`. The output of the last scheduler run is in `service/scheduler.out` and `service/scheduler.err` of the data folder.
- **New code**: when the sources of the core or the kernel changed, it replaces itself, with the same pid, once nothing runs. It looks after each scheduler run. When the lockfile changed, it ends with `SERVICE_INSTALL_NEEDED`: install the dependencies, then start it again.
- **To stop it**: `Ctrl-C` or `SIGTERM`. It stops the import and the scheduler, and waits up to 30 seconds. A scheduler that still runs then is reported (`SERVICE_CHILD_RUNNING`).
- **Sleep**: on macOS it runs `caffeinate -i`, so that the Mac does not sleep from being idle. **A closed lid on battery still stops it.**
- **Platform**: the scheduler refuses on Linux today, so the service is of use on macOS only.
