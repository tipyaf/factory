---
format: 1
id: REQ-061
type: feature
title: Runner, a second way to start the engine, in a container, with limits for every run
wave: W3
components: [kernel, core]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Lot 3.3 of the [W3 plan](../../../docs/bootstrap/03-waves.md#w3--core), ruling R-A1-5. Today every agent run is a process of the machine that also holds the user's keys, held back by the engine's own sandbox alone. W4 brings secrets of value, and SEC-091 refuses them on a machine where agents run without a container. Two needs, of unequal age:
- A run has no time limit (P-49): `claude -p` hung twice for hours in REQ-048. This need exists today, with or without a container.
- A run needs a boundary that is not the engine's own: one container per run, with no network but one filtered way out.

## Scope
- The start of the engine becomes an interface with two ways, `direct` and `container`, chosen per agent in `project.yaml`. Absent means `direct`, and `direct` behaves as it does today.
- Limits for both ways: a wall-clock limit and an output limit, enforced by the kernel. For the container also memory, CPU, number of processes, size of the worktree, and a ceiling of runs at once. A stop at a limit stops one story, not the request.
- The container: one per run, rootless Podman, on Linux only, with the flags measured in the spike. The run's worktree is the only writable mount.
- A check of the nested engine sandbox inside the run's own container before the engine starts. A failure refuses the run.
- No network in the container. One Unix socket, in a folder mounted read only, leads to a proxy of the kernel that allows exact pairs of host and port and logs each request. A small relay inside the container links a loopback port to the socket, because the engine speaks to a proxy over TCP only.
- A run is stopped through Podman, by container name. Containers left by a dead kernel are removed at the next start of a run.
- The live state of runs: the kernel keeps one small file per live run; the core copies them to its database and removes the rows of dead runs.

## Out of scope
- `container` as the default, and any change of `.factory/project.yaml` that turns it on.
- The GitHub App, any secret loader, any host but the engine's API, the package registry included.
- The event stream and the API (REQ-060), the scheduler service that will call the core's cleanup (lot 3.5).
- Podman on macOS, a remote machine, a second engine.
- Automatic renewal of the engine's login (decision D4).
- A separate Linux user for the containers, gVisor or a virtual machine per run.

## Stories
- S-1 — Limit the time and output of every run, and stop one story only
- S-2 — Choose the way of starting per agent, refuse without fallback, keep a file per live run
- S-3 — Run the engine in one limited container, check the nested sandbox, stop it and remove leftovers
- S-4 — Give the container one way out through the kernel's proxy
- S-5 — Copy the live runs into the core's database and remove dead ones

## Notes
**Design step skipped**: this request changes no screen.

**Stories in mind** (the planner writes the list; five at most), in build order: (1) limits of time and output for every run, on today's code, with no dependency on the others; (2) the interface of the start, the setting per agent, the refusals, the file of a live run; (3) the container: argument list, root, mounts, login copy, resource limits, check of the nested sandbox, stop by name, leftovers; (4) the proxy and its socket; (5) in `packages/core`, the live state in the database. Only (5) needs lot 3.1 built. (3) and (4) are useful only together: until (4) lands, a container run has no way out and is refused.

Items this request cites: SEC-012, SEC-068, SEC-090, SEC-092, SEC-093, SEC-094, SEC-095

- SEC-090, SEC-095: story 3. SEC-092: story 4. SEC-093: story 1 (time, output) and story 3 (the rest); the cost caps exist (ADR-0066). SEC-094: the check of story 3, and a box proof that repeats the checks of SEC-089 in a container run.
- SEC-012, Runner path only: no engine argument, environment value or proxy log line holds a secret. SEC-068: the proxy's log is one line per request with fixed fields, no header, no body.

**Decisions** (accepted by the orchestrator on 2026-12-23, with its corrections)
- D1, the setting. `agents.<name>.runner: direct | container`. The engine module reads it: `runSandboxed` (`packages/kernel/src/engine/claude-code-run.ts`) already reads `project.yaml` and knows the agent, so no file of `src/loop` changes. The setting, the limits and the allowlist are read from the `project.yaml` of the main checkout (`input.root`), never from the run's worktree, where an agent can write. An unknown value, a misspelt key or agent name, or a `project.yaml` that cannot be read, refuses the run.
- D2, no fallback. `container` that cannot be given (not Linux, no root-owned Podman at its fixed path, nested check failed, proxy not listening, login too short, working folder that is the main checkout) is a refusal with its own code, before any paid call. Nothing turns it into `direct`. The gate's verifier works in the main checkout (`cli/commands/gate.ts:230`), so it stays `direct` in this lot: `agents.verifier.runner: container` is refused when the settings are read, with a code of its own and a message that gives this reason. Limit: while the verifier runs `direct`, SEC-091 still refuses new secrets of value on that machine. A contained verifier is an entry item of the lot that makes the container the default.
- D3, the root. No image and no download: a small folder made by the kernel for each run, with `/usr` and `/opt` of the machine mounted read only. They hold the engine, Node, pnpm, bubblewrap and socat. The home folder in the container is an empty `tmpfs`; the paths of the worktree and of the dependency folders are the same as outside, so the engine's rules do not change. `/etc` is never mounted as a whole. It holds exactly, read only: `/etc/ssl/certs/ca-certificates.crt`, `/etc/claude-code/managed-settings.json` (it gives the engine its `bwrapPath`), `/etc/ld.so.cache` and `/etc/nsswitch.conf` of the machine, and a `passwd` and a `group` written by the kernel with the user of the run. `/etc/factory-box` (it holds secrets) and `/var/lib/factory-ci` are never mounted. A command that the machine finds through `/etc/alternatives` is absent in the container; if a test suite needs one, the build adds its link by exact name.
- D4, the login. The container gets a copy of the login file without the refresh token, read only, in a home that disappears with the run. The run is refused when the access token ends before the time limit plus a margin, and also when the file has no end date that can be read. The message says what to do: renew the login by a `direct` run or by hand. The renewal happens outside any container: it uses the refresh token, which works once, and another host (`platform.claude.com`), which the allowlist does not hold. Limit: a run in a container can never renew the login, so near the end of a token, container runs wait for the renewal. An automatic renewal is an entry item of the lot that makes the container the default.
- D5, values. All are keys of one `runner:` block of `project.yaml`. Defaults: time 45 minutes (the longest of 2,552 recorded runs took 14.8 minutes), output 20 MB (the largest of 793 raw outputs on disk is 1.9 MB), 2 CPU, 512 processes, worktree 1 GB (one of this repository is 40 MB, dependencies not counted), 2 container runs at once. Memory has no default yet: the spike's 2 GB came from a start, not from work. The build measures the type check and `test:linux` of this repository in the container, where the `tmpfs` counts in the memory, and sets the default from this peak plus a margin; until then a container run with no memory value is refused. A configuration where the runs at once multiplied by the memory exceed the memory of the machine is refused. A run that finds the 2 places taken waits its turn, for the time limit of a run at most, and is then refused with its own code; nothing is paid while it waits. Two starts at the same moment are put in one order, so they never both stop. The scheduler runs one command at a time today (`scheduler.max_parallel: 1`).
- D5b, the clock of the time limit. It counts the time the machine is awake: the kernel adds up short ticks, and a tick that arrives late counts for a few seconds at most, whatever the system clock did. A Mac that sleeps for an hour does not end a run; the run has the same time left when the machine wakes, and it may still fail by itself because its connection was cut. For a container, Podman's own `--timeout` is only the net behind a dead kernel. The call `--version`, which also goes through `execute`, gets its own short limit (30 seconds).
- D6, a run stopped by a limit is recorded with its cost as far as it is known, then refused with its own code, which is also the reason in the run record: the coming scheduler can decide later on one retry. It is not retried by itself: a second hang would cost as much as the first. The stop writes no defect and stops this story only. `fx request run` goes on with the stories that do not depend on it, directly or not, still ends with an error, and its last lines and its JSON report name the stopped story and the stories not started because of it; a new `fx request run` resumes at the stopped step. Today the command stops at the first story that fails (`cli/commands/request.ts:51`): it changes for this stop alone.
- D7, no Stop hook in a container run. The hook of the red (`stopHookCommand`) needs the main checkout, which is not mounted. The same check already runs after the agent (`loop/red.ts:188`); the price is at most one more fix run.
- D8, live files in `.fx/live/` of the main checkout, which git ignores. Not in `.factory/state`: the importer of REQ-059 refuses a file it does not know there. A file holds the run's name, target, step, agent, way of starting, start time, time limit, and the kernel's process id with its start time. No end time: it would be wrong after a sleep (D5b), so a reader judges a run by its process, never by the clock. No prompt, no output.
- D9, the size of the worktree is measured while the run lives, and a run over the limit is stopped. It is not a hard quota: a rootless container has none on a mounted folder. One file is also limited in size by the container.
- D10, the allowlist is `api.anthropic.com:443` alone. SEC-092 also names the package registry, but the kernel already blocks it for agents (`REGISTRY_BLOCKED`, `engine/env.ts`); this request does not open it.
- D11, the exception. Podman's masks on `/proc` are lifted (`unmask=/proc/*`): without it the strict nested sandbox does not start. It is written in a proposed decision record of its own, as an exception to ADR-0068 section 5.2, which is not edited here.

**Probe** (2026-12-23, on `main` at `e960f1e6`, no paid run)
- One function starts the engine: `execute` (`claude-code-run.ts:85`). Every caller goes through `runAgent`.
- Only the context watch stops a run, by a signal to the process group, and only in mode `enforce`; the default is `measure`, where the engine shares the process group of `fx`. That is what lets a stop of the scheduler end the engine (`loop/schedule-run.ts:154`). The time limit must keep this: a run in a group of its own would survive the scheduler's stop.
- A fake login file with an access token and no refresh token, mode `0400`, is enough for Claude Code 2.1.307 on macOS, against a fake API: the token is sent, the file is unchanged. Without a refresh token the engine sends a token that is out of date; the API's 401 ends the run with exit 1. To check on Linux in the build.
- In the box, the access token ended on 2026-12-16 and the refresh token ends on 2027-01-12: the acceptance run needs a renewal before that date.
- Measured in the spike of the same day, in the box (Ubuntu 24.04, Podman 4.9.3): strict bubblewrap fails on `/proc` without `unmask=/proc/*` and starts with it; the engine then does not refuse to start, it exits 0 and each command fails, hence the check before the run. `--network none` refused every target tried; `slirp4netns`, Podman's rootless default there, did not. `--timeout`, `podman stop` and `podman kill` left no process; killing the `podman` client left the whole run alive. Start and stop take 175 ms. `podman inspect` does not show the unmask: a test reads `/proc/self/mountinfo` inside. A key in the environment is readable by the agent's commands.
- The spike's measures were made with bubblewrap 0.9.0, which the kernel refuses (below 0.12.0). The box has its present recipe, with 0.13.1, since 2026-12-23. The strict nested start is measured again with it before story 3 is built; if 0.13.1 needs more than `unmask=/proc/*`, that is a question, not one more exception.
- Podman's defaults to switch off by an explicit argument, each confirmed on 4.9.3 in the build: the container's output written to the machine's journal ([log driver](https://raw.githubusercontent.com/containers/podman/v4.9.3/docs/source/markdown/options/log-driver.md)), writable `tmpfs` folders added by `--read-only` ([podman run](https://docs.podman.io/en/v4.9.3/markdown/podman-run.1.html)), and the host's proxy variables copied into the container (not checked in the documentation).

**Prior art** (read on 2026-12-23; "second-hand" marks a source that is not the vendor's)
- Anthropic's [secure deployment guide](https://code.claude.com/docs/en/agent-sdk/secure-deployment) describes this same design: a container with `--network none` and a mounted proxy socket. It says what stays open: data sent to any allowed host, and a kernel shared with the host. Its stronger options are gVisor, a virtual machine, and a proxy that adds the login itself, so that the container holds none.
- The engine's own sandbox covers the agent's commands only; the file tools and hooks run outside it ([sandbox reference](https://code.claude.com/docs/en/sandbox-reference)). [sandbox-runtime](https://github.com/anthropic-experimental/sandbox-runtime) names domain fronting as possible and `enableWeakerNestedSandbox` as a strong weakening.
- Data leaves through the allowed host: an injected prompt sent files to the Anthropic Files API with the attacker's key ([The Register](https://www.theregister.com/security/2026/01/15/anthropics-files-api-exfiltration-risk-resurfaces-in-cowork/5202464), second-hand).
- Allowlists fail open or compare badly: an empty list that was not enforced ([CVE-2025-66479](https://github.com/anthropics/sandbox-runtime/security/advisories/GHSA-9gqj-5w7c-vx47)); a name with a null byte that passed a suffix test ([write-up](https://oddguan.com/blog/second-time-same-sandbox-anthropic-claude-code-network-allowlist-bypass-data-exfiltration/), second-hand). Hence an exact comparison after a strict parse, and an empty list that refuses the run.
- Escapes: the runc flaws of November 2025 use masked paths and `/proc` ([CVE-2025-31133](https://github.com/opencontainers/runc/security/advisories/GHSA-9493-h29p-rfm2), which says crun may have similar issues); the box uses crun, and no crun advisory for them was found, which proves nothing. A Podman flaw drops the sandbox for an image with a given annotation ([CVE-2026-94603](https://cve.day/CVE-2026-94603), second-hand): this lot uses no image. A kernel flaw helps an escape until 6.8.0-117 ([Ubuntu](https://ubuntu.com/blog/copy-fail-vulnerability-fixes-available)); the box has 6.8.0-155.
- Work done in a mounted folder runs later on the host, git hooks above all, and `git diff` does not show them ([Docker Sandboxes](https://docs.docker.com/ai/sandboxes/security/)).
- Login: the refresh token works once ([environment variables](https://code.claude.com/docs/en/env-vars)), and the renewal goes to `platform.claude.com` ([network](https://code.claude.com/docs/en/network-config)). Users report that sessions sharing one login file are signed out ([issue 27933](https://github.com/anthropics/claude-code/issues/27933), no official cause). `claude setup-token` gives a one-year token ([authentication](https://code.claude.com/docs/en/authentication)): simpler, but a longer loss if it leaks, so not chosen here.
- Nothing was found on: `unmask=/proc/*` for a user without capability, `--rootfs` with `--read-only` (the spike measured both), a quota on a mounted folder for a rootless container.

**Threat model**
Protected: the user's keys, tokens and files; the core and its database; the main checkout; other runs; the refresh token of the engine's login; the network around the machine.
Attacker: an agent that follows a hostile instruction, and code it writes and runs. Not an attacker: the user, and a process of the same user outside any sandbox.
Three layers. The nested engine sandbox holds the agent's commands: no network, no home, no Unix socket. The container holds the engine itself and whatever leaves the nested sandbox. The kernel's checks hold what the run leaves in the worktree.
Not protected: a flaw in the Linux kernel. The processes of the container are the user `dev` of the machine, the owner of the core, so an escape gives that user; the box, a virtual machine without the user's files, is the layer behind. The access token, valid for some hours, is readable by the engine process (R-3 of ADR-0068), so by code that leaves the nested sandbox. Such code can also send data to the one allowed host, with this token or with another account's key: the proxy sees a host, not a content.

| Threat | Answer, each needs a criterion with its canary |
|---|---|
| `container` cannot start and the run falls back to `direct` | D2: refusal, and the engine is not started |
| An agent writes `runner: direct`, a wider limit or another host in the `project.yaml` of its worktree | D1: only the main checkout's file is read; canary: such a worktree changes nothing |
| The verifier is set to `container` and runs outside it without a word | D2: refused when the settings are read, with the reason |
| The nested sandbox is broken and nothing says so | checked in the run's own container before the engine; refusal |
| The proxy socket used as a tunnel to another host | only `CONNECT`, only an exact host and port; every other method is refused and logged |
| A host allowed by its suffix, other case, final dot, user part | exact comparison after one strict parse; a form that is not plain is refused, never corrected |
| An empty or unreadable allowlist read as "allow all" | refusal of the run; nothing is allowed by default |
| An address given as an IP, or a private address behind the allowed name | an IP literal is refused; the proxy resolves the name itself and refuses a private, loopback or link-local address |
| DNS as a way out | no network and no resolver in the container; the proxy resolves only a name it allows |
| A redirect to another host | the proxy follows nothing; the new host is a new request, refused |
| Another host reached inside an allowed tunnel | stated limit: the proxy does not open TLS. The nested sandbox hides `/run/factory` from the agent's commands, so they do not reach the socket; canary in the box, with the control that the same connection works outside the nested sandbox |
| A symbolic link in the mounted worktree | in the container it leads to the container's files; the worktree's own path is refused when a part of it is a link. After the run the kernel's present checks apply, as in `direct` |
| A secret of the machine under `/etc` or `/var/lib` | D3: files listed by exact path; canary: a read of `/etc/factory-box` in the container fails, with the control that the folder exists on the machine |
| Git hooks, configuration or a `.git` file written in the worktree and used later on the host | `.git` and the other protected paths mounted read only, and refused when one is reached through a link, because Podman would mount the link's target; the kernel's git arguments and checks (`gitSafetyArgs`, `worktreeGitProblems`, `nestedRepoProblems`) after each run |
| A run that outlives its limit, or its kernel | the kernel stops it by name and checks that nothing is left; Podman's own `--timeout`, a little longer, holds when the kernel is dead; leftovers are removed at the next start |
| A stop that removes another project's container | the name and a label carry the checkout; only a container whose kernel process is dead is removed |
| A log that holds a secret | no container log on the machine; proxy lines have fixed fields; the login copy is `0600`, in the user's private runtime folder that every agent's sandbox refuses to read, deleted after the run |
| A login that ends during the run, or whose end is unknown | D4: refused before the run, with what to do |
| Container runs that together exhaust the memory of the machine | D5: the configuration is refused; a third run at once waits its turn; canary: two starts at once with one place left, exactly one goes on and the other starts after it |
| A run ended only because the machine slept | D5b: time awake is counted; canary with a clock that jumps by an hour |
| A dead run shown as alive, or a live one deleted | process id and its start time, not the id alone |

**Tests.** Without Podman: the argument list as a whole, the setting, the refusals, the login copy, the limits with a fake engine, the proxy's decisions in process, and the live files. The proxy's server works over in-memory streams, and the container's wiring over a fake Podman. Host tests, few and grouped in one file: the real socket, and the end of every process of a `direct` run at the limit. In the box only, one script for all: container start, nested check, the checks of SEC-089 with a fake API (no paid run), stop, leftovers, `mountinfo`. The build runs it by hand and records its output, as for `box/tests/sandbox-proof.sh`.

**Acceptance of the lot**: a real, small story runs in the container from red to landed, in the box, with test author, developer and reviewer set to `container` in the box's clone only. It is a paid step of the build, not a story. It needs a renewed login there.

**Interfaces of REQ-059 that story 5 relies on** ([architecture](../REQ-059/architecture.md), specified and not built: the build compares this list with the code first): `openCopy`, `CoreDatabase`, `MIGRATIONS` and `migrationProblems`, `parseCheckoutList` and `checkouts.yaml`, `parseProject`, `parseCommandLine`, the tables `companies`, `projects` and `checkouts`, the problem `DATABASE_FAILED`, the lint rules of the package. Story 5 adds one migration, with the next free number: REQ-060 adds one too. The table of live runs carries `company_id` and `project_id` from this migration, and its unique keys hold both (UN-34, ADR-0072 proposed). The kernel does not import the core: the core reads the kernel's live files, as it reads its records.

**Files shared with other lots.** REQ-057 changes `packages/kernel/src/engine/claude-code-run.ts` (its S-1 and S-4): the build starts after it is merged. `src/loop` does not change; `cli/commands/request.ts` changes for D6.
