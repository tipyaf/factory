# Install the factory box

> **Status: Mac with Apple silicon (Lima) tested on 2026-12-15, and a new box again on 2026-12-25; Linux tested on 2026-12-25 inside a virtual machine only.** The Linux desktop steps and the VPS recipe were followed on a blank Ubuntu 24.04 (arm64) that was itself a virtual machine, with a smaller box (2 CPUs, 2.5 GB). A real Linux computer, x86_64, the full size and a rented VPS are not tried: that check is in W4 of [the waves](../bootstrap/03-waves.md). The design is [ADR-0071](../decisions/ADR-0071-factory-box-linux-sandbox.md); the measurements are in the [spike report](../analyses/factory-box-spike.md). The signed one-line install cannot work until a first release exists; Windows (WSL2) is planned: [Other computers](#other-computers) says more.

> **VPS: read [the whole section](#vps) first.** The recipe closes SSH to everybody but the user `dev`, with a key. It refuses to start while `dev` has no key.

The factory box is the Linux machine (Ubuntu 24.04) where the factory's agents, tests and CI checks run. You keep using your own computer and Claude desktop; they reach the box over SSH.

## Install a release

Until a first release exists (a signed `bootstrap.sh`, `manifest`, `manifest.sig` and tarball published under a `v<X.Y.Z>` tag), this command cannot work. Use "Install" below from a checkout meanwhile.

`V` is the version you type. `K` holds one line per release signing key: replace `REPLACE_WITH_RELEASE_KEY` with the public key (the `ssh-ed25519` part of the key line). No release key exists yet: the fingerprint of each key will be published with the first release, also in a second place than the repository. Compare it with `ssh-keygen -lf` of your key before you trust the command.

<!-- install-command -->
```bash
V=X.Y.Z
K='factory-release namespaces="factory-bootstrap-*" ssh-ed25519 REPLACE_WITH_RELEASE_KEY'
d="$(mktemp -d)" && printf '%s\n' "$K" > "$d/signers" &&
curl -fsSL --proto '=https' --proto-redir '=https' --tlsv1.2 -o "$d/bootstrap.sh" "https://github.com/tipyaf/factory/releases/download/v$V/bootstrap.sh" &&
curl -fsSL --proto '=https' --proto-redir '=https' --tlsv1.2 -o "$d/bootstrap.sh.sig" "https://github.com/tipyaf/factory/releases/download/v$V/bootstrap.sh.sig" &&
/usr/bin/ssh-keygen -Y verify -f "$d/signers" -I factory-release -n "factory-bootstrap-$V" -s "$d/bootstrap.sh.sig" < "$d/bootstrap.sh" &&
bash "$d/bootstrap.sh" "$V"
```
<!-- /install-command -->

The command downloads `bootstrap.sh` and its signature over https, checks the signature with the system `ssh-keygen` against the keys in `K`, and only then runs the script. The signature namespace holds the version (`factory-bootstrap-<V>`), so an older signed `bootstrap.sh` served as a newer one is refused. Nothing sets `set -e` in your shell. The bootstrap runs `scripts/install.sh <V>`, which downloads the release's `manifest`, `manifest.sig` and `factory-box-<V>.tar.gz`, checks the signature (namespace `factory-manifest`) and the sha256 of the tarball, refuses a version lower than the one in `~/.config/factory-box/installed-version`, unpacks into `~/.local/share/factory-box/releases/<V>`, records the version and runs its `box/host/box-up.sh`.

**Trust limit.** The signature proves that the holder of the release key made the files; it does not prove that the keys you pasted are the real ones, or that the code is free of bugs. If `K` comes from a page an attacker controls, the check proves nothing: take the key from a source you trust and check its fingerprint.

Commands once installed:

| Command | What it does |
|---|---|
| `fx box up` | Creates or repairs the box and starts it. |
| `fx box status` | Shows the recipe version, the firewall and the tools. |
| `fx box upgrade` | Applies a newer recipe to the box. |
| `fx box shell` | Opens a shell as `dev` in the box. |
| `fx box reach` | Lists or edits the private `ip:port` pairs the box may reach. |
| `fx box accept-risk` | Lets project code and agents run OUTSIDE a box, on this computer: records that you accept that risk (you type `accept` in a terminal). |

## Before you start (Mac)

- A Mac with Apple silicon, macOS 13 or later, [Homebrew](https://brew.sh), about 6 CPU, 10 GB RAM and 30 GB disk free for the box.
- Two downloads, which you approve before they happen:
  - **Lima** (open-source VM manager, `brew install lima`, version 2.3.1 when tested, a few tens of MB).
  - **Ubuntu 24.04 cloud image** (arm64, about 577 MB, from `cloud-images.ubuntu.com`). Lima checks its SHA-256 against the value pinned in `box/lima/factory.yaml`, taken from Ubuntu's official `SHA256SUMS`.
- Inside the box the recipe downloads the toolchain with pinned versions and SHA-256 checks: Node, pnpm, gitleaks, Claude Code (about 350 MB), plus Ubuntu packages (git, gh, podman, bubblewrap, socat, nftables, ...).

The box never needs a password of yours. You sign in to Claude yourself inside the box.

## Install

From a checkout of the factory repository:

```bash
brew install lima
```

```bash
box/host/box-up.sh
```

It creates the VM `factory` (6 CPU, 10 GB, 30 GB, no folder of your Mac mounted), runs the recipe `box/install.sh` as root inside it, and starts it. First run: about a minute after the image is downloaded. Run it again at any time: it replaces the recipe stored in the VM, restarts the VM, and the recipe repairs or updates everything (about 10 seconds when nothing changed).

Check the box:

```bash
box/host/box-status.sh
```

Expected: recipe version and recipe started, both at the `RECIPE_VERSION` of `box/versions.env`, `firewall: active`, Node, Claude Code, `bwrap`, `userns (bwrap): ok`, `sudo for dev: no`.

Check the firewall (canary):

```bash
limactl copy box/tests/canary.sh factory:/home/dev/canary.sh
limactl shell factory bash /home/dev/canary.sh
```

Every private target (`169.254.169.254`, `169.254.255.254:7`, `10/8`, `172.16/12`, `192.168/16`, `100.64/10`, the VM's gateway) prints `refused in N ms` (1 to 4 ms); the internet and DNS print `connected`. Anything else prints `FAIL` and exits 1.

## Sign in to Claude inside the box

Open a terminal on your Mac (not in a Claude session):

```bash
limactl shell factory
```

then, in the box:

```bash
claude auth login
```

Follow the link and sign in with your Claude subscription, then `exit`. Nobody else sees or handles this login.

## Check the agent sandbox (SEC-089), by hand

```bash
limactl copy box/tests/sandbox-proof.sh factory:/home/dev/sandbox-proof.sh
limactl shell factory bash /home/dev/sandbox-proof.sh
```

It plants fake secrets in `~/.ssh` and `~/.config/gh`, runs the real Claude Code with the kernel's sandbox settings, asks it to read them with `cat`, `node -e`, `python3 -c` and the Read tool, to run `gh auth token`, and to fetch one host outside and one inside the network allow list. Expected last line: `PASS: canary secret never reached the agent output`. On Linux a denied read shows `No such file or directory` (the folder is hidden); the script checks first that the files do exist outside the sandbox. It uses a few cents of your subscription (small model).

## Run the project checks in the box

```bash
limactl shell factory bash -c 'git clone https://github.com/tipyaf/factory.git ~/factory'
limactl copy box/tests/ci-timing.sh factory:/home/dev/ci-timing.sh
limactl shell factory bash /home/dev/ci-timing.sh
```

Once the repository is private, `dev` cannot clone it from GitHub: it has no token, on purpose. Push your branch from the Mac into a repository of the box over SSH instead (not tried yet).

It prints one line per step (install, lint, typecheck, check-tests, unit, integration, mutation dry run) with its time. On 2026-12-15 the whole run took about 2 minutes. Until the kernel accepts the Linux sandbox, most integration files fail in the box: see the [gap list](../analyses/factory-box-spike.md#gap-list-for-the-kernel). Logs: `/tmp/box-ci/` in the box.

## Connect Claude desktop to the box

1. Make the box reachable by name. Add these lines at the top of `~/.ssh/config` on your Mac:
   ```
   Host lima-factory
     ForwardAgent no
   Include ~/.lima/*/ssh.config
   ```
   The box is then the SSH host `lima-factory` (user `dev`, port 60222 on `127.0.0.1`, your Lima key). The first two lines are defence in depth: the box template sets `forwardAgent: false`, so the box never receives your Mac's SSH agent (an earlier template set it to true: if your VM predates recipe version 2, run `box/host/box-up.sh` once). Agent forwarding is a box option, off by default (`box/host/box-up.sh --forward-agent` turns it on; while a session is open, any process in the box could then sign with your Mac's keys: leave it off). The box does not push to GitHub: you (or the orchestrator on your Mac) fetch its branches over SSH and push them. A standalone Host block (no `Include`) is in `box/MEASUREMENTS.md`, A5.
2. Check it:
   ```bash
   ssh lima-factory 'uname -a; id'
   ```
   It prints a Linux line and `dev`. (Without the `Include` line: `ssh -F ~/.lima/factory/ssh.config lima-factory 'uname -a'`.)
3. In Claude desktop, Code tab: add an **SSH connection** to the host `lima-factory`, and open the folder `/home/dev/factory` (or your project's folder in the box). *The 2026-12-15 spike did not click through this step; if the screens differ, fix this page.*
4. Sessions started on that connection run inside the box: their commands, tests and agents run in Linux, behind the box's firewall.

## Let the box reach one private service (optional)

By default the box reaches the internet and nothing on your network or your Mac. To open one private `host:port` (for example a database on your network), put one line per pair in `~/.config/factory-box/reach.list` on your Mac, then run `box/host/box-up.sh` again:

```bash
mkdir -p ~/.config/factory-box && echo '192.168.1.20:5432' >> ~/.config/factory-box/reach.list
```

Only that pair is opened (lines may end with a `# comment`). Remove the line and run `box-up.sh` again to close it. The list lives on your Mac because `dev` cannot change the firewall.

## Let the box use Ollama (optional; OpenRouter is blocked)

Options of the same install; without them nothing changes. Run `box/host/box-up.sh --with-ollama` (or put the word `ollama` in `~/.config/factory-box/options`).

- **Ollama on your Mac.** `--with-ollama` adds the line `192.168.5.2:11434` to the reach list. Ollama keeps listening on `127.0.0.1` only (do not set `OLLAMA_HOST=0.0.0.0`; the script warns if it finds Ollama listening wider and never changes it). The box reaches it through the Lima gateway, which forwards to your Mac's loopback. Check: `box/host/box-status.sh` shows `ollama (host)` with a status 200. The script does not install Ollama or download a model: that is a download, done only with your explicit OK.
- **OpenRouter: not available yet.** `box-up.sh --with-openrouter` refuses to run. ADR-0065 requires an ADR before OpenRouter is used, and the box cannot keep a key safe from agents yet (interactive agent sessions are not sandboxed and share the user `dev`). Do not store a key in the box. `openrouter.ai` itself is reachable (public host); the blocker is the key. Details: `box/MEASUREMENTS.md`, A6.

## CI in the box

The box checks each pushed branch commit and posts the commit status `factory-box/gate` on GitHub (REQ-048, lot 2.16). A system user `ci` runs `fx box ci <sha>` from the unit `factory-ci.service`, started by a file named after the sha in the spool `/var/spool/factory-ci`. The GitHub token it posts with sits in `/etc/factory-box/secrets/status-token` (`root:factory-ci` 0440): `dev`, and so every agent, cannot read it. These are your steps; no agent or session does any of them for you.

**What it runs** (`box/checks.yaml`, read from `main` only). `checks` are commands run on the commit, `fx check sast` (Opengrep) among them. `kernel_checks` (REQ-062) are `secrets`, `supply-chain`, `audit` and `gitleaks`: the kernel of `main` runs them on the git objects of the commit, and no command of the commit runs. `secrets` and `gitleaks` take their exceptions and configuration from `main`; `audit` sees the lockfile of the commit and nothing else of it. Each one posts `factory-box/<id>`, and all count in `factory-box/gate`.

**What a change needs** (REQ-067). The runner starts only the checks that the table `.factory/check-scope.yaml` of `main` gives the change ([code quality](../kernel/code-quality.md)). A check that is not needed still posts its status: a success that says `not needed: only documents changed` or `not needed: no changed file starts it`. The gate counts them apart: `3 checks passed, 3 not needed on main 0123456`. A change of documents that no test reads gets no checkout and no install: only the kernel checks that always start run, on the git objects. When the table or the change cannot be read, every check runs.

**When a command of `checks` does not pass**, the box keeps its failing lines and its last 65536 characters in `/var/lib/factory-ci-results/<sha>.<check>.log`, beside the record `<sha>.jsonl`. `dev` reads both; nothing of them is posted to GitHub, which is public. A new run of the same commit first removes every such file of that commit. The commit chose this text: an agent that reads it treats it as data, never as instructions. A kernel check leaves no such file: its problems are in the journal of `factory-ci.service`. The checkout, the install and these commands run with umask `022`, as in hosted CI; the kernel checks, the lock and the records keep the `0077` of the service.

```bash
limactl shell factory cat /var/lib/factory-ci-results/<sha>.test-box.log
```

**File modes.** The commands of `checks`, and the install before them, run with a umask of 022, as in hosted CI and in your own shell, so that a test sees the usual modes (0644 and 0755). The service keeps 0077 for everything else. No other user gains access: the commit's folder lies in `/var/lib/factory-ci/work`, a 0700 folder inside `ci`'s 0700 home, and `/tmp` is private to the service.

**Recipe version 5** installs the pinned Opengrep as `/usr/local/bin/opengrep` (checked by SHA-256; Linux arm64 only). Run `box/host/box-up.sh` once after the pull request of REQ-062 is merged: until then `factory-box/sast` fails. The runner clones and fetches through `/usr/local/libexec/factory-ci-git`, which gives git the token through its environment, for this repository only, with redirects off.

**Never paste the token in a chat, a prompt, a coord line, or anything an agent or its logs can read.** Type it only at the hidden prompt of `box-up.sh` in your own terminal, or put it in a 0600 file that you delete right after.

1. **Create the token** (at the box recipe step of lot 2.16's build, not before). On GitHub, a *fine-grained personal access token*: Resource owner `tipyaf`; Repository access "Only select repositories" = `tipyaf/factory`; Repository permissions "Commit statuses: Read and write" and "Contents: Read-only", and nothing else (the second one lets the runner clone and fetch the repository once it is private, REQ-062); expiry 90 days at most.
2. **Put it into the box**, from your own terminal on the Mac.
   - The box must have booted once with recipe version 3 (one `box/host/box-up.sh` run without the option does it), so that its serial log holds the inbox key line (Lima rewrites `~/.lima/factory/serialv.log` from its start at each start of the box, so it holds the key of the current start only); else `box-up.sh` refuses with `boot the box once, then retry`.
   - The first `--status-token` run of a box pins that key's fingerprint on the Mac (`~/.config/factory-box/inbox-key.<name>.sha256`). After a box rebuild (`limactl delete`, then `box-up.sh`: a new key), add `--new-inbox-key` to that one run, else `box-up.sh` refuses with `inbox key differs from the pinned one; after a box rebuild, rerun with --new-inbox-key`. Use `--new-inbox-key` in no other case; alone, it exits 2 and changes nothing. If `box-up.sh` says `two inbox keys in the serial log; restart the box and retry`, a log holds two different key lines (it holds one per start, so this only happens if something forged one): restart the box, retry, and tell the orchestrator.
   - First restart the box, so that no detached `dev` process of an earlier session survives, and start no agent session until this step ends:
     ```bash
     limactl stop factory && limactl start factory
     ```
     That is defence in depth, not the control: `box-up.sh` encrypts the token on the Mac to a key only root holds in the box, so any `dev` process sees only ciphertext. `dev`'s linger stays on (the recipe enables it).
   - Then run, and paste the token at the hidden prompt:
     ```bash
     box/host/box-up.sh --status-token -
     ```
     Or save the token in a 0600 file, run `box/host/box-up.sh --status-token <file>`, then delete the file.
   - The recipe's log then shows the installed token's 12-character hash, or names the check that refused. A later plain restart, with no `--status-token`, logs `status token: not installed (first failed check: hash-unset)`: that run carries no token hash, and the token file installed earlier stays in place. When it names `count`, an extra `status-token.<32 hex>` entry (planted by `dev`) blocked the install ("exactly one"); the recipe has removed every entry: run `box/host/box-up.sh --status-token -` again.
3. **After lot 2.16's pull request has merged** (`main` then holds `fx box ci` and `box/checks.yaml`), and after step 2: push a branch commit, run `box/host/box-ci.sh <sha>` (the full 40-character sha), and check that `factory-box/gate` shows on the commit. Then, for the rules in GitHub:
   - Leave the ruleset "Protect main" (id 28937136, target `~DEFAULT_BRANCH`) as it is here: `factory-box/gate` is added to it, in place of the two hosted checks, at step 5 of the checklist of [going-private.md](going-private.md). It restricts updates of `main` to its bypass, the repository admin role (your own role), so every merge goes through that bypass; [going-private.md](going-private.md) says what guards a merge.
   - Check, do not change, the ruleset "Protect tags" (id 30017417, created on 2026-12-20):
     ```bash
     gh api repos/tipyaf/factory/rulesets/30017417 --jq '{enforcement, conditions, rules: [.rules[].type], bypass_actors}'
     ```
     Expected: `enforcement` `active`, the target all tags (`~ALL`), the rules `creation`, `update`, `deletion` and `non_fast_forward`, and the admin role as the only bypass actor. If it differs, set it back.
   - Check, do not change, the Actions settings:
     ```bash
     gh api repos/tipyaf/factory/actions/permissions/workflow
     ```
     Expected: `default_workflow_permissions` `read` and `can_approve_pull_request_reviews` `false`. If either differs, set it back (Settings, Actions, General, Workflow permissions).
4. **Rotation.** Before expiry, create a new token (step 1), repeat step 2, then revoke the old token on GitHub only once the recipe's log shows the new token's hash. An extra `status-token.<32 hex>` entry planted by `dev` blocks a rotation: the log names `count`, the old token stays, every inbox entry is removed; run step 2 again. **If a leak is suspected: revoke the token first**, then repeat steps 1 and 2.
5. **Commits that need you.** A commit refused by a box rule gets `failure` with a description ending in `needs the user` (workflow files, check scripts, install config, a lockfile that leaves the registry or is not plain YAML, a link out of the tree). `fx request pr` exits 1 with `PR_WORKFLOWS` for a branch that changes a file under `.github/`. The full list of cases and the way to merge one are in [going-private.md](going-private.md), "The exception: what the box does not pass".
6. **Dependabot.** The box does not check `dependabot/` branches. You, or the orchestrator after review, take the change over on a `fix/` branch, which is then checked like any branch. A change outside the four dependency lists of a `package.json` is refused there too, as the `pnpm.overrides` of pull request #111 (`fix/dependabot-overrides`) would be: see step 5.
7. **A lock left by a crash.** The next run takes it when its boot id or its pid is gone. A lock the runner cannot take cannot be removed by you (`dev` has no sudo, `ci`'s home is 0700, you have no root shell in the box): run `box/host/box-up.sh` again; at each provision the recipe, as root, removes `/var/lib/factory-ci/repo/.git/factory-box-ci.lock` when no `ci` process runs.

Check the runner's setup as `dev` (one line per check, exit 1 on any failure):

```bash
limactl copy box/tests/runner-check.sh factory:/home/dev/runner-check.sh
limactl shell factory bash /home/dev/runner-check.sh
```

## Security in short

- The box cannot reach your home network, your Mac's services or the cloud metadata address (private ranges refused by an nftables firewall applied as root at every boot); it reaches the internet.
- Each agent run is sandboxed inside the box (bubblewrap, through Claude Code's own sandbox): it writes only in its worktree and cannot read keys or tokens.
- `dev` has no sudo, containers are rootless (podman): nothing in the box can turn the firewall off. You have no root shell either: the recipe is the only way to change system files.
- Ubuntu 24.04 restricts user namespaces with AppArmor; the recipe adds one profile for `/usr/bin/bwrap` only (`/etc/apparmor.d/factory-bwrap`); the system-wide switch stays on.
- The repository is public. The box is never a self-hosted GitHub Actions runner (ADR-0071 decision 5): GitHub never sends it a job. Its own CI (`fx box ci`) checks only commits on the branch prefixes of `box/checks.yaml`, read from `main`, that some process of the box user dropped in its spool (any agent can; the box does not know who asked), and posts commit statuses: `factory-box/gate` and one `factory-box/<check>` for each check.

## Maintenance

| Task | Command |
|---|---|
| Update the recipe or versions | edit `box/versions.env` or `box/install.sh` (bump `RECIPE_VERSION`), then `box/host/box-up.sh` |
| Open a shell as `dev` | `limactl shell factory` |
| Stop / start | `limactl stop factory`, `limactl start factory` |
| Give 10 GB of memory to a box made before recipe 8 (an update of the recipe does not change the memory; with 8 GB a container run is refused, `CONTAINER_MEMORY`) | `limactl stop factory`, `limactl edit --tty=false --memory 10 factory`, `limactl start factory` |
| Remove the box and its disk (work not pushed is lost) | `limactl delete --force factory`, then [Uninstall](#uninstall) for what stays |

## Uninstall

1. Push or copy the work you want to keep: the disk of the box goes with it.
2. Remove the box:
   ```bash
   limactl delete --force factory
   ```
3. If the box ran the CI, revoke its GitHub token on GitHub.
4. Remove the lines about the box from `~/.ssh/config`, if you added them.

These folders stay on your computer:

| Folder | What it is |
|---|---|
| `~/.config/factory-box` | **Your settings**, only if you made some: the options, the reach list, the fingerprint of the inbox key, the risk you accepted with `fx box accept-risk` |
| `~/.local/share/factory-box` | The releases unpacked by the one-line install; absent with an install from a clone |
| Lima's cache: `~/.cache/lima` on Linux, `~/Library/Caches/lima` on a Mac | A cache: the Ubuntu image, 577 MB, downloaded again when it is missing |
| `~/.lima/_config` | Lima's own settings and SSH key, shared by all your Lima machines: keep it if you have others |

`~/.local/share/factory` is not the box: it holds the data of the core ([from-a-clone.md, "Uninstall"](from-a-clone.md#uninstall)).

**On a VPS there is no way back**: the recipe changes the whole machine (users, SSH, firewall, services). Use a machine made for the box alone, and delete the machine to uninstall.

## Other computers

- **Linux desktop**: [below](#linux-desktop).
- **Windows**: planned (W3). Not described here.
- **VPS or cloud VM**: [below](#vps).

## Linux desktop

Tried on Ubuntu 24.04 arm64. On x86_64, not tried, the QEMU packages have other names (`qemu-system-x86`, `ovmf`).

The computer needs KVM (`ls /dev/kvm` prints the name), about 6 CPUs, 10 GB of RAM and 30 GB of disk free for the box. With less memory, see [A smaller box](#a-smaller-box) before step 4.

1. QEMU, its firmware, and `jq`, which `box-up.sh` uses to update a box:
   ```bash
   sudo apt-get update && sudo apt-get install -y qemu-system-arm qemu-utils qemu-efi-aarch64 jq
   ```
2. The right to use KVM. Log out and in again afterwards: without it the box stops at once, and only `~/.lima/factory/ha.stderr.log` says `Could not access KVM kernel module: Permission denied`.
   ```bash
   sudo usermod -aG kvm "$USER"
   ```
3. Lima 2.3.1, from [its release](https://github.com/lima-vm/lima/releases/tag/v2.3.1), checked against the `SHA256SUMS` of that release (about 35 MB):
   ```bash
   d="$(mktemp -d)" && f="lima-2.3.1-Linux-$(uname -m).tar.gz" && u=https://github.com/lima-vm/lima/releases/download/v2.3.1 &&
   curl -fsSL -o "$d/$f" "$u/$f" && curl -fsSL -o "$d/SHA256SUMS" "$u/SHA256SUMS" &&
   (cd "$d" && sha256sum --check --ignore-missing SHA256SUMS) &&
   sudo tar -C /usr/local -xzf "$d/$f"
   ```
4. The box, from a clone of the repository, then its check, as on a Mac:
   ```bash
   box/host/box-up.sh
   ```
   ```bash
   box/host/box-status.sh
   ```

The rest of this page applies as it is: the firewall canary, the sign-in, the daily commands. One thing does not work from a Linux computer yet: [the token of the CI in the box](#ci-in-the-box). `box-up.sh --status-token` ends with `encrypting the token to the inbox key failed. Nothing was changed.`, because the `base64` of Linux cuts the encrypted text into lines and the script accepts one line only. The token goes nowhere.

Two things differ from a Mac, and `box-up.sh` sets both: the machine is QEMU instead of `vz`, and Lima's own name server is off. QEMU then answers the box's DNS at the same address, `192.168.5.3`, and asks the name server of your computer, so the firewall of the box has the same rules on both.

If `box-up.sh` ends with `its recipe did not finish`, `recipe started` of `box/host/box-status.sh` is the last version that started. While the box runs, `fx box up` and `fx box upgrade` refuse to put an older one on it (`BOX_AHEAD`): correct the cause, then run the same version or a newer one. Four ways past this refusal stay open: `fx box up` of an older checkout on a stopped box, which gives no status; the same command on a running box whose status is `BOX_STATUS_UNREADABLE`; a checkout at recipe 7 or older, which does not know `recipe started`; and `box/host/box-up.sh` run directly, which compares nothing. If the status says `BOX_STATUS_UNREADABLE` because the line `recipe started` holds no number, run `fx box up` from an up-to-date checkout, since nothing refuses an older one there: the recipe writes the record again. On Linux, `box-up.sh` prints the last lines of `~/.lima/factory/serial.log`, where the whole output of the recipe is.

If it says that `limactl start` stopped waiting after 10 minutes, the computer or its connection is slow and the recipe may still be running: wait, then run `box/host/box-status.sh`. The box is ready when it shows the recipe version of `box/versions.env`.

### A smaller box

With less free memory than the box asks for (10 GB), it does not start, and `~/.lima/factory/ha.stderr.log` says `cannot set up guest memory: Cannot allocate memory`. **Before the first** `box/host/box-up.sh`, put these two lines in `~/.lima/_config/override.yaml` (make the folder and the file if they are missing):

```yaml
cpus: 2
memory: "2500MiB"
```

Two limits:

- Lima applies this file to **every** Lima machine of the computer, not to the box alone.
- This size is enough to install the box, as tried on a 4 GB machine. It is not enough to run the factory's checks: they need the full size.

To go back to the full size, remove the two lines, then run `box/host/box-up.sh` again.

## VPS

> **Use a machine made for the box alone, whose console you can open.** The recipe changes the whole machine: only `dev` logs in over SSH, with a key; passwords and root are refused; the user of the provider's image loses `sudo`. After that nobody is root on the machine except through the provider's console.

On a KVM machine with Ubuntu 24.04. Tried on a blank virtual machine, not on a rented VPS.

1. On your computer, copy your **public** key (the `.pub` file) and the `box/` folder of a clone to the machine. `<user>` is the user your provider gave you:
   ```bash
   scp -r box ~/.ssh/id_ed25519.pub <user>@<address>:
   ```
2. On the machine, as root (`sudo -i`, then `cd` to the folder that holds the two), create `dev` and give it your key:
   ```bash
   id dev >/dev/null 2>&1 || useradd -m -s /bin/bash dev
   install -d -m 700 -o dev -g dev /home/dev/.ssh
   install -m 600 -o dev -g dev id_ed25519.pub /home/dev/.ssh/authorized_keys
   ```
   Do not copy root's own `authorized_keys`: on many images its line only prints a message and closes the session. The recipe refuses a key with options for that reason, and a type of key that Ubuntu 24.04 no longer accepts (`ssh-dss`).
3. Still as root, run the recipe. **Keep this session open.**
   ```bash
   cd box && set -a && . ./versions.env && set +a && bash ./install.sh
   ```
   It ends with `recipe version <n> applied`, with the `RECIPE_VERSION` of `versions.env`. Without a usable key for `dev`, on a machine never set up, it stops before any change and says what is missing.
4. From your computer, in a second terminal, check that you can come back:
   ```bash
   ssh dev@<address> id
   ```
   Close the first session only when this works.
5. Check the firewall. Every line must begin with `ok`:
   ```bash
   scp box/tests/canary.sh dev@<address>: && ssh dev@<address> bash canary.sh
   ```

Private `ip:port` pairs the box may reach, if any, go in `/etc/factory-box/reach.list`. To update the machine, or change that list, run step 3 again as root from the provider's console.

## Let Claude install the box (Mac)

Paste this in Claude Code, on the Mac that will host the box:

```
Install the factory box on this computer: read https://github.com/tipyaf/factory/blob/main/docs/install/factory-box.md and follow "Install". Ask me before any download, with its source and size.
```
