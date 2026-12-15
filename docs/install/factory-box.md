# Install the factory box

> **Status: planned.** The design is [ADR-0071](../decisions/ADR-0071-factory-box-linux-sandbox.md). The install script and the `fx box` commands do not exist yet; the spike and the install request fill in the exact commands below and turn this page into the reference. Until then, do not run anything from this page.

The factory box is the Linux machine (Ubuntu 24.04) where the factory's agents, tests and CI checks run. You keep using your own computer and Claude desktop; they reach the box over SSH. The same box recipe works on your laptop and on a server.

## Before you start

| You have | The box is | You need |
|---|---|---|
| A Mac (Apple silicon or Intel) | a Lima VM on the Mac | macOS 13+, [Homebrew](https://brew.sh), about 4 CPU, 8 GB RAM and 30 GB disk free for the box |
| A Linux computer | a Lima VM on it | KVM (`/dev/kvm` usable by your user), same resources |
| A Windows computer | a WSL2 distribution | Windows 10 22H2 or 11, virtualization on in the firmware |
| A VPS or cloud VM | the machine itself | Ubuntu 24.04, KVM-based (not OpenVZ or LXC), SSH key login, 4 vCPU, 8 GB RAM, 30 GB disk |

The box never needs a password of yours. You sign in to Claude yourself inside the box, and git uses your SSH key through agent forwarding.

## Install

The one-line install (planned):

```bash
curl -fsSL https://raw.githubusercontent.com/tipyaf/factory/main/scripts/install.sh | bash
```

What it will do, per platform:

1. Check the prerequisites above and tell you the exact line to install what is missing.
2. **Mac / Linux**: install Lima if missing (Homebrew on Mac), then `fx box up`: create the `factory` VM from the Ubuntu cloud image (SHA-256 checked), host folders not mounted.
   **Windows**: `fx box up` creates the `factory` WSL2 distribution.
   **VPS**: run the script on the VPS itself; it applies the box recipe to that machine.
3. Apply the box recipe as root, once: toolchain (Node, pnpm, git, gitleaks, Claude Code, bubblewrap, socat, rootless Docker), the user `dev` without sudo, the firewall (private networks and cloud metadata refused, internet allowed) and its canary, SSH key-only.
4. Clone the factory (or your project) inside the box, as `dev`.
5. Print what to do next: sign in to Claude, connect Claude desktop.

Run it again at any time: it repairs or updates the box (`fx box upgrade` does the same).

Rather let Claude do it? Paste this in Claude Code, on the computer that will host the box:

```
Install the factory box on this computer: read https://github.com/tipyaf/factory/blob/main/docs/install/factory-box.md and follow "Install". Ask me before any download, with its source and size.
```

## Sign in to Claude inside the box

```bash
fx box shell          # or: ssh factory-box
claude login          # opens a link: sign in with your Claude subscription
```

## Connect Claude desktop to the box

1. Make the box reachable by name. **Mac / Linux (Lima)**: add this line at the top of `~/.ssh/config`:
   ```
   Include ~/.lima/*/ssh.config
   ```
   The box is then the SSH host `lima-factory`. **VPS**: add a `Host factory-box` entry with its address, your user `dev` and your key. **Windows (WSL2)**: the box is reached through `wsl -d factory`; the install prints the SSH entry to use.
2. Check it: `ssh lima-factory 'uname -a'` prints a Linux line.
3. In Claude desktop, Code tab: add an **SSH connection** to that host, and open the folder `/home/dev/factory` (or your project's folder in the box).
4. Sessions you start on that connection run inside the box: their commands, tests and agents run in Linux, behind the box's firewall.

## Check the box

```bash
fx box status         # recipe version, firewall on (canary), sandbox ready, Claude signed in
```

## Security in short

- The box cannot reach your home network or your computer's services (private ranges refused); it reaches the internet.
- Each agent run is sandboxed inside the box (bubblewrap): it writes only in its worktree and cannot read keys or tokens.
- `dev` has no sudo, and Docker is rootless: nothing in the box can turn the firewall off.
- The box never runs as a CI runner for a public repository and never runs code from pull requests it did not create.
