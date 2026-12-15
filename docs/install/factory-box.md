# Install the factory box

> **Status: Mac (Lima) tested on 2026-12-15; the rest is planned.** The design is [ADR-0071](../decisions/ADR-0071-factory-box-linux-sandbox.md); the measurements are in the [spike report](../analyses/factory-box-spike.md). The commands below were run on an Apple silicon Mac. The `fx box` commands, the one-line `scripts/install.sh`, Windows (WSL2) and VPS installs do not exist yet: [Other computers](#other-computers) says what is planned.

The factory box is the Linux machine (Ubuntu 24.04) where the factory's agents, tests and CI checks run. You keep using your own computer and Claude desktop; they reach the box over SSH.

## Before you start (Mac)

- macOS 13 or later, [Homebrew](https://brew.sh), about 6 CPU, 8 GB RAM and 30 GB disk free for the box.
- Two downloads, which you approve before they happen:
  - **Lima** (open-source VM manager, `brew install lima`, version 2.3.1 when tested, a few tens of MB).
  - **Ubuntu 24.04 cloud image** (arm64, about 577 MB, from `cloud-images.ubuntu.com`). Lima checks its SHA-256 against the value pinned in `box/lima/factory.yaml`, taken from Ubuntu's official `SHA256SUMS`.
- Inside the box the recipe downloads the toolchain with pinned versions and SHA-256 checks: Node, pnpm, gitleaks, Claude Code (about 290 MB), plus Ubuntu packages (git, gh, podman, bubblewrap, socat, nftables, ...).

The box never needs a password of yours. You sign in to Claude yourself inside the box.

## Install

From a checkout of the factory repository:

```bash
brew install lima
```

```bash
box/host/box-up.sh
```

It creates the VM `factory` (6 CPU, 8 GB, 30 GB, no folder of your Mac mounted), runs the recipe `box/install.sh` as root inside it, and starts it. First run: about a minute after the image is downloaded. Run it again at any time: it replaces the recipe stored in the VM, restarts the VM, and the recipe repairs or updates everything (about 10 seconds when nothing changed).

Check the box:

```bash
box/host/box-status.sh
```

Expected: recipe version, `firewall: active`, Node, Claude Code, `bwrap`, `userns (bwrap): ok`, `sudo for dev: no`.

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
claude login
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

## Security in short

- The box cannot reach your home network, your Mac's services or the cloud metadata address (private ranges refused by an nftables firewall applied as root at every boot); it reaches the internet.
- Each agent run is sandboxed inside the box (bubblewrap, through Claude Code's own sandbox): it writes only in its worktree and cannot read keys or tokens.
- `dev` has no sudo, containers are rootless (podman): nothing in the box can turn the firewall off. You have no root shell either: the recipe is the only way to change system files.
- Ubuntu 24.04 restricts user namespaces with AppArmor; the recipe adds one profile for `/usr/bin/bwrap` only (`/etc/apparmor.d/factory-bwrap`); the system-wide switch stays on.
- The box never runs as a CI runner for a public repository and never runs code from pull requests it did not create.

## Maintenance

| Task | Command |
|---|---|
| Update the recipe or versions | edit `box/versions.env` or `box/install.sh` (bump `RECIPE_VERSION`), then `box/host/box-up.sh` |
| Open a shell as `dev` | `limactl shell factory` |
| Stop / start | `limactl stop factory`, `limactl start factory` |
| Remove the box and its disk (work not pushed is lost) | `limactl delete --force factory` |

## Other computers

- **Linux desktop**: the same Lima steps (needs KVM). Not run yet; the recipe has x86_64 pins, untested.
- **Windows**: a dedicated WSL2 distribution running `box/install.sh`. Planned.
- **VPS or cloud VM**: copy `box/versions.env` and `box/install.sh` to the machine (KVM-based, Ubuntu 24.04) and run them as root (`cat box/versions.env box/install.sh | sudo bash`), then use the user `dev`. The reach list is `/etc/factory-box/reach.list`, edited as root. Not run yet.
- **One-line install and `fx box up | upgrade | status | shell`**: planned (request R-C).

Rather let Claude do it? Paste this in Claude Code, on the computer that will host the box:

```
Install the factory box on this computer: read https://github.com/tipyaf/factory/blob/main/docs/install/factory-box.md and follow "Install". Ask me before any download, with its source and size.
```
