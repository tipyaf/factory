# Factory box spike: results and gap list (2026-12-15)

Spike of [ADR-0071](../decisions/ADR-0071-factory-box-linux-sandbox.md) on the user's Mac (Apple silicon, macOS, Lima 2.3.1, Ubuntu 24.04.5 arm64 image `release-20261213`, SHA-256 checked by Lima). Recipe: `box/`. Commands: [install guide](../install/factory-box.md). Every number below was measured in that VM.

## What was proven

| # | Claim | Result |
|---|---|---|
| a | Box built by one idempotent recipe, host mounts off, 4 CPU / 8 GB / 30 GB | Yes. Create + first provision: 58 s (image already verified and converted by Lima). Re-applying the recipe: 8 s. `mounts: []`: nothing of the Mac is visible. |
| b | Firewall + canary | Yes. `box/tests/canary.sh`: `169.254.255.254:7`, `169.254.169.254`, 10/8, 172.16/12, 192.168/16, 100.64/10 and the Lima gateway `192.168.5.2` are all reset in 1 to 4 ms. A test web server running on the Mac (reached through the gateway) is refused too. Internet, DNS and github.com work. A reach-list line (`192.168.5.2:8099`) opens exactly that pair and nothing else. |
| c | `dev` without sudo, rootless containers | Yes. `sudo -n true` asks for a password (there is none); `dev` is in no admin group. Rootless **podman** 4.9.3 runs containers; the firewall applies to them (a container fetching `169.254.169.254` is refused). Docker was not needed for this; podman comes from the Ubuntu archive (no third-party apt source). |
| d | bubblewrap under Ubuntu 24.04 | Yes, with one AppArmor profile (see below). Real Claude Code 2.1.307 (Linux arm64 binary, checksum from its release manifest) run with the kernel's sandbox settings shape: `cat`, `node -e`, `python3 -c` on `~/.ssh/id_*` and `~/.config/gh/hosts.yml` fail with "No such file or directory" (the folder is hidden), the Read tool is refused, `gh auth token` is refused, `example.com` gets `CONNECT tunnel failed, response 403` (not on the allow list), an allowed host answers `200`, the worktree stays readable and writable. Files exist outside the sandbox (checked in the same run). `box/tests/sandbox-proof.sh`. |
| e | `claude login` in the box | Done by the user in a terminal inside the box; `claude auth status` shows `loggedIn: true`, `claude.ai`. Nothing of it was seen by the session. |
| f | CI steps in the box | See timings. |
| g | SSH from the Mac | `ssh -F ~/.lima/factory/ssh.config lima-factory` logs in as `dev` (no sudo, Claude Code 2.1.307). The Claude desktop SSH connection itself was not driven by this session; the steps are in the install guide, unverified. |

### AppArmor and user namespaces (decision)

Ubuntu 24.04 ships `kernel.apparmor_restrict_unprivileged_userns = 1`. Proof it blocks bubblewrap: a copy of `/usr/bin/bwrap` at another path fails with `bwrap: setting up uid map: Permission denied`. Options, widest to narrowest: (1) `sysctl ...=0` for the whole box, (2) a profile per program, (3) none. **Chosen: one profile, `/etc/apparmor.d/factory-bwrap`, for `/usr/bin/bwrap` only** (`flags=(unconfined)`, `userns,`). The sysctl stays 1 for every other program. With it `bwrap --ro-bind / / true` succeeds. Rootless podman needed nothing more: Ubuntu's own `podman` profile allows it.

### Timings: box against the hosted macOS job

| Step | Box (Lima VM, 4 CPU, 8 GB, Apple silicon) | Hosted job |
|---|---|---|
| `pnpm install --frozen-lockfile` | 4 s (cold, no cache) | included below |
| `pnpm lint` | 11 s | |
| `pnpm typecheck` | 3 s | |
| unit (`vitest run`, 178 files, 901 tests) | 5 s | |
| integration (`vitest run -c vitest.integration.config.ts`) | 84 s, **115 of 160 files fail on Linux** (causes below) | |
| `pnpm mutation --dry-run` | 13 s | |
| **Total, all steps** | **about 2 min** | **22 to 39 min, plus 15 min queue** (ADR-0071 context; the macOS job; since #135 a PR runs a hosted Linux job instead) |

The hosted job runs the whole suite on macOS with the sandbox; the box number covers the same commands, but 115 integration files do not run to completion on Linux today, so the integration time is a lower bound (about 3400 s of integration time on the hosted job, per the CI probe). Expect the box to stay far below the hosted job once they pass; measure again after R-A.

## Why 115 integration files fail on Linux (classified from the vitest JSON report)

| Cause | Files | Source |
|---|---|---|
| The kernel refuses to run an agent off macOS: `the platform is linux; agents run only in the macOS sandbox` (raised in `withStoryRepo` for the story fixtures) | 90 | `sandboxProblems`, `packages/kernel/src/story/sandbox.ts:36-45`, called from `engine/claude-code-run.ts:213` |
| Fixtures and code use `/private/tmp` (no such folder on Linux): `ENOENT mkdtemp '/private/tmp/fx-...'` | 18 | `engine/sandbox-paths.ts:7` (`TEMP_PARENT`), `story/sandbox.ts:237` (`commandTempRoot`), 26 test files mention `/private/tmp` |
| The pinned darwin-arm64 Claude Code binary cannot run (`exitCode 126`) | 3 | `packages/kernel/package.json` `fx.claudeCodeSha256` is the darwin-arm64 checksum only |
| `getconf DARWIN_USER_TEMP_DIR` unrecognized | 1 | test support |
| Not classified (gate tests: `host/request-check-install`, `gate/decision-unit`, `gate/gate-request`, `gate/override`); most likely the same causes behind a different first error | 4 | |

The original estimate was 103; the count here is 115 because the box has no darwin binary for the three tests that use one and counts files, not tests.

## Gap list for the kernel

### R-A: Linux sandbox backend (input to the request)

1. `sandboxProblems` (`story/sandbox.ts:37`): accept `linux` when `bwrap` and `socat` exist **and** a probe proves user namespaces work (run `bwrap --ro-bind / / true`; on `Permission denied` report the AppArmor cause, "the box recipe installs the profile"). Keep refusing every other platform. Input today is `{ platform, sandboxExec }`: it needs `{ platform, sandboxExec, bwrap, socat, userns }`.
2. **Command sandbox.** `commandSandbox` (`story/sandbox.ts:220-233`) builds a Seatbelt profile and runs `/usr/bin/sandbox-exec -p`. It runs the project's check commands (not the agent). A Linux backend needs the same policy as `bwrap` arguments (read-only root, writable worktree and temp, hidden home, no network or the allowlist through `socat`/proxy). Also `loop/sandboxed.ts:68-73` (`SANDBOX_EXEC`, the probe profile) and the review replay. This is the larger piece of R-A. The agent run itself needs no change beyond (1): its sandbox is Claude Code's own, driven by `--settings` (`engine/invocation.ts`), and it worked unchanged on Linux in the proof.
3. **Sandbox settings paths** (`story/sandbox.ts:27`): `denyRead` lists `/private/var/folders` (macOS); on Linux the home is `~/` and the temp folder is `/tmp`. Make the list per platform. `engine/sandbox-paths.ts` (`TEMP_PARENT = "/private/tmp/"`, `hiddenPaths` with `/private/var/folders`, `/private/tmp/claude-<uid>`, `hasSandboxExec`) likewise.
4. **Error wording.** A denied read shows as `ENOENT` on Linux (the folder is hidden), `Operation not permitted` on macOS. Any code or test that matches the macOS message needs both.
5. **Claude Code pin per platform.** `fx.claudeCodeSha256` is darwin-arm64 only. The release manifest (`https://downloads.claude.ai/claude-code-releases/<version>/manifest.json`) lists every platform: store `darwin-arm64`, `linux-arm64`, `linux-x64` checksums, pick by `process.platform` and `arch`. The recipe already pins the Linux checksums in `box/versions.env`; one source of truth is better.
6. **Tests off macOS.** Fixtures out of `/private/tmp` (use `os.tmpdir()` plus a realpath), no `getconf DARWIN_USER_TEMP_DIR`, no darwin binary for tests that do not need the sandbox; real-sandbox tests per platform (a Seatbelt group on macOS, a bubblewrap group on Linux). With 1 to 6 done, the 115 failing files should run in the box and in `ubuntu-latest`.
7. CI: move the main job to `ubuntu-latest`; keep one small macOS job for the Seatbelt tests.

### R-B: CI in the box with commit statuses

1. A declared check list (one file in the repo: name, command, timeout) read by the box runner. The commands of `.github/workflows/ci.yml` are the first list (install, lint, typecheck, unit, integration, mutation dry run, gitleaks).
2. `fx box ci <sha>`: fetch the commit into a clean clone inside the box, run each check, post one commit status per check (`POST /repos/{owner}/{repo}/statuses/{sha}`), context `factory-box/<check>`. Mutation dry run and secret scan stay also hosted until the user decides otherwise.
3. The token that posts statuses: a fine-grained token with only `statuses:write` (or the GitHub App of ADR-0031), stored in a root-owned file read only by the runner service, never in `dev`'s reach or in an agent's sandbox (the agent's `denyRead ~/` already hides `~`; keep the token outside `~`).
4. Never run a PR the factory did not create, never a self-hosted runner on the public repo (ADR-0071 unchanged). Only the commits the factory created or the user names.
5. Branch protection: require the `factory-box/*` contexts next to (or in place of) the hosted ones.
6. The box has no root shell for the user after creation, by design. A runner service must therefore be installed by the recipe (system unit, runs as a dedicated `ci` user, not `dev`) rather than by hand.

### R-C: `fx box` commands (install request)

- `fx box up` is `box/host/box-up.sh`; `status` is `box/host/box-status.sh`; add `shell` and `upgrade` (same as `up`). `reach` should edit `~/.config/factory-box/reach.list` and re-apply.
- **One-line installer** (owner request, tracked as P-34): a pinned, checksummed bootstrap that ends by calling `box/host/box-up.sh`. Until it exists the command is `box/host/box-up.sh` from a clone. The security study prefers a signed installer to `curl | bash`.
- Recipe version stamp is in `/var/lib/factory-box/recipe-version`; `status` can compare it with `box/versions.env`.

## Findings that change the design

1. **Lima gives the VM a route to services on the Mac** (the gateway `192.168.5.2` forwards to the host). Without the firewall a test server on the Mac was reachable in principle; with it the gateway is refused except DNS (port 53 to the resolvers read from `/run/systemd/resolve/resolv.conf`) and DHCP. The firewall must keep that exception list that short.
2. **No root for the user after creation.** `dev` is the Lima user (uid 501, same as the Mac user) and the recipe removes its sudo. The recipe is the system provision of the instance (root, every boot). To change the box, replace the recipe in the instance (`limactl edit --set` with the script as a string, done by `box-up.sh`) and restart. If the recipe breaks the VM, `limactl delete` and rebuild; data in the box is lost, so work lives in git.
3. **Claude Code's native Linux binary** installs from `downloads.claude.ai` with a published SHA-256; no npm, no installer script. `DISABLE_AUTOUPDATER=1` because the binary is root-owned.
4. **Podman instead of Docker** for SEC-090: same rootless guarantee, no third-party apt source, Ubuntu AppArmor profile already allows it. ADR-0068 SEC-090 says "container", not Docker.
5. **Node 26.14.0 tarball** from nodejs.org, checksum pinned in `versions.env` (Ubuntu's apt Node is far older).
6. `--set` on `limactl edit` cannot read files (`load_str` disabled); the recipe travels as a JSON string.
7. Lima regenerates `~/.lima/factory/ssh.config` at each start; do not edit it, `Include` it.

## Not done in this spike

- Claude desktop SSH connection (not driven by the session).
- WSL2 and VPS recipes (the script is written to run as root on any Ubuntu 24.04; only Lima was run).
- Linux `commandSandbox` and the kernel changes (R-A), CI statuses (R-B).
- Intel Macs and Linux hosts (the recipe has x86_64 pins, untested).
