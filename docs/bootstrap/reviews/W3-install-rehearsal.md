# Rehearsal of the installation on a blank Linux machine (W3, lot 3.14, UN-36)

- Date: 2026-12-24. Repository: `main` at `94d5175c6e17d6f4bf0aa6a4a713777c95012156`, cloned over https with no login.
- Machine: a new virtual machine, stock Ubuntu 24.04.5 arm64, 2 CPUs, 4 GiB of memory, 30 GiB of disk, nothing of the host mounted or copied.
- Method: the README and `docs/install/factory-box.md` followed word for word. Nothing in the product was changed: every correction below was tried in a throw-away copy. No credential was used, no paid run: 0 USD.
- Places of the gaps: decided by the orchestrator on 2026-12-24, within the user's decision on UN-36 ([04-user-needs.md](../04-user-needs.md)). A1 to A5 and B1 to B4: lot 3.17 (W3). B5 to B12 and D: corrected in the pull request that adds this report. C: checked in W4 on a real Linux computer.
- This page is the record of that day; it is not updated when a gap is closed. Lots: [03-waves.md](../03-waves.md).
- Time: 1 h 20 min from the creation of the machine to the last test, of which about 13 min were a wait for another job on the same computer.

## Conclusion

A newcomer on Linux cannot install the box with the documents of that day, on a desktop or on a VPS.

- **Desktop (Lima).** Two settings of the VM template stop it, and both are small to correct: with them changed in a copy, the box was created and passed all its firewall and runner checks.
- **VPS.** The written command does not start. Once started another way, the recipe works, then nobody can log in to the machine any more. This is the most serious gap: on a real VPS, only the provider's console would be left.
- **False success.** `box-up.sh` said "the box is up" with exit code 0 while its recipe had failed.
- **From a clone**, the tools, `fx` and the core work, once the newcomer has found by themself how to install the toolchain.

## A. What blocks a new user

| # | Where | What happens (exact message) | Cause | Proposed correction | Place | Effort |
|---|---|---|---|---|---|---|
| A1 | `box/host/box-up.sh` on Linux | `failed to create driver instance: unknown or unsupported VM type: vz`, exit 1 | `box/lima/factory.yaml` fixes `vmType: vz`, which exists on macOS only. The README says "Works today (Mac or Linux with Lima)" | `box-up.sh` sets `vmType` from the host: `vz` on macOS, `qemu` on Linux | lot 3.17 | small |
| A2 | The same, once A1 is corrected | In the VM's `serial.log` only: `Could not resolve host: github.com`, then `runner clone failed: a private repository needs the status token`. No DNS in the box, no CI units | PROVED: with QEMU, Lima redirects the box's DNS (`192.168.5.3:53`) to a random port of the gateway `192.168.5.2`, and the recipe's own firewall refuses that private address | `hostResolver.enabled: false` in the template for QEMU. Tried: the only change between a box that fails and a box where every check passes | lot 3.17 | small |
| A3 | `box-up.sh` when the recipe fails | `box 'factory' is up`, exit 0; `box-status.sh` shows `recipe version : none` and also exits 0 | `limactl start` exits 0 when the recipe fails (the recipe's own comment says so) and `box-up.sh` does not look at the recipe version | At its end, `box-up.sh` compares the recipe version of the box with its own, and fails with the last lines of the recipe's log. `fx box status` already does this check | lot 3.17 | small |
| A4 | VPS recipe, `./install.sh` as root | `./install.sh: Permission denied`, exit 126 | The file is not executable in git (mode 100644) | Write `bash ./install.sh` in the document, or make the file executable | lot 3.17 | small |
| A5 | VPS recipe, once started with `bash` | `recipe version 5 applied`, then every new SSH login is refused: `Permission denied (publickey)` for the user who installed it, for `dev` and for root | PROVED with a login before (accepted) and after (refused). The recipe allows only `dev` over SSH, refuses passwords and root, removes the sudo rights given by cloud-init, and never gives `dev` a key. The document says nothing of it, and its next step, "as `dev`, run `canary.sh`", cannot be done | The recipe refuses to touch SSH while `dev` has no key in `authorized_keys`; the document gives the command that installs that key first. Until then, the document must carry a warning | the warning at once, the recipe in lot 3.17 | small |

## B. What a document must say

| # | Document | Missing | What the newcomer meets | Proposed correction | Effort |
|---|---|---|---|---|---|
| B1 | factory-box.md, "Linux desktop" | How to install Lima without Homebrew | `brew: command not found` | The official archive of Lima, with version and checksum (2.3.1 worked) | small |
| B2 | same | QEMU, and the arm64 firmware package | `could not find firmware for aarch64` when `qemu-efi-aarch64` is missing (it is a recommended package: a plain `apt install` brings it) | `sudo apt install qemu-system-arm qemu-utils qemu-efi-aarch64` (arm64; the x86_64 packages were not tried) | small |
| B3 | same | The user must be in the group `kvm` | Only "exiting" on screen; `Could not access KVM kernel module: Permission denied` in `~/.lima/factory/ha.stderr.log` | `sudo usermod -aG kvm "$USER"`, then a new login | small |
| B4 | same | What to do on a small machine | `cannot set up guest memory: Cannot allocate memory` with 8 GiB asked on 4 GiB | State 8 GiB as a need of the box alone, and which two lines to lower. 2 CPUs and 2.5 GiB were enough to install the box, not to run its checks (see C) | small |
| B5 | README, "Getting started" | How to get Node 26 and pnpm 10 | `pnpm: command not found`; then `libatomic.so.1: cannot open shared object file` with the official Node 26; no `corepack` in Node 26 | Three lines for Ubuntu: `apt install libatomic1`, the Node archive with its checksum, `npm install -g pnpm@10` | small |
| B6 | README | How to type `fx` from a clone | `fx: command not found` | One line: `pnpm exec fx <command>`. Also `fx --help` answers `unknown option: --help` | small |
| B7 | README | The memory the checks need | On 4 GiB: `pnpm unused` ends with `RangeError: Array buffer allocation failed` (its parser asks for one block of about 6 GiB, more than the machine has); a lint test is killed by the kernel (`Out of memory`, proved in the kernel log) | State a minimum: 8 GiB, a HYPOTHESIS from the size of that block, not tried | small |
| B8 | README | What `pnpm test:linux` needs | 26 sandbox tests fail outside the box; the message seen is `/usr/bin/bwrap is missing`. Ubuntu's own package (0.9.0) is older than the 0.12.0 the kernel asks for | Say "run it in the box", or skip these tests with a clear reason when `bwrap` is missing | small |
| B9 | README | gitleaks on Linux, and Opengrep | `brew` only; `SAST_BINARY_MISSING` for `fx check sast` | Name both, with the release and its checksum; the box brings both | small |
| B10 | README | That some commands ask for the box or for an accepted risk | `BOX_RISK_NOT_ACCEPTED` for `fx schedule run` and `fx state sync`. Not accepted here: a person decides | One sentence beside these commands | small |
| B11 | factory-box.md | Uninstall | Only `limactl delete --force factory` is given | See section D | small |
| B12 | README | That the core exists and how to start it | Found only in `docs/core/` | One line with the link | small |

## C. What stays unproved

- The box on a real Linux computer. Here the host was itself a virtual machine, with nested KVM.
- The box at its documented size (6 CPUs, 8 GiB): this machine is too small. All times are therefore indicative.
- x86_64: nothing here was run on it. Windows: nothing.
- Everything after `claude auth login`: the agent sandbox proof, Claude desktop over SSH, a real `fx story` run. It needs a person's account.
- The checks of the project in the box, in full. With 2 CPUs and 2.5 GiB, the sandbox tests gave 67 passed, 24 skipped, 3 failed. Two failures are time limits (180 s and 900 s). The third asks for a package from the registry (`INSTALL_NEEDS_NETWORK`); HYPOTHESIS: it expects a package store already filled, as on the developer's machine. `pnpm unused` fails for memory as in B7, and `fx check sast` ended with `SAST_TIMEOUT`. To run again in a box of the documented size.
- The VPS recipe after its end: nobody could log in, so `canary.sh` and `runner-check.sh` were not run there. And this was a local machine, not a real VPS.
- `fx box ci` with a token: no token was created.
- One stall: the first `pnpm install` in the box did not end in 85 s, with three other checks beside it; the second ended in 4 s. Cause not found.

## D. Uninstall and second install

| Step | Result | Gap and proposed correction |
|---|---|---|
| Remove the box (`limactl delete --force factory`), make it again | works, 133 s; done twice | none |
| `box-up.sh` again on a finished box | works, 41 s here (the document says about 10 s), all checks pass again, the clone in the box is kept | none |
| Remove the clone, clone and install again | works, 16 s; the core finds its data again and says `current` | none |
| What stays after both removals | `~/.local/share/pnpm` (647 MB), `~/.cache/lima` (577 MB), `~/.local/share/factory` (30 MB: the core's database and its list of checkouts), `~/.npm` (11 MB), `~/.lima/_config`, and `~/.config/factory-box` when options were set | No text says it. A section "Uninstall" with this list, saying which folder holds data (`~/.local/share/factory`) and which are only caches |
| Uninstall on a VPS | not tried | The recipe changes the whole machine (users, SSH, firewall, services) and has no way back. The document must say: use a machine made for the box alone, and delete the machine to uninstall |

## What worked, for the record

`pnpm install` (6 s), `pnpm lint` (33 s), `pnpm typecheck` (2 s), 1825 unit tests, 786 integration tests, and the core (`migrate`, `import`, `status`, `live`, `serve`, clean stop). Box with A1 and A2 corrected: 133 s, recipe version 5, `canary.sh` 11 of 11 `ok`, `runner-check.sh` `PASS`, `fx box status` `box 5, repository 5`.

Already known, not counted: no release and no signing key (the one-line install answers 404), private packages, the scheduler refused on Linux.
