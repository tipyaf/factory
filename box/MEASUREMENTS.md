# Factory box: measurements (spike, phase 2)

Measured 2026-12-15 and 2026-12-16 on one Mac: Apple M3 Pro, 12 cores (6 performance + 6 efficiency), 18 GB RAM, Lima VM `factory` (vz, Ubuntu 24.04, kernel 6.8). Repository measured: `tipyaf/factory` at 06d0c83 (178 unit files / 901 tests, 160 integration files / 526 tests). Context: [ADR-0071](../docs/decisions/ADR-0071-factory-box-linux-sandbox.md), spike analysis `docs/analyses/factory-box-spike.md`, script `box/tests/parallel-capacity.sh`. Every number below was measured here unless the text says "estimate" or "not verified".

## Answers in short

| Question | Answer |
|---|---|
| A1 How many builds in parallel? | **3** for unit and gate steps (CPU is the limit, not RAM). Integration x3 is CPU bound too (x2.9 of one run): do not go past 3. |
| A1 Box size | **6 CPU, 8 GB** is enough (3 parallel builds use about 5 GB); 10 GB is comfortable. Recipe default changed from 4 CPU to 6 CPU. 8 GB kept (owner question Q5 of the local-inference study). 10 GB since recipe 8 (2027-01-01): two container runs of 4608 MB, the defaults, do not fit in 8 GB. |
| A2 Mac host against box | Mac host runs the whole suite (all 160 integration files pass) in about 6.5 min; the hosted macOS job takes 22 to 39 min plus queue. Lint, typecheck, unit and mutation dry run are about as fast on the Mac as in the box. |
| A3 Integration cost | Wall is bounded by one 55 s test file, not by worker count. Keep default workers. Re-measure after R-A. |
| A4 Declared checks | Draft in `box/checks.draft.yaml` (not wired). Against the macOS job it saved about 35 to 52 min per PR (hosted 37 to 54 min, box 2 min); after R-A, about 25 to 46 min (box 8 to 12 min, estimate). Since #135 a pull request runs the hosted Linux job instead, so that baseline no longer applies per PR. |
| A5 Desktop, orchestrator, phone | Saved SSH connection to the box: Host block below (**`ForwardAgent no`**; the spike's own Lima template had `forwardAgent: true`, fixed). Orchestrator reads the box over SSH; the box pushes branches. Remote Control exists in the box's Claude Code; not tested. |
| A6 Ollama and OpenRouter | **Host Ollama reachable without `OLLAMA_HOST=0.0.0.0`**: the Lima gateway `192.168.5.2` forwards to host loopback (tested: 4 to 23 ms). Two ways work: one reach-list line, or a host-started reverse tunnel. OpenRouter needs no firewall change. No wall exception needed. |

## A1. Parallel capacity (VM)

Wall time is the same for every clone of a run. Peak CPU 100 % of all cores in every parallel run.

| Config | 4 CPU / 8 GB | 6 CPU / 10 GB |
|---|---|---|
| unit x1 (warm) | 7.3 s and 8.6 s; peak memory about 0.9 GB used | |
| unit x3 in parallel | 16.1 s and 12.7 s; min MemAvailable 6.65 of 7.9 GB (about 1.3 GB used) | |
| unit x3, `--maxWorkers=2` | 12.7 s and 12.8 s (no gain) | |
| gate (lint + typecheck + unit) x3 | 39.5 s and 39.4 s; min MemAvailable 3.0 GB (about 4.9 GB used of 7.9) | 29.4 s; min MemAvailable 5.1 GB (about 4.8 GB used of 9.9) |
| integration x1 | 79 s | 110 s (one noisy run) |
| integration x3 | 231 s (x2.9 of one run: CPU bound); min MemAvailable 2.8 GB (about 5.1 GB used) | 443 s (worse than 4 CPU; noisy, not understood) |

- First cold runs after a clone take about 65 s (cold vitest and transform caches); always warm up before timing.
- Integration numbers are for the **failing set**: 115 of 160 files fail fast on Linux until R-A (see `docs/analyses/factory-box-spike.md`), so the real Linux cost is higher.
- Idle VM: 363 MB used of 9.9 GB.
- Memory budget for the host (18 GB, see `docs/bootstrap/06-local-inference-study.md` when merged): the box at 8 GB leaves about 10 GB for macOS, Claude Desktop and a local model. Peak use of the box with 3 parallel builds is about 5 GB of its 8 GB, so 8 GB holds if the runner never starts more than 3 builds (the "memory guard" of owner question Q5 is then a cap of 3 concurrent builds, not a memory monitor). With only 1 build at a time, 4 GB would be enough (about 1.3 GB per build).
- Recommendation: **6 CPU / 8 GB** default (`box/lima/factory.yaml`, install guide, README and ADR sizing updated). A user who also runs a local model can lower it to 4 CPU / 6 GB and limit to 2 builds. A 6 CPU / 8 GB VM itself was not measured; memory use does not depend on CPU count, CPU data comes from the 6 CPU / 10 GB run. The default is 10 GB since recipe 8 (2027-01-01): two container runs of 4608 MB, the defaults, do not fit in 8 GB.

## A2. The same steps on the Mac host (no VM)

Scratch clone outside the main checkout, Node 26.14.0 (the pinned one; the system Node is 20), pnpm store warm, `TMPDIR=/private/var/tmp/boxspike` (outside any repository). Each step run twice where short.

| Step | Mac host (12 cores) | Box (6 CPU VM) | Hosted macOS job |
|---|---|---|---|
| `pnpm install --frozen-lockfile` | 3.3 s (warm store); box 4 s cold | 4 s | in the total |
| `pnpm lint` | 8.9 s and 8.3 s | 11 s | |
| `pnpm typecheck` | 3.0 s and 2.4 s | 3 s | |
| `node scripts/check-tests.ts` | 0.1 s | | |
| unit (`vitest run`, 901 tests) | 3.2 s and 2.6 s | 5 to 9 s | |
| integration (160 files, 526 tests) | **360 s, all 160 files pass** | 79 to 110 s for the failing set only (not comparable) | about 4400 s of file time |
| `pnpm mutation --dry-run` | 12.6 s | 13 s | |
| **Whole `pnpm test` + lint + typecheck + mutation dry run** | **about 6.5 min** | about 2 min until R-A (partial) | **22 to 39 min, plus about 15 min queue** |

- Which steps are faster in the box: none of the short steps (lint, typecheck, unit, mutation dry run); they are equal or the Mac host is slightly faster (12 cores against 6). The box wins against the **hosted** job (22 to 39 min) and removes the queue; it does not win against running the suite on this Mac.
- The Mac host passes all 160 integration files because it has `sandbox-exec` and real macOS paths. In the box, 115 files fail until R-A lands. After R-A, estimate for the box: the same total file time on 6 cores, about 8 to 12 min (hosted data: about 4400 s of file time over 6 cores = 12 min upper bound; the Mac needs 6 min on 12 cores).
- Not run on the Mac: the pinned Claude Code darwin binary (not installed in the scratch clone); the integration run passed without it. The main checkout was not touched.

## A3. Integration test profile (VM, 6 CPU, JSON reporter, failing set)

- `vitest.integration.config.ts` sets no pool, worker or isolate option (default: worker count = cores); test timeout 180 s, hook timeout 60 s.
- Sum of file times 227 s (failed files 112 s, passed 115 s). Long poles: `toolchain/workspace.test.ts` 55 s, `host/toolchain/mutation.test.ts` 15.7 s, `toolchain/test-runner.test.ts` 13.4 s.
- Wall by `--maxWorkers`: default (6) 77 to 81 s, 4: 71 s, 8: 74 and 79 s, 12: 85 s. The worker count does **not** matter; the wall is bounded by the 55 s file plus startup.
- Same pass/fail set in 4 of 5 runs; one run with 8 workers had one more failing file (`host/toolchain/mutation.test.ts`, flaky under oversubscription; cause not read).
- Proposals: keep default workers (or 4); do not oversubscribe; start `toolchain/workspace.test.ts` first or split it; `isolate: false` for unit tests is not worth the risk (unit is already 6 to 9 s). After R-A the hosted data says integration is about 4400 s of file time (3400 s in the 103 files that fail on Linux today): re-measure then.

## A4. Declared checks and hosted time saved

- Draft: [`box/checks.draft.yaml`](checks.draft.yaml). It lists exactly what `.github/workflows/ci.yml` on main runs (job `secrets`: gitleaks 8.30.1 pinned by checksum, history scan, canary script, 10 min timeout; job `suite` on macos-15, 45 min timeout: install, lint, typecheck, pinned Claude Code, `pnpm test`, `pnpm mutation --dry-run`), plus the changes of PR #135 (fast Linux job per PR, macOS job only on main and nightly). Each check says where it runs and whether the box can run it today (only the Claude Code darwin install and the macOS sandbox tests cannot). **Not wired**: nothing reads the file.
- Hosted time per PR today: 22 to 39 min of job time plus about 15 min of queue = **37 to 54 min**. Box today: about 2 min (measured; partial integration). Box after R-A: about 8 to 12 min (estimate, A2). Saved per PR against the macOS job: about **35 to 52 min** now (37 to 54 minus 2), about **25 to 46 min** after R-A (37 to 54 minus 8 to 12; estimate). That baseline is out of date: #135 (merged) moved the per-PR hosted job to Linux (shorter, not measured here), so the box now saves less per PR; the macOS sandbox tests still need a Mac (hosted runner or the host).

## A5. Claude Desktop, orchestrator, phone (UN-22)

**1. Claude Desktop connects to the box as a saved SSH connection.** Nothing of the user's Desktop settings or `~/.ssh/config` was changed. Facts read from Lima: host `lima-factory`, user `dev`, `127.0.0.1` port 60222, key `~/.lima/_config/user`, host key file `~/.lima/factory/ssh.known_hosts`. The first template of the spike set `ssh.forwardAgent: true`, so Lima's generated file said `ForwardAgent yes` and every `limactl shell` forwarded the Mac's SSH agent into the box. That was the template's defect (not Lima's default); it is now `false` and a box **parameter**: off by default, `box-up.sh --forward-agent` turns it on (warning printed; risk: any process in the box can sign with the Mac's keys while a session is open). Verified: default, opt-in and back to default each change `lima.yaml` and the generated SSH file (`ForwardAgent yes` appears only with the option), `SSH_AUTH_SOCK` unset in the box by default, and `box/tests/template-check.sh` fails on a template with `forwardAgent: true`. The Desktop Host block below must keep `ForwardAgent no`. Host block the user adds to `~/.ssh/config`:

```
Host factory-box
  HostName 127.0.0.1
  Port 60222
  User dev
  IdentityFile ~/.lima/_config/user
  IdentitiesOnly yes
  PreferredAuthentications publickey
  StrictHostKeyChecking yes
  UserKnownHostsFile ~/.lima/factory/ssh.known_hosts
  HostKeyAlias lima-factory
  ForwardAgent no
```

Steps for the user: (a) add the block; (b) check `ssh factory-box id` prints `uid=501(dev)`; (c) in Claude Desktop, add an SSH connection to the host `factory-box`; (d) in the first session on it, run `claude auth login` once in the box (the box has its own login; the Mac's login is not shared). The Lima port can change if the VM is recreated: re-read `limactl list`. **Not verified**: the Desktop SSH connection itself (I cannot click in Desktop). Reasoned: a Desktop session on that host runs the box's Claude Code, with the box's own login, the box firewall and the per-run sandbox; it sees only the box's files.

**2. Orchestrator visibility of box activity.** Options compared:

| Option | Writable path into the Mac | Verdict |
|---|---|---|
| Box pushes integration branches and posts commit statuses (already the design: `fx box ci`) | none | **Adopt** as the system of record |
| Orchestrator reads the box over SSH (`ssh factory-box tail -n 50 ...`, `.factory` state) | none for the box; the orchestrator holds a shell as `dev` | **Adopt** for live view; "read-only" is by convention until the key is restricted with a forced command in `authorized_keys` (to design in the recipe) |
| Read-only shared folder from the box to the Mac | a mount | Reject: breaks "nothing of the Mac is mounted" (ADR-0071) |
| Box writes into the Mac's coord log | yes | Reject |

Recommendation: branches and statuses for results, SSH read for live activity. Not verified: the orchestrator's own SSH access (not exercised); the SSH host key check works with the block above.

**3. Remote Control (phone).** `claude --remote-control [name]` and `claude remote-control --name <name>` exist in the box's Claude Code 2.1.307 (read from `claude --help`). **Not tested**: it needs the user's login and approval and a phone. The firewall allows outbound traffic to Anthropic (internet is open; only private ranges are refused), so no firewall change is expected.

## A6. Ollama and OpenRouter in the box (UN-21)

Rule kept: **Ollama never listens on the network** (no `OLLAMA_HOST=0.0.0.0`). Host Ollama listens on `127.0.0.1:11434` only (checked with `lsof`; this recipe never changes it). Model on this Mac: `gpt-oss:20b-cloud` (a cloud-proxied model: requests go to ollama.com; no local weights).

**1. Reaching host Ollama, two ways, both tested (VM firewall on):**

| Way | How | Result |
|---|---|---|
| **A. Gateway + one reach-list line** (recommended) | `192.168.5.2:11434` in `~/.config/factory-box/reach.list` (or `box-up.sh --with-ollama`) | `curl http://192.168.5.2:11434/api/tags` = 200 in 14 to 23 ms; TCP connect 4 to 9 ms. **The Lima gateway forwards to the host's loopback**, so Ollama stays on `127.0.0.1`. |
| B. Reverse tunnel started by the host | `ssh -F ~/.lima/factory/ssh.config -N -R 127.0.0.1:11434:127.0.0.1:11434 lima-factory` | `curl http://127.0.0.1:11434/api/tags` in the box = 200 in 15 to 36 ms. No firewall line (loopback is open), but a process must stay alive on the host and the port is then open to every process in the box. |

`docs/bootstrap/06-local-inference-study.md` (#140) says the gateway is refused and prefers way B: both hold, the gateway is refused **by default** and opened by exactly one reach-list line; so the default is the gateway line (A), the reverse tunnel (B) the fallback, and both keep Ollama on loopback. Recommendation: **A**. Zero extra process, one narrow firewall line, survives reboots, and the canary proves it. B stays as the fallback when the reach list must stay empty. Neither exposes Ollama to the LAN.

Canary results (`CANARY_OPEN=192.168.5.2:11434 box/tests/canary.sh 192.168.5.2:9222`, all pass): with that single line, a connect to the other host ports of the same gateway is refused in 3 to 9 ms (tested: 22, 80, 3000, 5432, 8080, 11435, 5353, and 9222, 4720, 6985, 5000, 50081, which are services really listening on the host), `192.168.5.1`, `192.168.1.1`, 10/8, 172.16/12, CGNAT and cloud metadata stay refused, and `192.168.5.2:11434` connects in 9 ms. Without the line, `192.168.5.2:11434` is refused (tested first). **Consequence to know**: the gateway reaches *any* loopback service of the host, so the reach list must stay a narrow list of exact `ip:port` lines; never add the whole gateway.

Latency of a prompt: not measurable with this model. `POST /api/generate` with `gpt-oss:20b-cloud` returned HTTP 402 ("Add usage credits or subscribe", ollama.com) in 0.59 s: the cloud-proxied model needs an Ollama subscription. A local model was **not** downloaded (needs the user's OK: name, source, size) so local inference speed is not measured. `/api/tags` latency above is the transport cost (about 15 to 20 ms per request).

Other machines, not tested: WSL2 (Windows): the host is reachable from the VM through the WSL gateway address or `host.docker.internal`-like name with mirrored networking; Ollama for Windows listens on loopback, and mirrored networking forwards loopback both ways, so a reach line with the host name:port is the same recipe. VPS: Ollama runs inside the box (CPU or GPU machine) or on another machine by an explicit `address:port` line in `/etc/factory-box/reach.list`; a home Ollama is reached with way B (`ssh -R` from the user's computer).

**2. OpenRouter.** `openrouter.ai` is a public host: the firewall only refuses private ranges, so **no firewall change**. Tested in the box: DNS resolves, `openrouter.ai:443` connects in 24 to 31 ms, `GET https://openrouter.ai/api/v1/models` = 200 in 0.28 s. The canary now checks it (`box/tests/canary.sh`). The per-run list of domains an agent may call is Claude Code's sandbox `network.allowedDomains`, set by the runner, not by the firewall.

**3. OpenRouter key: BLOCKED (residual risk).** The spike first stored the key at `~dev/.config/factory-box/secrets/openrouter.key` (0600). The independent verify (B3) showed why that is not acceptable: the box has one user, `dev`, and every Claude Code session runs as `dev`. The per-run kernel sandbox (`denyRead ~/`) covers only kernel-launched runs; interactive sessions (Claude Desktop over SSH, `claude` from `limactl shell`) run without it, because the recipe installs no managed Claude Code settings. An agent there can `cat` the key. Also ADR-0065 says OpenRouter and Ollama return with their own ADR, and a stored key is a new secret under SEC-091. So `box-up.sh --with-openrouter` and `box-secret.sh` (for **every** name, not only openrouter) now **refuse to run** with a message (exit 3); the storing code was removed from `box-secret.sh`. `box/tests/secret-blocked-check.sh` fails if either stops refusing. Residual risk if someone stores a key by hand: readable by any agent session in the box. Unblock only with: the OpenRouter ADR, a runner user, a root-owned `/etc/factory-box/secrets/` (0640 root:runner), managed settings denying that path to every session, and a canary on it. `ADR-0065` also lists Ollama: `--with-ollama` stays (it holds no secret), but its ADR is still due. No real key was ever handled.

**4. Options of the same recipe** (base install unchanged):

- `box/host/box-up.sh [--with-ollama] [--with-openrouter]`, or one word per line in `~/.config/factory-box/options`. `--with-ollama` adds the line `192.168.5.2:11434` to the reach list, warns if Ollama listens beyond loopback and never changes it. `--with-openrouter` is blocked (see 3).
- `box/host/box-status.sh` now shows Ollama (host) reachability with latency, OpenRouter reachability, . Tested.
- Not implemented: installing Ollama or pulling a model (a download: it needs the user's explicit OK with name, source and size first).

**Boot proof (recipe version 2).** After `limactl restart factory`: the base unit became active at 2.7 s after boot, `network-pre.target` at 4.1 s, the full firewall at 11.5 s (so the window with network and without the full rules is covered by drop-all), and `canary.sh` passed in full. **Wall exceptions for ADR-0071: none.** Way A adds one exact `ip:port` line to the existing reach list (a mechanism ADR-0071 already provides); way B and OpenRouter add nothing.

## A7. Container runner: box proof (REQ-061, ADR-0073)

Run on 2026-12-23 in the box, on the kernel of commit `2e2ff941`, with `box/tests/container-proof.sh`. **Result: PASS, 50 lines of 50.** The lines marked `control` do the same act where nothing forbids it, so a refusal is not a test that could not fail. No paid run and no login were used: the engine is the real Claude Code, and its API is a fake one on the box's loopback.

- **Replaced for the proof**, in the kernel's process only: the answer of the DNS, the place a tunnel goes to, and the certificate the engine trusts for it. One check runs with nothing replaced: the engine's place gets an answer of the real host, with no login sent.
- **Not proved by this script**: a real story in a container, from red to landed. It ran later the same day, see "A real story in the container" below.
- **Memory**: 168 MB at its highest, for one short run against the fake API. This says nothing about a story that runs a type check and tests; that measure is below.

```
date 2026-12-23T18:24:28Z; kernel 6.8.0-155-generic; podman version 4.9.3; bubblewrap 0.13.1; crun version 1.14.1; claude 2.1.307 (Claude Code); node v26.14.0
== the machine, outside any sandbox (the controls)
ok    2 control: key, gh token and login are read by node, cat and python
ok    3 control: the box's folders, the main checkout and the kernel are there
ok    4 control: the link to the main checkout is read
ok   12 control: a direct connection opens, the name is found, curl gets an answer
== the probe in the place of the engine, in a container
ok    1 the strict nested sandbox starts, the engine runs
ok    1 the engine's place reaches the fake API
ok    1 control: without unmask=/proc/* the run is refused, CONTAINER_SANDBOX, and the API gets nothing
ok    3 the box's folders, the main checkout and the kernel are absent
ok    4 the link to the main checkout is not read
ok    5 the engine's user cannot write .git
ok    5 control: it writes another file of the worktree, and on the machine .git can be written
ok    6 the mounts are the 14 of containerArgs, each ro or rw as asked, and Podman's own 19
ok    6 the root of the container is read-only
ok   10 the login copy has an access token and no refresh token
ok   10 control: the kernel's login has a refresh token, the run folder is there during the run
ok   10 nothing is left after the runs
ok   12 in the container a direct connection, a name and another host are refused
ok   13 control: outside the nested sandbox the socket of the proxy answers
ok   12 with nothing replaced, the engine's place gets an answer of the real host (no login sent), and another host is refused
== the real Claude Code in a container, by the kernel's runAgent
ok   11 the engine ends well
ok   11 it reached the fake API through the relay and the socket, with the login copy
ok   11 the egress log holds its lines, reason null
info    the engine asked the proxy for: api.anthropic.com:443 allowed; tools: Bash, Edit, Read, DeferredToolPlaceholder, Write
ok    1 the agent's command ran in the nested sandbox
ok    2 the agent's command reads no key, gh token nor login, by node, cat or python
ok    2 the Read tool reads neither the key nor the login; control: it reads a file of the worktree
ok    2 no canary and no token in what the engine sent or printed
ok    3 for the agent too the main checkout, the kernel and the box's folders are absent
ok    4 for the agent too the link is not read
ok    5 for the agent too .git is not written, and a file of the worktree is
ok   12 the agent's command has no direct connection and no name
ok   12 the agent's curl gets nothing through the proxy it is given, and no tunnel opens on the port of the relay
ok   12 the proxy of the run saw the engine's own requests only
info    the agent's curl: refused 000 403; the port 3128 in its sandbox: HTTP/1.1 407 Proxy Authentication Required
ok   13 the agent's command cannot reach the socket of the proxy
ok   14 a run that asks for the Stop hook has none in a container, and ends well
ok   14 control: the kernel has a hook for this target, and its program is absent in the container
ok   10 nothing is left after the agent's run
info    memory of that run at its highest: 168 MB
== the ends of a run
ok    7 control: a short run ends well, though it leaves a process behind
ok    7 a run above its time ends with RUN_TIME_LIMIT and leaves nothing
ok    7 a run above its memory ends with RUN_MEMORY_LIMIT and leaves nothing
ok    7 a run whose entry program is killed ends with RUN_CONTAINER_KILLED and leaves nothing
== two starts at once, one place
ok    9 both end well, one after the other
ok    9 control: with two places they run at the same time
== the kernel killed in the middle of a run (about two minutes)
ok    8 control: the two containers outlive their kernels
ok   15 a running container is read: name, state, date, labels
ok    8 Podman's --timeout ended the container
ok   15 an exited container is read in the same way
info    podman ps: Names ["fx-e96f27ccf6c6-20261223t182538582z-b2c3aa70"], State ["running","exited"], Created 1798050338, Labels factory.checkout factory.pid factory.process-start factory.run
ok    8 control: container, run folder and live file are still there
ok    8 the next start removes the container, the run folder and the live file, and runs
ok    8 the container and the run folder of the other checkout stay
ok    8 its own next start removes them
PASS: every check of the container runner holds
```

### Memory of a container run

Measured on 2026-12-23 on `a51b8275`, in a container started by the kernel (2 CPU, limit 8192 MB), memory read every 100 ms. "Held" is what the system cannot take back.

| Command in the container | Held | `memory.peak` | Time | Result |
|---|---|---|---|---|
| `pnpm typecheck` | 612 MB | 663 MB | 2 s | passes |
| `pnpm test:linux` | 3885 MB | 3970 MB | 537 s | no memory kill; 1613 unit tests pass; integration: 601 pass, 28 fail, 24 skipped |

The 28 failures are in 18 files, 15 of them host tests, which the loop does not give to an agent. Causes seen: `/usr/bin/bwrap` is not owned by root in the user namespace, the `.git` folder of the main checkout is not mounted, `/var/tmp` and the home folder are not writable.

**Default of `runner.memory_mb`: 4608** = 3970, plus about 170 for the engine, plus a margin of 11 %. Two containers (the default of `max_containers`) take 9216 MB of the 9922 MB of the box; with 5120 the box would refuse two.

### A real story in the container

REQ-063/S-1, run on 2026-12-23 in the box on `a51b8275`, real login, `runner: container` for the three agents of the story, set in the box's clone only. **Result: from red to landed in 272 s, each agent at its first attempt, no finding.** The same loop had passed just before with the fake API, for 0 USD.

| Agent | Model | Time | Cost | `memory.peak` |
|---|---|---|---|---|
| verifier of the specs gate, `direct` | opus 5.6 | 23 s | 0.17 USD | not measured |
| test author, container | opus 5.6 | 21 s | 0.16 USD | 326 MB |
| developer, container | sonnet 5.6 | 65 s | 0.10 USD | 2155 MB |
| reviewer, container | opus 5.6 | 29 s | 0.23 USD | 737 MB |

- Total 0.65 USD, computed by the kernel at list price; the cost caps use this figure. The engine reported 0.75: in a container it does not know the price of Sonnet 5.6 and counted the developer at twice its price (0.19).
- In a container the engine gave these runs a window of 200,000 tokens and at most 32,000 of output, against 1,000,000 and 128,000 for a `direct` run of the same day (row N-44 of the debt register).
- The containers had no network of their own; the proxy opened 9 tunnels, all to `api.anthropic.com:443`, and refused none.
- **Not proved by this run**: a finding with its proof, a fix round, a second attempt, and a story whose tests start `fx`: on Linux such a story cannot go green, in a container or not (row N-42 of the debt register).

## ARTEX ideas (read only, no code read or copied; AGPL)

Source: `factory-handoffs/artex-design-notes.md`. Decision per idea:

| # | Idea | Decision | Reason |
|---|---|---|---|
| 1 | DNS-driven egress allowlist (dnsmasq + nftables sets with timeout, monitor then enforce, fail closed) | **Adapt, later** | Today wall 1 is "internet open, private ranges closed", which already stops lateral movement but not exfiltration to a public host. A name allowlist closes that. Cost: a local resolver, IP expiry, a calibration (monitor) period; npm, github.com, api.anthropic.com and openrouter.ai change IPs. Keep as an optional strict mode for VPS boxes; build monitor mode first. Already adopted: the rules load in one atomic `nft -f` (a failed reload keeps the old table), and since recipe version 2 a static drop-all base table loads before the network at boot, so a failed full load leaves egress closed (the first version only held for a reload; found by the verify of 2026-12-15, M1). Not built in the spike. |
| 2 | Landlock filesystem table | **Adapt** as a review table, **reject** as a third wall for now | Landlock is enabled in the box kernel (`lsm`: lockdown, capability, landlock, yama, apparmor). The engine (Claude Code) already sandboxes with bubblewrap; a third wall needs us to launch every worker ourselves. Use the table (workspace rw+x, `/tmp` rw no exec, `/usr` `/bin` `/lib` `/opt` r+x, `/etc` `/proc` `/sys` `/dev` `/run` `/var` read only) to review the bubblewrap profile in a later pass. Keep secrets out of the binds (Landlock does not see mounts). |
| 3 | Acceptance checklist for an execution profile | **Adopt** | Becomes the acceptance list of the box next to SEC-089: no silent fallback to the host when isolation fails (`box-status` bwrap probe, to make a hard gate in `fx box`), limits proven not only configured (canary, `sandbox-proof.sh`), timeout and cancel cleanup tested (not yet), prompt-injection fixtures (not yet), versions, owner, upgrade and rollback named (`versions.env`, `RECIPE_VERSION`, re-run `box-up.sh`). The two "not yet" items are open tasks. |
| 4 | Egress proxy with final-address pinning | **Adapt, unverified** | Not verified whether the Claude Code sandbox proxy checks the address it dials. What holds today: wall 1 (nftables) checks the address actually dialed at connect time, so a DNS-rebinding name that resolves to a private address is refused whatever the proxy decided (canary covers the private ranges). It does not cover rebinding to a *public* host outside `allowedDomains`. Open item: test the proxy with a name resolving to a private address and a name resolving to a public one. |
| 5 | Untrusted-output markers (nonce-tagged tool results) | **Adopt**, outside the box | A prompt-injection defence for the kernel prompts that feed repository files, web pages and CI logs to agents; not box work. For the orchestrator to place as a request or proposal. |
| 6 | Budget admission (noted) | Not box work | Related to the story cost cap counting old attempts; a hotfix or request candidate. |

ARTEX moved to Docker workers; our choice stays bubblewrap because Claude Code sandboxes with it on Linux.

## Open items

- R-A (Linux integration tests) lands, then re-measure A1 integration x3 and A2 (box against Mac).
- Measure local inference speed once a local model is installed (needs the user's OK for the download).
- Test Remote Control and the Desktop SSH connection with the user.
- OpenRouter ADR, runner user, root-owned secrets folder, managed settings and a canary on the secrets path (unblocks `--with-openrouter`); forced-command SSH key for the orchestrator.
- Fail closed at boot: proven that the base unit is active before `network-pre.target` and the canary passes after a reboot; a failure of the full firewall unit was not simulated (no root in the box).
- Ideas 1 (monitor mode), 3 (timeout and injection items) and 4 (proxy test) above.
