# Use the factory from a clone

What a new computer needs to run the `fx` command, the checks and the core from a clone of this repository. The box, where the agents and the sandbox tests run, has its own page: [factory-box.md](factory-box.md).

> **Status.** On a Mac this is the developer's daily use. On Linux it was followed on a blank Ubuntu 24.04 (arm64) on 2026-12-24 ([report](../bootstrap/reviews/W3-install-rehearsal.md)). The x86_64 lines are not tried. Windows is not described.

## What the computer needs

- **Memory: 8 GiB, not tried.** On 4 GiB, `pnpm unused` ends with `RangeError: Array buffer allocation failed` (its parser asks for one block of about 6 GiB), and Linux killed a lint test for lack of memory. 8 GiB is a deduction from the size of that block, not a measure.
- **Node** `>=26.14.0 <27` and **pnpm 10**.
- **gitleaks**: the git hooks refuse a commit or a push without it.
- **Opengrep**, only for `fx check sast`; without it the command answers `SAST_BINARY_MISSING`.
- **Claude Code**, only to run agents (`fx story run` and the commands that start one).

The box installs all of these by itself. The steps below are for a computer used without it.

## Install the tools on a Mac

```bash
brew install node@26 gitleaks
npm install -g pnpm@10
```

These two lines were not tried on a blank Mac.

## Install the tools on Ubuntu 24.04

Run these from the root of the clone, in one terminal. The versions and the SHA-256 come from [`box/versions.env`](../../box/versions.env), the list the box itself uses; a file whose checksum differs is not installed. Everything goes into `~/.local`, except the two Ubuntu packages.

```bash
sudo apt-get update && sudo apt-get install -y libatomic1 xz-utils
```

Node 26 does not start without `libatomic1`, and it no longer brings `corepack`, so pnpm comes from npm:

```bash
. box/versions.env
case "$(uname -m)" in
  aarch64) a=arm64; node_sum=$NODE_SHA256_ARM64; gitleaks_sum=$GITLEAKS_SHA256_ARM64 ;;
  x86_64) a=x64; node_sum=$NODE_SHA256_X64; gitleaks_sum=$GITLEAKS_SHA256_X64 ;;
  *) a=unsupported; echo "no pinned tools for $(uname -m): stop here" ;;
esac
d="$(mktemp -d)"
mkdir -p ~/.local/opt ~/.local/bin
f="node-v$NODE_VERSION-linux-$a"
[ "$a" != unsupported ] &&
curl -fsSL -o "$d/$f.tar.xz" "https://nodejs.org/dist/v$NODE_VERSION/$f.tar.xz" &&
echo "$node_sum  $d/$f.tar.xz" | sha256sum --check &&
tar -xJf "$d/$f.tar.xz" -C ~/.local/opt &&
line="export PATH=\"\$HOME/.local/bin:\$HOME/.local/opt/$f/bin:\$PATH\"" &&
{ grep -qxF "$line" ~/.profile || echo "$line" >> ~/.profile; } &&
. ~/.profile &&
npm install -g "pnpm@$PNPM_VERSION"
```

gitleaks:

```bash
g="gitleaks_${GITLEAKS_VERSION}_linux_$a.tar.gz"
curl -fsSL -o "$d/$g" "https://github.com/gitleaks/gitleaks/releases/download/v$GITLEAKS_VERSION/$g" &&
echo "$gitleaks_sum  $d/$g" | sha256sum --check &&
tar -xzf "$d/$g" -C ~/.local/bin gitleaks
```

Opengrep, about 160 MB, optional. On Linux, `fx check sast` accepts arm64 only:

```bash
curl -fsSL -o "$d/opengrep" "https://github.com/opengrep/opengrep/releases/download/v$OPENGREP_VERSION/opengrep_linux_aarch64" &&
echo "$OPENGREP_SHA256_ARM64  $d/opengrep" | sha256sum --check &&
install -m 0755 "$d/opengrep" ~/.local/bin/opengrep
```

Another terminal finds these tools after a new login, which reads `~/.profile`.

## Install the repository and type `fx`

```bash
pnpm install
pnpm exec fx help
```

From a clone the command is `pnpm exec fx <command>`: `fx` alone is not on the `PATH`. The list of the commands is `fx help`; `fx --help` answers `unknown option: --help`.

**Commands that ask for the box.** Outside a box, `fx schedule run` and `fx state sync`, among others, answer `BOX_RISK_NOT_ACCEPTED`: they run project code or agents on your computer. Run them in the box, or accept that risk yourself, once, in a terminal with `fx box accept-risk`. No agent accepts it for you.

## What runs where

- `pnpm lint`, `pnpm typecheck` and `pnpm exec vitest run` (the unit tests) ran on the blank Ubuntu machine.
- **`pnpm test:linux` belongs in the box** ([how](factory-box.md#run-the-project-checks-in-the-box)). Outside it, 26 sandbox tests fail, with `/usr/bin/bwrap is missing`: the kernel asks for bubblewrap 0.12.0 or later, and the package of Ubuntu 24.04 is 0.9.0. The box builds the right version.
- `pnpm test` and `pnpm test:macos` need a Mac.

## Start the core

The core keeps a copy of the state files in a database and answers a read-only API on a local socket. Its page gives the commands, in their order (`migrate`, the list `checkouts.yaml`, `import`, `serve`): [core-commands.md](../core/core-commands.md).

## Uninstall

Stop `core serve` first if it runs (`Ctrl-C`). Then remove the clone: the work you did not push goes with it. These folders stay:

| Folder | What it is | Size seen on 2026-12-24 |
|---|---|---|
| `~/.local/share/factory` | **Data**: the core's database and `checkouts.yaml`, the list you wrote. The database can be made again from the clones; the list cannot | 30 MB |
| `~/.local/share/pnpm` on Linux, `~/Library/pnpm` on a Mac | Cache: the packages, shared with your other pnpm projects | 647 MB |
| `~/.npm` | Cache of npm | 11 MB |

On Linux, the tools installed above are in `~/.local/opt/node-v*` and `~/.local/bin` (`gitleaks`, `opengrep`), with one line in `~/.profile`.

The box and what it leaves on your computer: [factory-box.md, "Uninstall"](factory-box.md#uninstall).
