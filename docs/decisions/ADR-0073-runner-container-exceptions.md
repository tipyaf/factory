# ADR-0073 — Runner container: no image, a root made from the machine's own folders, and one exception on `/proc`

- Status: Accepted (user, 2026-12-23)
- Accepted after: the box proof of lot 3.3 ([MEASUREMENTS.md](../../box/MEASUREMENTS.md), A7) and one real story landed in a container
- Date: 2026-12-23
- Need: REQ-061 (lot 3.3), ruling R-A1-5 of the [W3 plan](../bootstrap/03-waves.md#w3--core)
- Builds on: ADR-0008, ADR-0066, ADR-0068, ADR-0071
- Carries the two proposals of the architecture of REQ-061: P-1 (the exception on `/proc`, section 1) and P-2 (no image, section 2)
- Changes: section 5.2 of [ADR-0068](ADR-0068-security-baseline.md), on the points below. ADR-0068 is **not edited now**: requests in progress cite it and their gates would become stale. A pointer to this ADR is written there once REQ-060 and REQ-062 are built.
- Checklist: SEC-090 to SEC-095 of [security-checklist-w3-w5.md](../analyses/security-checklist-w3-w5.md)

## Context
ADR-0068 section 5.2 asks for one hardened container per agent run, with the engine's own strict sandbox still on inside it. A measure of 2026-12-23 in the box (Ubuntu 24.04, rootless Podman 4.9.3, crun, bubblewrap 0.9.0, Claude Code 2.1.307) shows that both do not work together with the flags of section 5.2 alone: the strict sandbox fails with `Can't mount proc on /newroot/proc: Operation not permitted`. The engine does not refuse to start in that case: it ends with exit code 0 and every command of the agent fails.

## Decision

### 1. Exception: Podman's masks on `/proc` are lifted
A container run gets `--security-opt unmask=/proc/*`. The other flags of section 5.2 do not change.
- **Why**: it is the only flag tried that lets the strict sandbox start. A partial unmask (`/proc/kcore`, `/proc/sys`, a list of paths), no seccomp filter and no AppArmor profile all gave the same error.
- **What it opens**, for a user who is not root and has no capability: `/proc/keys` (names, not contents) and `/proc/latency_stats` become readable; `kcore` and `timer_list` stay refused. A write to the only path writable by its mode, `/proc/sys/kernel/ns_last_pid`, fails.
- **What is lost**: a second barrier. A process that became root in the container would find only the file permissions on these paths.
- **Condition**: the box has its present recipe, with bubblewrap 0.13.1, since 2026-12-23. The measure of the strict nested start is made again with this version before the container story is built. If more than this flag is needed, the user decides; it is not one more exception.
- **Checks**: the strict sandbox is started in the run's own container before the engine, on every run; a failure refuses the run. `podman inspect` does not show the unmask, so the box proof reads `/proc/self/mountinfo` inside.

### 2. No image: the root is made from the machine's own system folders
ADR-0008 and ADR-0068 ask for one container per run and do not say what it holds. An image would be a second copy of the toolchain, to build, pin, scan and update next to the box recipe (ADR-0071).
- The kernel makes one small folder per run, in the user's private runtime folder, used as a read-only root. Nothing is downloaded.
- `/usr` and `/opt` of the machine are mounted read only: they hold the engine, Node, pnpm, bubblewrap and socat. So no secret may be placed there.
- `/etc` is never mounted as a whole: four files enter by exact path, and `passwd` and `group` are written for the run.
- The worktree and the dependency folders keep their paths, so the engine's rules do not change. No part of the main checkout's `.git` is mounted.
- The price: the container works only on a machine built like the box, and a command found through `/etc/alternatives` needs its link added by exact name. An image later would change the root and the mounts only.

### 3. The size of the worktree is measured, not a quota
Section 5.2 asks for a disk quota of the worktree. A rootless container has none on a mounted folder. The kernel measures the folder while the run lives and stops a run over the limit. A run can go over it for the time between two measures.

### 4. The package registry stays closed
Section 5.2 allows the engine's hosts and the package registry. The allowlist holds `api.anthropic.com:443` alone: the kernel already blocks the registry for agents, and nothing in this lot needs it. The list is written in `project.yaml`; an absent or empty one refuses each container run. The log line of a request is written before the connection is opened, and a line that cannot be written refuses the request. This is stricter than ADR-0068.

### 5. The login is a copy that cannot be renewed
Section 5.2 mounts the engine's config directory. The container gets a copy of the login file without its refresh token, read only, that disappears with the run. The copy is made in the user's runtime folder (`/run/user/<uid>`), which every agent's sandbox refuses to read. This is stricter than ADR-0068, and it lowers risk R-3: a stolen token lives some hours. The price: a run in a container never renews the login, and is refused near the end of a token or when the end cannot be read. One exception to "disappears with the run": when `fx` itself is ended by a signal (`SIGINT`, `SIGTERM`), the copy stays, `0600` in a folder closed to other users, until the next agent run of that checkout removes it.

## Limits, stated
- `container` is off by default and set per agent. With `direct`, nothing of section 5.2 applies and SEC-091 stands: no new secret of value on that machine.
- The gate's verifier works in the main checkout, so it stays `direct`, and SEC-091 stands even when every other agent is contained. A contained verifier is an entry item of the lot that makes the container the default.
- The container shares the Linux kernel of the machine and runs as the user who owns the core. An escape gives that user. The layer behind is the box, a virtual machine without the user's files (ADR-0071).
- The proxy sees a host, not a content: code that leaves the nested sandbox can send data to the one allowed host.

## Options not taken
- **An image**, built or downloaded: a second toolchain to keep up to date and to scan, for no stronger boundary.
- **The engine's weaker nested sandbox** (`enableWeakerNestedSandbox`): it starts without the exception, but the agent's commands then see every process of the container with its full command line, and Anthropic's documentation calls it a strong weakening.
- **No nested sandbox**: the agent's commands would reach the proxy socket and the login file.
- **`slirp4netns` or `pasta` with a firewall** in place of no network: `slirp4netns` reached services of the machine, its SSH server included.
- **gVisor or one virtual machine per run**: a stronger boundary and a new component to install and follow; to look at again if a run ever holds a secret of value.
- **A Podman volume with a size limit**, for a real quota: it needs a file system with project quotas; not tried here.
