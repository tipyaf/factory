---
format: 1
id: REQ-051
type: feature
title: The fx box commands, the project-code guard, the loop install window in the box and the signed installer
wave: W2
components: [kernel]
rules: [CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
Lot 2.17 of W2, R-C of the factory box (ADR-0071 decisions 4 and 7; amendments 2, 3, 5, 11, 12, 14 and 15). Today the box is driven by shell scripts run from a clone (`box/host/box-up.sh`, `box/host/box-status.sh`), nothing says when the box is behind its recipe, nothing stops project code from running on the user's own computer by mistake, and there is no installer (`README.md:90` shows an unpinned `curl | bash` of `main`, which does not exist).

Facts (checked on `main` at `78409bc4`; pull request #178 at `edb6a7d` is **not merged**, so everything cited from it is a HYPOTHESIS until it merges; this request is built after it):
- **One `box` subcommand.** `packages/kernel/src/cli/commands/box.ts` (PR #178) knows only `fx box ci <sha>`; anything else prints `usage: fx box ci <sha> [--json]` and exits 2. On `main` there is no `box` command at all (`cli/commands.ts`), so `fx box` exits 2 with `unknown command: box`.
- **Scripts.** `box/host/box-up.sh` creates, repairs and upgrades the Lima VM (idempotent; options `--with-ollama`, `--with-openrouter` (blocked, exit 3), `--forward-agent`, `--status-token <file|->`, `--new-inbox-key`; reach list from `$FACTORY_BOX_REACH` or `~/.config/factory-box/reach.list`; `$FACTORY_BOX_NAME`, default `factory`). `box/host/box-status.sh` prints `label : value` lines (recipe version from `/var/lib/factory-box/recipe-version`, `firewall`, `node`, `claude code`, `bwrap`, `userns (bwrap)`, `sudo for dev`). `box/versions.env` holds `RECIPE_VERSION=3`.
- **bwrap.** Agents refuse on Linux below bubblewrap 0.12.0 (`story/sandbox.ts:461,485,515-519`); Ubuntu 24.04 ships 0.9.0, so no agent runs in the box until the recipe installs 0.12 or later.
- **The loop's approved install** (REQ-045 option A) is not run by the kernel: the failed `install` check prints a command for the orchestrator (`story/sandbox.ts:29-37`, `loop/request-check.ts:158`), which in the box would reach any public host (the box firewall allows the internet).
- **No project-code guard.** `cli/main.ts` guards only against a live scheduler; nothing refuses `fx story run` on the user's own computer.

## Scope
- S-1: `fx box status`: recipe version compare, firewall, bwrap version, userns probe and sudo, computed from `box-status.sh`'s output; the box marker; the refusals shared by every host subcommand.
- S-2: `fx box up`, `fx box upgrade` and `fx box shell`, thin wrappers over `box-up.sh` and `limactl shell`, with the bwrap hard gate.
- S-3: `fx box reach list|add|remove <ip:port>`.
- S-4: the guard: every command, except a listed set that runs no agent and no project command, is refused outside a box until the user accepts the risk once, in a terminal (`fx box accept-risk`).
- S-5: in the box, the loop's approved install runs in REQ-048 S-4's registry-only window, and the check reads only the store that the window fills (**MUST**).
- S-6: the signed, pinned installer `scripts/install.sh` (P-34) and its documentation.
- Recipe pins and the box tests: person-written (Notes).

## Out of scope
- WSL2 recipe: W3 (user decision 2026-12-22; it needs a Windows machine to test). VPS: documentation only, marked UNTESTED (same decision; Notes "Questions").
- The kernel running the registry-window install itself in the box: W3, orchestrator ruling 2026-12-22: it changes Q-6 and drops the typosquat review (`04-user-needs.md`, P-50).
- Forced-command SSH key: W3 (it restricts remote access; the user has one local Mac box).
- ARTEX ideas 1 (monitor mode), 3's prompt-injection fixtures and 4 (proxy test): W3 (hardening of the egress layer, not needed to run the loop).
- Nested `fx` inside bwrap (the toolchain owner check sees root as `nobody` in the user namespace; `./node_modules/.bin` is a relative `PATH` entry; coordination log 2026-12-20T11:52 and 11:55): W3; today only the darwin-only case `command-sandbox-own-tests.test.ts` AC-6 meets it.
- A wall-clock limit on an agent run (`engine/claude-code-run.ts:83-130`, a run stops only when the context watch says so): W3 (`04-user-needs.md`).
- IPv6 reach-list lines: the box firewall skips them (`box/install.sh`, step 6, `ahostsv4` and its line regex).
- Rewriting `box/host/*.sh` or `box/install.sh` in TypeScript; `box-secret.sh` (stays blocked, ADR-0065); releasing and keys (RUNBOOK, a person).
- Cryptographic anti-freeze (an `expires` field in the manifest): a solo owner would have to re-sign on a timer.

## Stories
- S-1 — fx box status computes whether the box is healthy and current
- S-2 — fx box up, upgrade and shell
- S-3 — fx box reach edits the host's reach list
- S-4 — Project code is refused outside a box until the risk is accepted
- S-5 — In the box, the approved install runs in the registry-only window
- S-6 — The signed, pinned installer

## Notes
**Count and order.** Six stories (ADR-0056: three to eight). `box.ts` is edited by S-1 to S-4, built in number order (S-3 and S-4 each need S-2 only, so S-3 can be cut); S-5 needs S-1 (the box marker); S-6 is independent. The build starts after pull request #178 and REQ-050 land (`03-waves.md`, lot 2.17 depends on 2.16 and 2.16b).

**Tool selection (README rule; research of 2026-12-22, read through a summarising fetcher, re-open before quoting).** The installer signature is an **SSH signature** (`ssh-keygen -Y sign` and `-Y verify`). Need fit: `/usr/bin/ssh-keygen` is on macOS and Linux, verifies offline, one ed25519 key plus a spare; checked on this Mac outside any sandbox: a good signature exits 0, a wrong namespace and a tampered file exit 255 (https://man.openbsd.org/ssh-keygen.1; added in OpenSSH 8.1, https://www.openssh.org/txt/release-8.1). Security record: no `-Y` advisory on https://www.openssh.org/security.html; the format is younger and less studied than PGP. Maintenance: OpenSSH, patched by Apple with macOS. Exit plan: ed25519 keys sign with other tools; a new scheme ships as a new public key in a release. Rejected: minisign (not on macOS, needs Homebrew; https://github.com/jedisct1/minisign/releases); cosign keyless and GitHub attestations (a second binary or `gh` with a login before the first check; https://docs.sigstore.dev/cosign/verifying/verify/, https://cli.github.com/manual/gh_attestation_verify); GPG (not on stock macOS); a SHA-256 in the README only (does not sign). Fallback if a touch-protected SSH key proves impractical: ECDSA P-256 with `/usr/bin/openssl dgst -sha256 -verify`, same manifest and rules. Truncation guard as Tailscale's installer does it (https://tailscale.com/install.sh); rollback attack as TUF defines it (https://theupdateframework.io/docs/security/). Ship our own tarball asset, not a generated source archive (https://github.blog/open-source/git/update-on-the-future-stability-of-source-code-archives-and-hashes/).

**Trust limit of the installer.** At each install the anchor is the public key written in the README command. Someone who controls the GitHub account can change the README and the assets together. The signature protects against a changed asset, mirror or CDN, not against that. The key fingerprint is published in a second place (runbook step 3) for a first-time check.

**Threat model** (brief-template section 5). Fail closed: every refusal runs nothing further.

| Threat | Protection | Proven by |
|---|---|---|
| A tampered download (manifest, tarball or signature) | SSH signature over the manifest, SHA-256 of the tarball; nothing extracted or run on a failure | S-6 AC-2 (canary: fake `box-up.sh` leaves no marker) |
| A downgrade to an old signed release | the version is recorded on the computer and a lower one is refused (numeric compare) | S-6 AC-3 |
| A truncated `curl \| bash` | all code in functions, `main "$@"` on the last line, `main` without a version does nothing | S-6 AC-4 |
| A wrong artifact signed for another purpose replayed | namespace `factory-manifest` for the manifest, `factory-bootstrap-X.Y.Z` for the bootstrap script | S-6 AC-2 (e) |
| A mirror serves an older signed `bootstrap.sh` under the new version's folder | the bootstrap signature namespace holds the version the user typed | S-6 AC-6 |
| The documented install command runs an unverified script (a `;` for `&&`, a lost option) | the command in the documentation is run by a test against a fixture | S-6 AC-6 |
| The signature or hash tool is missing and the check is skipped | every tool is required before any download | S-6 AC-5 |
| An old checkout downgrades the box recipe | `up` and `upgrade` refuse a box whose recipe version is above the repository's | S-2 AC-2, AC-4 |
| A hostile project script calls `fx box` or the installer | host subcommands refused inside an agent run (`FX_AGENT_RUN`, `engine/invocation.ts:89`); project code runs sandboxed (no write outside its worktree, no network); a box has no `limactl` | S-1 AC-3; layer: REQ-045 sandbox |
| A `limactl`, `jq` or other program planted in a cloned project is run on the host through a relative or empty `PATH` entry | a script runs with the working folder `boxDir` and a `PATH` without empty or relative entries | S-2 AC-6 |
| `reach` opens more than intended | exact `ip:port` pairs only, no names, ranges, loopback, link-local or multicast; the box firewall stays root's | S-3 AC-1, AC-2 |
| `fx box shell` gives more rights than today | it runs exactly `limactl shell <name>`: user `dev`, no sudo, no forwarding or mount flag added | S-2 AC-5 |
| `FACTORY_BOX_NAME` injects a `limactl` option | every host subcommand refuses a name that does not start with a letter or digit | S-1 AC-3, S-2 AC-5 |
| A shell variable turns on tracing and prints the status token, or an exported bash function replaces a command | a script gets only a listed set of environment variables | S-1 AC-4, S-2 AC-1 |
| An agent writes the risk acceptance | the record is under the home folder. Two layers stop the write: the OS sandbox, which covers Bash (`engine/invocation.ts:56`, `story/sandbox.ts:73-75`), and the `dontAsk` permission allowlist, which covers Write and Edit (`engine/invocation.ts:57-61`); the sandbox does not bind those file tools. `accept-risk` itself needs a terminal and no `FX_AGENT_RUN` | S-4 AC-3; layer: REQ-045 sandbox |
| A test variable points the guard at a record of the caller's choice | `FX_BOX_RISK_FILE` is honoured only under the temporary root, with a note on stderr each time | S-4 AC-2 |
| A new command runs project code and nobody adds it to the guard | the guard stops everything that is not on its allowlist | S-4 AC-1 |
| The box marker forged to skip the guard | a root-owned, not group- or other-writable regular file under root's `/etc/factory-box/`; no environment variable marks a box | S-1 AC-5 |
| The loop's install reaches another host, or the window is skipped | the check passes only from the box's loop store, which only the window entry writes; a non-window install leaves the check failing. The window's proxy reaches `registry.npmjs.org:443` only | S-5 AC-3; REQ-048 S-4 AC-4 |

Not covered here, and which layer covers it:
- **The guard is not a wall** (ADR-0071 decision 4): a person or an unsandboxed session on the Mac can write the record file, or set `FX_BOX_RISK_FILE` to a record in the temporary root (S-4; needed by the tests and the gate canaries). The orchestrator has a working rule, kept outside the repository, never to set this variable. The box (wall 1) and the sandbox (wall 2) are the walls.
- **Hooks that git runs on plumbing index and ref writes** (`post-index-change`, `reference-transaction`; the allowed `story correct` writes an index and a ref) are the owner's git configuration; the guard does not count them. `request pr` and `state sync` are guarded, because commit, merge, checkout and push hooks can be tracked project scripts (this repository sets `core.hooksPath` to `.githooks`).
- **A deliberate install outside the window**: only an install that someone runs on purpose with `--store-dir=<the box's loop store>` outside the window can still feed the check. The orchestrator still runs the printed line itself (Q-6 option A of 2026-12-18 unchanged). A plain `pnpm install` typed in the box still reaches the public internet, held by the firewall's private-range refusal only, but it does not make the check pass.
- **An absolute `PATH` entry inside a project** (for example direnv's `PATH_add node_modules/.bin`) is not removed before a script runs: it is the user's own shell setup.
- **`fx box status` reads what the box's `dev` shell prints**: `dev` can fake it (same as REQ-048 "Statuses and merges"). It reports health; it is not a security proof.
- **A stopped box** cannot be asked its version, so `up` can still replace a newer recipe on it. `upgrade` refuses an unreachable box.
- **A stolen signing key**: the signer list is in the script; rotation ships a new list in a new release (runbook step 6).

**Person-written files (precedent REQ-048).** Written and run by a person, no story, logged in the build pull request with commands and output. They must be on the integration branch before the build starts.
- `box/install.sh` and `box/versions.env`, `RECIPE_VERSION=4`:
  - upstream bubblewrap, version 0.12.0 or later, built from the release tarball pinned by SHA-256 (`BWRAP_VERSION`, `BWRAP_SHA256`; the recipe adds `meson ninja-build libcap-dev pkgconf`; meson needs `pkgconf` to find libcap) and installed as **`/usr/bin/bwrap`** (root, 0755): the kernel accepts no other path (`story/sandbox.ts` `toolProblem`), and the AppArmor profile names it. The apt `bubblewrap` package leaves `want_pkgs` and is removed, so it cannot overwrite the file. BUILD-CHECK: choose the version and hash at build time, with the upstream release's security notes (tool-selection rule);
  - pnpm pinned: download `pnpm-10.32.1.tgz` from the registry, check `PNPM_SHA256`, then `npm install -g` that file;
  - the box marker `/etc/factory-box/box` (`root:root` 0644, one line `factory-box`);
  - managed settings `/etc/claude-code/managed-settings.json` (root, 0644) holding the agent's bwrap path pin, if the pinned Claude Code 2.1.307 has such a setting (HYPOTHESIS: its help text is read at build time). Fallback when it has none: no file, and the kernel's check of the agent's `PATH` lookup stays (`story/sandbox.ts:496-510`, `agentToolProblems`);
  - step 6c's `[ "$prev_recipe_version" != 3 ]` becomes "lower than 3": with version 4 it would otherwise delete the runner clone's `node_modules` at every boot.
- `packages/kernel/test/integration/host/box-recipe.test.ts`: reads `box/install.sh` and `box/versions.env` as text and asserts the points above (version at least 4, bwrap at least 0.12.0, 64-hex hashes, `/usr/bin/bwrap`, the marker path, the pnpm hash, the corrected condition). Both platforms, no network.

**Merge condition: person-run box tests**, logged in the build pull request (not loop ACs; agents cannot write the host folder and no Linux agent runs before this recipe):
1. In the checkout of condition 7 (its first three lines; `fx` below is `node packages/kernel/src/cli/main.ts` there): `fx box upgrade` to recipe 4, then `fx box status` exits 0. BUILD-CHECK: `fx box shell -- true` exits 0, which proves the `limactl shell <name> -- <command>` form (Lima documents `shell INSTANCE [COMMAND...]`; `box/host/box-status.sh` uses the form without `--`). If it fails, S-2 is amended to the form without `--`.
2. REQ-045's ASSUMPTIONS, with an agent in the box: (i) no sandboxed-Bash process outlives the run, (ii) Claude Code's Linux temp folder is `/tmp/claude-<uid>`, (iii) no tree is committed after a 126.
3. REQ-045 S-2 AC-1 live canary: a sandboxed agent fails to read a file planted in `/run/user/<uid of dev>` (ruling, coordination log 2026-12-19T21:28:23Z).
4. Simulated fail-closed boot failure (ADR-0071 amendment 14): with a recipe copy whose full firewall script fails before `nft`, after a reboot `box/tests/canary.sh` shows egress closed; then the real recipe is restored.
5. S-5 in the box, for a check worktree that needs a package: first a plain `pnpm install` in that worktree, and `fx request check` still fails; then the printed window line, and `fx request check` passes. The line's `tunnels` (greater than 0) and `refused` counts are logged.
6. A tag-and-release dry run of the installer on this Mac (runbook step 5).
7. **Before the merge of the build pull request**, the user accepts the risk by hand in a terminal on the Mac. This is the only moment. The exact sequence (bash or zsh; `<main checkout>` is the factory's main checkout):
   ```
   git -C <main checkout> fetch origin && git -C <main checkout> worktree add /tmp/fx-accept origin/fx/REQ-051/integration
   cd /tmp/fx-accept && export PATH="$HOME/.nvm/versions/node/v26.14.0/bin:$PATH"
   pnpm install --frozen-lockfile --offline --ignore-scripts
   node packages/kernel/src/cli/main.ts box accept-risk
   ```
   The terminal's default Node is too old, hence the `PATH` line (`.nvmrc`: 26.14.0); a fresh checkout has no `node_modules`, hence the install. If the offline install reports a missing package, run it again without `--offline`, keeping `--ignore-scripts`. At the question, type `accept`. Never pipe the output (`accept-risk` needs a terminal on stdin and stdout). Copy the success line, `risk accepted on this computer: <record path> at <accepted_at>`, into the build pull request before the orchestrator merges it, so that the merge does not stop the loop. The record has the same path and format as `main` reads after the merge. Then `git -C <main checkout> worktree remove /tmp/fx-accept`. Merge condition 1 uses the same checkout: make it and install before condition 1, and remove it after the last condition that needs it.

**RUNBOOK (a person; no story creates a key or a release, or changes a repository setting).**
1. Choose the key storage: a hardware key (`ed25519-sk`) or a Secure Enclave key with Touch ID. Never a key file in the repository, in CI or in the box. First test that `/usr/bin/ssh-keygen -Y verify` checks a signature made with it (HYPOTHESIS for `-sk` and Secure Enclave).
2. Make a primary key and an offline spare; put both public keys in `scripts/install.sh` `ALLOWED_SIGNERS` and in the documented command of `README.md` and `docs/install/factory-box.md` (one line per key), by pull request.
3. Publish the key fingerprints in a second place (for example the GitHub profile).
4. Turn on immutable releases for the repository (a repository setting).
5. Release `vX.Y.Z`: `git archive --format=tar.gz --prefix=factory-box-X.Y.Z/ -o factory-box-X.Y.Z.tar.gz vX.Y.Z box`; `manifest` with the three lines `version=X.Y.Z`, `tarball=factory-box-X.Y.Z.tar.gz`, `sha256=<shasum -a 256>`; copy `scripts/install.sh` to `bootstrap.sh`; `ssh-keygen -Y sign -f <key> -n factory-manifest manifest` and `ssh-keygen -Y sign -f <key> -n factory-bootstrap-X.Y.Z bootstrap.sh`; upload the five files.
6. Lost or stolen key: sign the next release with the spare, with a new signer list; delete bad releases; tell users.
7. Before the merge of the build pull request, the user runs this by hand in a terminal on the Mac (Merge condition 7 says what each line is for): `git -C <main checkout> fetch origin && git -C <main checkout> worktree add /tmp/fx-accept origin/fx/REQ-051/integration`; `cd /tmp/fx-accept && export PATH="$HOME/.nvm/versions/node/v26.14.0/bin:$PATH"`; `pnpm install --frozen-lockfile --offline --ignore-scripts` (on a missing package, again without `--offline`, keeping `--ignore-scripts`); `node packages/kernel/src/cli/main.ts box accept-risk` (type `accept`, do not pipe the output); copy the success line into the build pull request; `git -C <main checkout> worktree remove /tmp/fx-accept`.

**Open items (nothing lost: what earlier requests gave lot 2.17).**
| Item | Where |
|---|---|
| `fx box up`, `status`, `shell`, `upgrade`, `reach` | S-1 to S-3 |
| Recipe version compare | S-1, S-2 |
| `fx box` hard gate on the bwrap probe (REQ-045) | S-1, S-2 AC-3 |
| Guard refusing project code outside a box (ADR-0071 decision 4) | S-4 |
| Signed one-line installer (P-34) | S-6 |
| Registry-only window for the loop's install, **MUST** (REQ-048) | S-5 |
| The kernel runs the window install itself in the box | W3, orchestrator ruling 2026-12-22: changes Q-6 and drops the typosquat review (P-50) |
| VPS recipe | Documentation only, marked UNTESTED (S-6); user decision 2026-12-22 |
| WSL2 recipe | W3 (P-51); user decision 2026-12-22 |
| Upstream bwrap 0.12 or later; pnpm pin; managed settings and bwrap path pin (REQ-045, REQ-048) | Person-written files |
| REQ-045 ASSUMPTIONS (i)-(iii); live `/run/user` canary; simulated boot failure | Merge condition |
| Forced-command SSH key; ARTEX 1, 3 (fixtures), 4; nested `fx` in bwrap; agent-run time limit | W3, reasons in Out of scope |

**Questions (answered).** The WSL2 and VPS recipes of row 2.17 cannot be tested on this Mac (coordination log 2026-12-22 `[specs-217]` QUESTION). Options: A, both in 2.17 as untested code; B, VPS as documentation only, marked UNTESTED, and WSL2 to W3; C, both to W3. **User decision 2026-12-22: B** ("ok pour doc VPS, WSL2 en W3"). S-6 writes the VPS paragraph in `docs/install/factory-box.md`.

**Size.** Build about 27 USD (REQ-048: 5.5 per sandbox-heavy story; REQ-049: 2.4 per story; box stories about 4.5), gates about 1.8 (`plan.yaml`). Cap: story 5 USD, request 40 USD (`.factory/project.yaml`).

**Duration limit.** At most 34 USD of build runs (`runs.jsonl`, runs whose `step` is not `verify`); the orchestrator sets the date at build start. Person-written files are not in `runs.jsonl`; their time is logged in the pull request. Cut order when 27 USD are spent with stories left: first S-3 (`reach`; the file stays editable by hand, documented), then `fx box shell` in S-2 (`limactl shell` stays), then `--json` of `status`. Never S-5, S-4, or S-6's signature, checksum, downgrade and truncation checks. What is cut goes to W3 by `fx spec amend`, decided by the orchestrator with the user.

**Platform and tests.** macOS and Linux. No test reaches the network or calls a real `limactl`: commands take injected ports, and scripts run against fake folders under a temporary directory. Tests open no socket. Only the spawned-`fx` case of S-4 is macOS only (it goes in `scripts/macos-integration-tests.txt`).
