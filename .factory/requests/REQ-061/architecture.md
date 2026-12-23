---
format: 1
request: REQ-061
---
## Modules
Today `execute` in `claude-code-run.ts` starts the engine. This plan takes it out of that file, gives it limits, then puts two ways of starting behind one function. No file of `src/loop` changes.

**Decisions** (`packages/kernel/src/story/**`, pure, mutated)
- `runner-settings.ts` reads the `runner:` block and `agents.<name>.runner` of `project.yaml`. Each story adds its keys.
- `run-limits.ts` holds the clock that counts time awake, the limit codes, and what a stop means for the request.
- `process-tree.ts` reads a process table and says which processes belong to a run.
- `live-run.ts` holds the run's name, the text of a live file and the verdict alive, dead or unknown.
- `container.ts` holds the refusals, the login copy, the Podman argument list, the verdict on the nested check and the leftovers.
- `egress.ts` reads the allowlist and judges a request and an address.

**Orchestration** (`packages/kernel/src/engine/**`, io)
- `process.ts` runs one process under limits and ends it with its descendants.
- `start.ts` is the one entry: remove what dead runs left, choose the way, write the live file, run, remove the file.
- `live-files.ts` writes, reads and removes the files of `.fx/live`.
- `container.ts` calls Podman; `container-root.ts` makes the run's folder; `container-entry.ts` is the program that runs inside the container.
- `egress-proxy.ts` is the proxy, inside the `fx` process.
- `claude-code-run.ts` keeps its checks, the invocation, the raw output and the record.

**Command.** `cli/commands/request.ts` goes on after a stop at a limit, with an order computed in `story/order.ts`.

**Core** (`packages/core`). `src/rules/live.ts` (pure) says which rows change, `src/import/live.ts` (io) reads the live files through the kernel's reader, and the database module gains one migration and two operations.

**Path of a container run.** Read the settings from the main checkout; make the checks that need no container; remove leftovers; write the live file; make the run's folder; start the proxy; `podman run`. The entry program tests the nested sandbox, prints one report line and waits. The kernel judges the report, then the run's turn among the places, and only then sends the prompt. When it is not its turn, the kernel removes the container, waits and starts again from the login copy. The entry starts the engine when it has the whole prompt. So every refusal comes before a paid call.

**By hand, outside the component.** A plan may only list files under the component's path. A person commits on the request's branch:
- `box/tests/container-proof.sh`, the one script of the box proof, and its recorded output;
- `packages/kernel/test/integration/host/run-limits.test.ts`, the one host test file: the end of every process of a `direct` run at a limit (S-1) and the real socket of the proxy (S-4). The loop does not run host tests;
- the new keys and codes in `docs/kernel/configuration.md` and `docs/kernel/fx-commands.md`;
- the measured default of `runner.memory_mb` in `runner-settings.ts`, with its unit test, after S-4 (see Risks).

## Interfaces
- `runner block` — optional map `runner:` of `.factory/project.yaml`. Keys and defaults, each a number above 0: `time_minutes` 45 (at most 1440), `output_mb` 20 (at most 1024), both of S-1; `memory_mb` (integer, no default), `cpus` 2, `processes` 512 (integer), `worktree_mb` 1024, `max_containers` 2 (integer, at most 16), all of S-3. `egress`, a list of texts, of S-4. 1 MB is 1,048,576 bytes.
- `readRunnerSettings` — `(text: string) => { readonly settings: RunnerSettings; readonly problems: readonly Problem[] }`, pure, in `src/story/runner-settings.ts`. `RUNNER_CONFIG_INVALID`: `runner` is not a map, a key is unknown, or a value is out of its type or bounds; the message names the key. A text that is not YAML is `PROJECT_INVALID`. Any problem refuses every agent run, `direct` too, before the engine starts.
- `RunnerSettings` — `{ timeMs: number; outputBytes: number }` in S-1. S-2 adds `runners: Readonly<Record<string, RunnerKind>>`. S-3 adds `container: { memoryBytes: number | null; cpus: number; processes: number; worktreeBytes: number; maxRuns: number }`. S-4 adds `egress: readonly EgressPair[]`.
- `RUN_LIMIT_CODES` — `["RUN_TIME_LIMIT", "RUN_OUTPUT_LIMIT", "RUN_WORKTREE_LIMIT", "RUN_MEMORY_LIMIT"]`, in `src/story/run-limits.ts`; `RunLimitCode` is one of them. S-1 gives the first two, S-3 the others.
- `awakeTime` — `(elapsedMs: number, gapMs: number) => number`, pure: `elapsedMs` plus the gap since the last tick, where a gap below 0 counts 0 and one above 5,000 ms counts 5,000. A tick is due every second, or after the time left when that is shorter. The gap comes from the monotonic clock.
- `limitStop` — `(problems: readonly Problem[]) => boolean`, pure: true when the list is not empty and every code is in `RUN_LIMIT_CODES`. With `AGENT_PROCESS_LEFT` next to a limit it is false: something may still write.
- `ProcessRow` — `{ pid: number; ppid: number; pgid: number; start: string }`. `start` on Linux is `<boot id>/<start ticks>`; on macOS the `lstart` text of `ps` in UTC and the C locale.
- `parsePs` — `(text: string) => ProcessRow[]`, pure, the output of `/bin/ps -axo pid=,ppid=,pgid=,lstart=`; a line of another form is left out.
- `parseProcStat` — `(text: string, bootId: string) => ProcessRow | undefined`, pure, one `/proc/<pid>/stat`. The fields are read after the last `)`, so a program name with spaces or parentheses changes nothing.
- `runTree` — `(input: { table: readonly ProcessRow[]; known: readonly ProcessRow[]; engine: number; self: { pid: number; pgid: number } }) => ProcessRow[]`, pure: the engine, its descendants, the known processes still in the table with the same `pid` and `start`, their descendants, and the members of a group that a known process leads or led. Never `self.pid`, and never a process only because it is in the group `self.pgid`.
- `readProcesses` — `() => Promise<ProcessRow[] | null>`, io, in `src/engine/process.ts`: `/proc` on Linux, `/bin/ps` elsewhere; `null` when the table cannot be read, as in the macOS sandbox, which refuses `ps`.
- `execute` — `(input: ExecInput) => Promise<ExecEnd>`, io, in `src/engine/process.ts`. `ExecInput`: `{ command; args; cwd; stdin; env; detached: boolean; reap: boolean; limits: { timeMs: number; outputBytes: number }; onLine?: (line: string) => boolean }`; S-3 adds the optional `firstLine`, `check` and `stop` below. `ExecEnd`: `{ code: number; stdout: string; stderr: string; left: boolean; limit: RunLimitCode | null }`. The clock runs from the start of the process until its output is closed. The output counts the bytes of stdout and stderr together; what comes after the limit is not kept. With `detached: false` the process stays in the process group of `fx`, as today.
- `end of a run at a limit` — `execute` reads the process table every 10 seconds and at the limit. It sends `SIGTERM` to the engine, waits for the grace of today (`FX_CONTEXT_KILL_GRACE_MS`, 10 seconds by default), then sends `SIGKILL` to every process of `runTree` until none is left, for 5 seconds at most. `left` is true when one remains. When the table is `null` it ends the engine, and its group when `detached`, and `left` says only whether the engine is gone. The call resolves at most 10 seconds after the grace, even when a process still holds the output open. When the context watch has already stopped the run, a limit reached later ends what is left in the same way, and the run keeps the reason of the context watch.
- `ExecInput.firstLine` — optional `(line: string) => Promise<readonly Problem[]>` (S-3). `stdin` is held back until the first line of stdout has passed; that line is not in `stdout`. A problem, or no line within 30 seconds, ends the process with nothing sent, and `ExecEnd.refused` holds the problems.
- `ExecInput.check` — optional `() => Promise<RunLimitCode | null>` (S-3), asked every 10 seconds; a code stops the run as a limit does.
- `ExecInput.stop` — optional `() => Promise<boolean>` (S-3): replaces the end by process tree; true when nothing is left.
- `ENGINE_VERSION_TIMEOUT` — problem of the call `--version`, which has a limit of 30 seconds. No agent run starts.
- `limited run` — what `runAgentOnce` does when `ExecEnd.limit` is set. The raw output is written. One line goes to `runs.jsonl` with `status: "incomplete"` and `reason: { code: <the limit code>, message }`. Its tokens and cost are those of a `result` event read before the stop, else those of the assistant events with `cost_reported: null`. The result is `{ ok: false, problems }` with that code, then `AGENT_PROCESS_LEFT` when `left` is true. No defect is written and nothing runs again: the callers already return on `ok: false`.
- `blockedStories` — `(stories: readonly OrderedStory[], stopped: readonly string[]) => { id: string; after: string }[]`, pure, in `src/story/order.ts`: the stories that reach a stopped one through their dependencies, directly or not, in story order, each with the first stopped story it reaches.
- `fx request run at a limit` — when the last problems of a story pass `limitStop`, the command goes on with the stories that `blockedStories` does not name. Any other failure stops it as today. Its last lines, in text: `stopped at a limit: <target> <code>` for each stopped story, then `not started: <target>, it depends on <target>` for each story left out because of one. JSON: the keys `stopped`, a list of `{ target, code }`, and `skipped`, a list of `{ target, after }`, each present only when not empty. They are printed too when another failure ends the command later. Exit code 1 when any story did not land. A new `fx request run` resumes at the stopped step.
- `RunnerKind` — `"direct" | "container"`. `agents.<name>.runner` of `project.yaml`; absent means `direct`. Another value, for any agent, is `AGENT_RUNNER_INVALID`. `agents.verifier.runner: container` is `AGENT_RUNNER_VERIFIER`, whose message says that the gate's verifier works in the main checkout. Both come from `readRunnerSettings`, so they refuse every agent run.
- `PROJECT_UNREADABLE` — problem of an agent run when `<main checkout>/.factory/project.yaml` is absent or cannot be read. The settings come from `input.root` only. A `project.yaml` in the run's worktree is never opened for them.
- `EngineCall` — `{ run: LiveRun; root: string; workdir: string; invocation: Invocation; readablePaths: readonly string[]; protectedPaths: readonly string[]; settings: RunnerSettings; detached: boolean; reap: boolean; onLine?: (line: string) => boolean; ready: () => Promise<void> }`. `ready` is called once, after every refusal and right before the engine starts.
- `EngineStart` — `{ readonly kind: RunnerKind; start(call: EngineCall): Promise<{ ok: true; end: ExecEnd } | { ok: false; problems: readonly Problem[] }> }`, in `src/engine/start.ts`. Two values: `directStart` calls `execute`; `containerStart` refuses with `CONTAINER_PROXY` until S-4.
- `startEngine` — `(kind: RunnerKind, call: EngineCall) => ReturnType<EngineStart["start"]>`, io: `sweepRuns`, the refusals of the way, `writeLiveRun`, the start, then the live file removed whatever happened. It never tries the other way.
- `invocation of a container run` — `runAgentOnce` builds it with no Stop hook (`stopCheck` is ignored) and an empty `hiddenPaths`. For `direct`, command, arguments, working folder, prompt and environment are those of today.
- `ContainerFacts` — what `containerProblems` judges. `PathFacts` is `{ path: string; real: string | null }`, the path as given and its real path, `null` when it does not exist; `ToolFacts` is the type of `src/story/sandbox.ts`. S-2: `{ platform: string; podman: ToolFacts | null; checkout: string; workdir: PathFacts }`, where `checkout` is the real path of the main checkout. S-3 adds `{ uid: number; runtimeFolder: { uid: number; mode: number; folder: boolean } | null; programs: readonly PathFacts[]; readablePaths: readonly PathFacts[]; protectedPaths: readonly PathFacts[]; machineMemory: number; container: RunnerSettings["container"] }`, where `programs` are the engine and Node, and `machineMemory` is in bytes.
- `containerProblems` — `(facts: ContainerFacts) => Problem[]`, pure, in `src/story/container.ts`. S-2: `CONTAINER_PLATFORM` (not Linux; it then stands alone), `CONTAINER_PODMAN` (`/usr/bin/podman` absent, resolved outside `/usr/bin`, not owned by root, or writable by others), `CONTAINER_WORKDIR` (the working folder is the main checkout, or its path has a part that is a symbolic link: `path` and `real` differ). S-3 adds: `CONTAINER_WORKDIR` also for a protected path that exists and whose `path` and `real` differ, because Podman would follow the link on the machine and mount its target; `CONTAINER_MEMORY` (no `memory_mb`, or `max_containers` times `memory_mb` above the memory of the machine); `CONTAINER_PATH` (the engine, Node or a readable path is not under `/usr` or `/opt`, as given and by its real path, a `node_modules` of the main checkout excepted); `CONTAINER_RUNTIME_FOLDER` (`/run/user/<uid>` absent, not a folder, of another user, or open to others).
- `CONTAINER_PROXY` — problem: no proxy listens for this run. Until S-4 every container run ends with it.
- `runName` — `(input: { checkout: string; at: string; random: string }) => string`, pure, in `src/story/live-run.ts`: `fx-<first 12 hex of the SHA-256 of the main checkout's real path>-<at as yyyymmddthhmmssmmmz>-<8 hex>`. It is also the container's name.
- `LiveRun` — a file `.fx/live/<name>.json` of the main checkout: `{ "format": 1, "name", "target", "step", "agent", "runner", "started_at", "time_limit_ms", "pid", "process_start" }`. `pid` is the `fx` process; `process_start` is its `ProcessRow.start`, or `null` when it cannot be read. No other key: no prompt, no output, no end time.
- `parseLiveRun` — `(text: string, name: string) => { ok: true; run: LiveRun } | { ok: false; reason: string }`, pure. Refused: over 16 KB, not JSON, an unknown or missing key, a value of the wrong type, or a `name` other than the file's. `reason` is from a fixed list and never quotes the text.
- `liveState` — `(run: LiveRun, table: { exists: boolean; start: string | null }) => "alive" | "dead" | "unknown"`, pure. `dead`: the pid does not exist, or both starts are known and differ. `alive`: both are known and equal. `unknown`: the pid exists and a start is not known. The time of day is never read.
- `writeLiveRun` — `(root: string, run: LiveRun) => Promise<Problem[]>`, io, in `src/engine/live-files.ts`. Folder `0700`, file `0600`, written under another name and renamed, no link followed. `LIVE_FOLDER_UNSAFE`: `.fx` or `.fx/live` is a link, not a folder, of another user, or writable by others. `LIVE_WRITE`: any other failure. Both refuse the run.
- `readLiveRuns` — `(root: string) => Promise<{ runs: readonly { run: LiveRun; state: "alive" | "dead" | "unknown" }[]; problems: readonly Problem[] }>`, io. No folder is an empty list. `LIVE_RUN_INVALID` names a file that is a link, not a regular file or refused by `parseLiveRun`; that file is left in place. `LIVE_FOLDER_UNSAFE` as above.
- `sweepRuns` — `(root: string) => Promise<Problem[]>`, io, in `src/engine/start.ts`, before each start. S-2 deletes the live files of dead runs. S-3 first removes what a dead container run left: its container, then its folder. A run that is alive or unknown is never touched.
- `loginCopy` — `(input: { text: string | undefined; now: number; neededMs: number }) => { ok: true; text: string } | { ok: false; problem: Problem }`, pure, in `src/story/container.ts`. The copy holds `claudeAiOauth` with `accessToken`, `expiresAt`, `scopes`, `subscriptionType` and `rateLimitTier` when present, and nothing else. The kernel reads `.credentials.json` in the folder `CLAUDE_CONFIG_DIR` names, else in `<home>/.claude`. `CONTAINER_LOGIN`: no readable file, no access token, no `expiresAt` that is a number, or an end before `now + neededMs`. `neededMs` is the time limit plus 10 minutes. The message says to renew the login by a `direct` run or by hand and never quotes the file.
- `run folder` — `/run/user/<uid>/fx-agent-<run name>`, `0700`, made with an exclusive create. This parent folder is in memory, private to the user, and every agent's sandbox already refuses to read it (`sandboxSettings`), so the agent of a `direct` run started earlier cannot read the login copy. `root/`: empty mount points, the links `bin`, `sbin`, `lib` and `lib64` as on the machine, and `etc/passwd` and `etc/group` with the run's user only. `login.json`, `0600`. `entry.ts`, a copy of `container-entry.ts`. `call.json`, `0600`: the engine's command, arguments, working folder and environment (that of the invocation without `CLAUDE_CONFIG_DIR`), the number of bytes of the prompt, the nonce and the probe's arguments. `egress/`, `0700`, with the socket (S-4). Removed after the run, refused or not.
- `ContainerInput` — `{ run: LiveRun; checkout: string; folder: string; home: string; uid: number; gid: number; node: string; workdir: string; modules: readonly string[]; protectedPaths: readonly string[]; timeMs: number; memoryBytes: number; cpus: number; processes: number; worktreeBytes: number }`. `checkout` is the real path of the main checkout, `folder` the run folder, `home` the user's home folder, `node` the real path of Node, `modules` the `node_modules` folders of the main checkout, `protectedPaths` those of `EngineCall` that exist.
- `containerArgs` — `(input: ContainerInput) => string[]`, pure, in `src/story/container.ts`: the whole argument list of `/usr/bin/podman run`, tested as a whole. Fixed: `--interactive`, `--read-only`, `--read-only-tmpfs=false`, `--network none`, `--http-proxy=false`, `--log-driver none`, `--cap-drop all`, `--security-opt no-new-privileges`, `--security-opt unmask=/proc/*`, `--userns keep-id` with `--user <uid>:<gid>`, private `--pid`, `--ipc` and `--uts`, `--ulimit core=0:0`, `--pull never`. From the settings: `--memory` and an equal `--memory-swap`, `--cpus`, `--pids-limit`, `--ulimit fsize` equal to the worktree limit, `--timeout` equal to the time limit plus 120 seconds. `--name` and the labels `factory.run`, `factory.checkout`, `factory.pid`, `factory.process-start`. Then `--rootfs <run folder>/root` and the command: Node and `/run/factory/entry.ts`. No `--rm`, `--publish`, `--privileged`, device or `--env`.
- `container mounts` — in `containerArgs`. Read only: `/usr`; `/opt`; each folder of `modules` at its own path; `/etc/ssl/certs/ca-certificates.crt`, `/etc/claude-code/managed-settings.json`, `/etc/ld.so.cache` and `/etc/nsswitch.conf`, each at its own path; `entry.ts` and `call.json` under `/run/factory`; the login copy at `<home>/.claude/.credentials.json`; each of `protectedPaths` at its own path, the worktree's `.git` file among them. Writable: the worktree at its own path, and `tmpfs` on `/tmp` (mode `1777`) and on the home folder, both `nosuid` and `nodev`. S-4 adds `<run folder>/egress` at `/run/factory/egress`, read only. Nothing else of the machine, so not `/etc` as a whole, `/etc/factory-box`, `/var/lib/factory-ci`, the main checkout, its `.git`, nor a Podman or Docker socket. The worktree's `.git` file therefore names a folder that is absent and git does not work in the container: an agent's commands cannot read that folder in a `direct` run either, because it is in the home folder, which their sandbox refuses. Podman adds its own `/proc`, `/sys`, `/dev`, `/etc/hosts`, `/etc/hostname`, `/etc/resolv.conf` and `/run/.containerenv`; the box proof compares the whole list of `/proc/self/mountinfo` with this one.
- `container-entry.ts` — the program inside the container, with no import but `node:` modules. It makes the run's temporary folder, runs `/usr/bin/bwrap` with the kernel's `bwrapBaseArgs()` to print the nonce, prints one `EntryReport` line, reads stdin to its end, then starts the engine of `call.json` with the prompt and only the environment of `call.json`. It passes `SIGTERM` on and ends with the engine's code. A stdin that ends before the number of bytes of `call.json`, an empty one included, ends it with code 97 and no engine: the kernel died before it had sent the whole prompt.
- `EntryReport` — one JSON line `{ "factory": "container-check", "sandbox": { "code", "output" }, "limits": { "memory", "pids", "cpu" }, "uid" }`. `limits` holds the texts of `memory.max`, `pids.max` and `cpu.max` of the container's own control group, `null` when not readable.
- `entryProblems` — `(line: string, expected: { nonce: string; container: RunnerSettings["container"]; uid: number }) => Problem[]`, pure, in `src/story/container.ts`. `CONTAINER_SANDBOX`: the probe's code is not 0 or it did not print the nonce. `CONTAINER_LIMITS`: a limit is absent, `max` or not the one asked. `CONTAINER_START`: the line is not a report, or another user runs. No report in 30 seconds, or a Podman error, is `CONTAINER_START` too, with at most 300 characters of its stderr.
- `placeTurn` — `(containers: readonly { name: string; createdAt: number; state: string }[], own: string | null, max: number) => "go" | "wait"`, pure, in `src/story/container.ts`. It keeps the containers whose state is not `exited`, `stopped` or `dead`, and orders them by creation time, then by name. With `own`: `go` when this container is among the first `max`, else `wait`, also when the list does not hold it. With `null`: `go` when fewer than `max` are left. The list is that of the label `factory.run`, for every checkout of the user on the machine.
- `wait for a place` — in `runContainer`, after the report and before the prompt. The list is read 3 seconds after the container's creation at the earliest, so that a container created just before has had the time to appear in it. On `wait` the kernel removes its own container, asks `placeTurn` with `null` every 10 seconds, and on `go` starts again from the login copy, whose end is judged again. The whole wait lasts at most the time limit of a run, in time awake; then the run is refused with `CONTAINER_BUSY`. Nothing is sent to the engine while it waits. A container list that cannot be read is `CONTAINER_START`.
- `leftovers` — `(containers: readonly { name: string; checkout: string; pid: number; processStart: string | null }[], checkout: string, state: (pid: number, start: string | null) => "alive" | "dead" | "unknown") => string[]`, pure: the names to remove, those of this checkout whose kernel process is dead.
- `CONTAINER_LEFTOVER` — problem of `sweepRuns`: a dead run's container is still there after its removal. It refuses the new run, `direct` too, because both could write in one worktree. Podman is called by a `direct` run only when a dead live file names a container run.
- `runContainer` — `(call: EngineCall, ports?: { podman?: string; egress?: OpenEgress | null; place?: { settleMs: number; retryMs: number; maxMs: number } }) => ReturnType<EngineStart["start"]>`, io, in `src/engine/container.ts`. `ports` lets a test give a fake Podman, a fake proxy and short waits. A stop is `podman stop` by name with the grace of today, then a look at the container's state. After every run comes `podman rm --force` by name. An engine that ended with a code other than 0 in a container Podman marks as out of memory is `RUN_MEMORY_LIMIT`. The Podman client gets `PATH`, `HOME`, `LANG`, `XDG_RUNTIME_DIR`, `DBUS_SESSION_BUS_ADDRESS`, and `CONTAINERS_CONF` naming an empty file of the run folder.
- `folderSize` — `(folder: string) => Promise<number>`, io, in `src/engine/container-root.ts`: the bytes on disk of every entry, at least 4,096 each, without following a link. Above `worktree_mb` the run stops with `RUN_WORKTREE_LIMIT`.
- `EgressPair` — `{ host: string; port: number }`, from a text `<host>:<port>`. The host is lower-case ASCII: two labels or more of `a-z`, `0-9` and `-`, 253 characters at most, no final dot, last label not all digits. The port is 1 to 65535 with no leading zero. `runner.egress` with another form is `RUNNER_CONFIG_INVALID`. An absent or empty list is `CONTAINER_EGRESS_EMPTY` and refuses each container run.
- `judgeConnect` — `(request: { method: string; target: string }, allow: readonly EgressPair[]) => { ok: true; host: string; port: number } | { ok: false; reason: EgressReason; host: string | null; port: number | null }`, pure, in `src/story/egress.ts`. Only the method `CONNECT`, only a target in the form of `EgressPair`, only a pair equal to one of the list. Reasons in this order: `method`, `ip_literal`, `malformed`, `host`. `host` and `port` are `null` unless the target is plain. Nothing is trimmed, lower-cased or decoded. The `Host` header is not read.
- `publicAddress` — `(address: string) => boolean`, pure, in `src/story/egress.ts`. IPv4: false for the special ranges (this network, private, shared, loopback, link-local, documentation, benchmark, multicast, reserved). IPv6: true only in `2000::/3`, without Teredo, 6to4 and the documentation range, so a mapped IPv4 address is false.
- `OpenEgress` — `(input: { folder: string; run: string; root: string; allow: readonly EgressPair[] }) => Promise<{ ok: true; close(): Promise<void> } | { ok: false; problem: Problem }>`. `openEgress` of `src/engine/egress-proxy.ts` listens on `<folder>/proxy.sock`, mode `0600`. For a request `judgeConnect` accepts, it resolves the name itself, refuses when any address is not public (`address`) and connects to the address it checked. A name that does not resolve is `resolve`, a failed connection `connect`. A refusal is answered `403`, or `405` for `method`, with no body, and the connection is closed. It follows no redirect and opens no TLS. Bytes that follow a refused request are dropped. At most 64 connections are open at once; one more is closed at once.
- `egress log` — `.fx/egress/<run name>.jsonl` of the main checkout, folder `0700`, file `0600`: one line per request, `{ "at", "run", "host", "port", "allowed", "reason" }`, where `reason` is `null` when allowed. The host passes `maskSecrets` of REQ-057 first. No header, no body, no raw target. After 10,000 lines in a run every request is refused, with one last line of reason `limit`. A file whose name is more than 30 days old is deleted at the next container run.
- `relay` — part of `container-entry.ts` (S-4): listens on `127.0.0.1:3128` inside the container and joins each connection to `/run/factory/egress/proxy.sock`, a folder mounted read only. `call.json` gives the engine `HTTPS_PROXY` and `HTTP_PROXY` with that address and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.
- `live_runs` — table of the core's database, one row per live run: `id` integer primary key, `company_id` text, `project_id` integer, `name`, `checkout`, `target`, `step`, `agent`, `runner`, `started_at`, `time_limit_ms`, `pid`, `process_start` nullable, `seen_at`. `STRICT`. Unique on `company_id`, `project_id` and `name`. The foreign key is the pair `company_id` and `project_id`.
- `LiveRow` — what a live file gives to a row: `{ companyId: string; projectId: number; name: string; checkout: string; target: string; step: string; agent: string; runner: "direct" | "container"; startedAt: string; timeLimitMs: number; pid: number; processStart: string | null }`. `checkout` is the path of `checkouts.yaml`. `StoredLiveRow` is `LiveRow & { id: number; seenAt: string }`: `id` is given by the database and `seenAt` is the `at` of the last `applyLive` that put the row.
- `liveChange` — `(input: { rows: readonly StoredLiveRow[]; checkouts: readonly { path: string; project: { company: string; id: number } | null; runs: readonly { run: LiveRun; state: "alive" | "dead" | "unknown" }[]; readable: boolean }[]; rowState: (row: StoredLiveRow) => "alive" | "dead" | "unknown" }) => { put: readonly LiveRow[]; remove: readonly number[] }`, pure, in `packages/core/src/rules/live.ts`. `put`: the runs of a known project that are not dead. `remove`: the `id` of the dead rows, of the rows of a readable checkout whose file is gone, and of the dead rows of an unreadable or undeclared checkout. A row that may be alive and whose file could not be read is kept.
- `liveRows` — `() => { rows: readonly StoredLiveRow[]; checkouts: readonly { path: string; company: string; id: number }[] } | { problems: Problem[] }`, operation of `CoreDatabase`. The checkouts and projects are those of the last import.
- `applyLive` — `(input: { put: readonly LiveRow[]; remove: readonly number[]; at: string }) => { live: number; removed: number } | { problems: Problem[] }`, operation of `CoreDatabase`, in one `BEGIN IMMEDIATE` transaction. A row of `put` is found by company, project and name: it is updated when it exists, else added; its `seen_at` becomes `at` in both cases. `live` is the number of rows after the change. It changes no other table and leaves the epoch as it is.
- `core live` — `core live [--json] [--data <folder>]`: one pass over the checkouts of `checkouts.yaml`, then it ends. JSON: `{ live, removed, problems }`. `LIVE_NOT_IMPORTED`: a declared checkout the copy does not know yet; run `core import` first. The problems of `readLiveRuns` are returned with the path. A problem of one checkout does not stop the others. Exit code 0, or 1 with a problem.

## Data changes
- `.factory/project.yaml`: the optional block `runner:` and the optional key `agents.<name>.runner`. This request does not change the file itself.
- `runs.jsonl`: two new reason codes with S-1 and two with S-3, in the field `reason` that exists. No new field.
- New files that git ignores, in the main checkout: `.fx/live/<name>.json` and `.fx/egress/<name>.jsonl`. None is under `.factory/state`, where the importer of REQ-059 refuses an unknown file.
- Core database: one migration, numbered with the next free number when S-5 is built. It creates `live_runs` and a unique index on `company_id` and `id` of `projects`, which the foreign key needs. It drops nothing. `core migrate` is needed before the next command that opens the database.

## Stories
### S-1 — Limit the time and output of every run, and stop one story only
Component: kernel
Depends on: none
Interfaces: runner block, readRunnerSettings, RunnerSettings, RUN_LIMIT_CODES, awakeTime, limitStop, ProcessRow, parsePs, parseProcStat, runTree, readProcesses, execute, end of a run at a limit, ENGINE_VERSION_TIMEOUT, limited run, blockedStories, fx request run at a limit
Predicted files:
- packages/kernel/src/story/runner-settings.ts
- packages/kernel/src/story/run-limits.ts
- packages/kernel/src/story/process-tree.ts
- packages/kernel/src/story/order.ts
- packages/kernel/src/engine/process.ts
- packages/kernel/src/engine/claude-code-run.ts
- packages/kernel/src/cli/commands/request.ts

### S-2 — Choose the way of starting per agent, refuse without fallback, keep a file per live run
Component: kernel
Depends on: S-1
Interfaces: readRunnerSettings, RunnerSettings, RunnerKind, PROJECT_UNREADABLE, ProcessRow, readProcesses, execute, EngineCall, EngineStart, startEngine, invocation of a container run, ContainerFacts, containerProblems, CONTAINER_PROXY, runName, LiveRun, parseLiveRun, liveState, writeLiveRun, readLiveRuns, sweepRuns
Predicted files:
- packages/kernel/src/story/runner-settings.ts
- packages/kernel/src/story/live-run.ts
- packages/kernel/src/story/container.ts
- packages/kernel/src/engine/start.ts
- packages/kernel/src/engine/live-files.ts
- packages/kernel/src/engine/claude-code-run.ts

### S-3 — Run the engine in one limited container, check the nested sandbox, stop it and remove leftovers
Component: kernel
Depends on: S-2
Interfaces: runner block, readRunnerSettings, RunnerSettings, RUN_LIMIT_CODES, execute, ExecInput.firstLine, ExecInput.check, ExecInput.stop, EngineCall, EngineStart, ContainerFacts, containerProblems, CONTAINER_PROXY, runName, liveState, sweepRuns, loginCopy, run folder, ContainerInput, containerArgs, container mounts, container-entry.ts, EntryReport, entryProblems, placeTurn, wait for a place, leftovers, CONTAINER_LEFTOVER, runContainer, folderSize, OpenEgress
Predicted files:
- packages/kernel/src/story/runner-settings.ts
- packages/kernel/src/story/container.ts
- packages/kernel/src/engine/process.ts
- packages/kernel/src/engine/start.ts
- packages/kernel/src/engine/container.ts
- packages/kernel/src/engine/container-root.ts
- packages/kernel/src/engine/container-entry.ts

### S-4 — Give the container one way out through the kernel's proxy
Component: kernel
Depends on: S-3
Interfaces: runner block, readRunnerSettings, RunnerSettings, EgressPair, judgeConnect, publicAddress, OpenEgress, egress log, relay, ContainerInput, containerArgs, container mounts, container-entry.ts, runContainer, CONTAINER_PROXY
Predicted files:
- packages/kernel/src/story/egress.ts
- packages/kernel/src/story/runner-settings.ts
- packages/kernel/src/story/container.ts
- packages/kernel/src/engine/egress-proxy.ts
- packages/kernel/src/engine/container.ts
- packages/kernel/src/engine/container-entry.ts
- packages/kernel/src/engine/start.ts

### S-5 — Copy the live runs into the core's database and remove dead ones
Component: core
Depends on: S-2
Interfaces: LiveRun, liveState, readLiveRuns, live_runs, LiveRow, liveChange, liveRows, applyLive, core live
Predicted files:
- packages/core/src/rules/live.ts
- packages/core/src/import/live.ts
- packages/core/src/db/migrations.ts
- packages/core/src/db/database.ts
- packages/core/src/cli/main.ts

## Decisions
- D-1 — Settings, clock, process tree, refusals, argument list and proxy verdicts are pure functions of `src/story`; the files of `src/engine` read, run and stop (cites: CODE-004)
- D-2 — One reader gives the whole `runner:` block and refuses an unknown key: a misspelt limit must not become the default without a word (cites: CODE-002, ADR-0068)
- D-3 — A bad setting refuses every run, not only that of the agent it names, so it is seen at the first run and not at the first container (cites: CODE-002)
- D-4 — The engine stays in the process group of `fx` and a stop ends its process tree: a group of its own would survive the scheduler's stop, and a signal to the shared group would end `fx` itself (cites: ADR-0068, CODE-004)
- D-5 — The tree is also read during the run, because a process whose parent has ended is no longer a descendant when the limit comes (cites: ADR-0068)
- D-6 — The clock adds capped ticks and never compares two times of day, so a sleep or a clock change does not end a run (cites: CODE-004, TST-004)
- D-7 — A run stopped at a limit uses the `reason` and the `incomplete` status that run records already have: no reader of records changes (cites: ADR-0062, ADR-0066)
- D-8 — A stop at a limit is not an infrastructure failure: no automatic retry and no defect, since a second hang costs as much as the first (cites: ADR-0042, ADR-0066)
- D-9 — `fx request run` goes on only when every problem is a limit code; `AGENT_PROCESS_LEFT` next to it stops the request (cites: ADR-0042, CODE-002)
- D-10 — One function starts the engine in both ways and has no path from one to the other: a refusal is a value the caller returns (cites: ADR-0008, ADR-0068, CODE-002)
- D-11 — The verifier's setting is refused where it is read, before any run, because its gate works in the main checkout (cites: ADR-0068, CODE-002)
- D-12 — A live file names the `fx` process by pid and start time, and a start time that cannot be read gives `unknown`, never dead: a live run is not deleted by mistake (cites: ADR-0068, CODE-002)
- D-13 — The files of live runs stay out of `.factory/state`, which holds records that are never rewritten (cites: ADR-0062, ADR-0055)
- D-14 — The container has no image: its root is an empty folder made per run, with `/usr` and `/opt` of the machine read only (cites: P-2, ADR-0071)
- D-15 — Podman's masks on `/proc` are lifted, those on `/sys` stay (cites: P-1)
- D-16 — The container runs as the user of the machine through `keep-id`: not root inside, and the worktree's files keep their owner for the kernel's git (cites: ADR-0008, ADR-0068)
- D-17 — The engine's arguments and environment go in a file mounted read only, not in Podman's arguments: no variable of the machine enters by a default, and the argument list can be tested whole (cites: ADR-0068, TST-004)
- D-18 — The check runs in the run's own container, and the prompt is sent only after the kernel has judged its report: a check in another container would prove nothing of this one (cites: ADR-0068)
- D-19 — The report also carries the limits the container really has: a rootless Podman can ignore a limit the machine does not delegate (cites: ADR-0068)
- D-20 — Places are counted among all containers of the user, after this one exists, in one order that every kernel sees: creation time, then name. The first ones go on, the others remove their container and wait their turn, so two starts at the same moment never both stop and never both take the last place. A full ceiling delays a story and does not end it; only the end of a bounded wait refuses. The memory belongs to the machine, not to one checkout (cites: ADR-0068, ADR-0024)
- D-21 — No `--rm`: the kernel reads why the container ended, then removes it by name; a container left by a dead kernel is found by its labels (cites: ADR-0068)
- D-22 — The login copy is built from a list of fields to keep, so a field added by a later engine version is not copied (cites: ADR-0068, P-2)
- D-23 — The user's Podman configuration is not read: it could add a mount, a variable or a network (cites: ADR-0068)
- D-24 — The proxy runs in the `fx` process and dies with it: a container that outlives its kernel has no way out (cites: ADR-0068)
- D-25 — An allowlist entry and a request are read by one strict parser and compared by equality; what is not plain is refused, never corrected (cites: ADR-0068, CODE-004)
- D-26 — There is no built-in allowlist: the list is written in `project.yaml`, with `api.anthropic.com:443` alone as the documented value, and an empty or absent one refuses (cites: ADR-0068)
- D-27 — The proxy connects to the address it has checked and refuses the name when any of its addresses is not public: a second lookup could answer otherwise (cites: ADR-0068)
- D-28 — A target that is not plain is logged without its text: a user part or a made-up name can hold a secret (cites: ADR-0068)
- D-29 — The core uses the kernel's own reader of live files, so the two agree on what alive means (cites: ADR-0006, CODE-004)
- D-30 — `core live` takes the project from the last import and does not read `project.yaml` again: one place decides which project a checkout belongs to (cites: ADR-0062, ADR-0009)
- D-31 — `live_runs` carries `company_id` and `project_id` in its unique key and its foreign key from its first migration (cites: ADR-0072, ADR-0036)
- D-32 — Unit tests prove the pure functions and the argument list; integration tests use the fake engine and a fake Podman; the real socket and the end of a real process tree are host tests; a real container is proved in the box by one script (cites: TST-004, TST-005, CODE-004)
- D-33 — The run folder, which holds the login copy, is in the user's runtime folder and not in `/tmp`: agents' sandboxes refuse to read the first, and hide in `/tmp` only the run folders that existed when they started. It is in memory, so a restart of the machine removes it when a dead kernel left it (cites: ADR-0068)

## Risks
- **Steps before S-3 is written.** The present recipe is applied to the box and the strict nested start is measured again with bubblewrap 0.13.1. If it needs more than `unmask=/proc/*`, that is a question to the user.
- **Podman was not run for this plan.** The options come from the request's spike and from Podman's documentation. To confirm on 4.9.3 in the box, by reading the state inside the container: `keep-id` with `--rootfs`, the delegation of `memory`, `pids` and `cpu`, `--read-only-tmpfs=false`, `--http-proxy=false`, an empty `CONTAINERS_CONF`, a file mount below a `tmpfs`, a root folder in `/run/user/<uid>`, and the out-of-memory mark. `CONTAINER_LIMITS` makes a limit that is not applied a refusal.
- **The memory default comes last.** It needs a working container, so S-4. The type check and `pnpm test:linux` are run in the container, and the peak plus a margin becomes the default by hand. Until then each container run needs `runner.memory_mb`.
- **S-3 alone gives no container run.** Its tests use a fake Podman and a fake proxy. The box proof and the paid acceptance run come after S-4.
- **`ps` in the macOS sandbox.** Seatbelt refuses `/bin/ps` (tried on 2026-12-23), so tests run by the loop on a Mac see no process table: the end of the tree is proved there by the host test only, and live files have `process_start: null`. Outside a sandbox, `fx` reads both.
- **A process that escapes the tree.** On macOS, one that starts and loses its parent between two readings of the table, in a group of its own, is not found. The engine's sandbox still holds it. On Linux the nested sandbox ends its commands with it.
- **Places are not a security limit.** A container that appears in Podman's list more than 3 seconds after its creation can take a place too many, once. A container left by a dead kernel of another checkout keeps its place until its own `--timeout` ends it.
- **Node is process 1 of the container.** It does not collect a process whose parent has ended, and each one counts among the 512. The nested sandbox collects those of the agent's commands. The box proof looks at the number at the end of a run.
- **`unknown` runs stay.** A live file with no start time, whose pid was reused, is kept until that process ends. It is counted as live and never blocks a run: places are counted from containers.
- **The files of REQ-057.** Its S-1 and S-4 change `claude-code-run.ts`, and S-4 here uses its `maskSecrets`. The build starts after its merge and compares the signatures first.
- **REQ-059 is not built.** S-5 follows its specified interfaces: `openCopy`, `CoreDatabase`, `MIGRATIONS`, `parseCheckoutList`, `parseCommandLine` and the tables `companies`, `projects` and `checkouts`. The build compares them with the code first. REQ-060 adds a migration too, so the number is chosen at build time.
- **Shared files.** S-1 to S-4 are a chain, so their common files are safe. S-5 shares none with them and can run at any time after S-2.
- **Test reach.** Counted from the imports, `claude-code-run.ts` is reached by 65 test files, `order.ts` by 20 and `request.ts` by 3. The green runs of S-1 and S-2 are slow. `fx check impacted` could not run here: the planning sandbox hides the main checkout's git folder.
- **One test of today changes with S-2.** `PROJECT_UNREADABLE` was tried on 2026-12-23 against the integration tests that run an agent: one fails, REQ-050/S-1/AC-4 in `packages/kernel/test/integration/engine/stop-hook-command.test.ts`, because its checkout has no `project.yaml`. S-2 gives it one; the test's own claim does not change.
- **The macOS test list.** A new integration test that runs an agent must be in `scripts/macos-integration-tests.txt`, outside the component. Adding cases to listed files, such as `run-agent.test.ts`, avoids it.
- **Time awake against the end of the login.** The token's end is a time of day. A machine that sleeps during a container run can pass it: the API then refuses and the run fails by itself.
- **What stays open.** Those of the request's threat model: a flaw of the Linux kernel, the access token readable by code that leaves the nested sandbox, and data sent to the one allowed host.
