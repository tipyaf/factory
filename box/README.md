# Factory box recipe

The recipe of the factory box (ADR-0071): a Linux machine (Ubuntu 24.04) where the factory's agents, tests and CI checks run. Install guide: `docs/install/factory-box.md`. Measurements and gaps: `docs/analyses/factory-box-spike.md`.

| File | Role |
|---|---|
| `versions.env` | Pinned versions and SHA-256 of Node, pnpm, Claude Code, gitleaks, Opengrep; `RECIPE_VERSION` (bump on any change) |
| `install.sh` | The recipe. Runs as root in the box, every boot; idempotent. Packages, toolchain, user `dev` without sudo, SSH key only, AppArmor profile for bubblewrap, nftables firewall (wall 1) |
| `lima/factory.yaml` | Lima template: 6 CPU, 10 GB, 30 GB, no host mounts, Ubuntu image pinned by SHA-256 |
| `host/box-up.sh` | On the Mac or Linux host: create or update the VM and apply the recipe (`versions.env` + `reach.list` + `install.sh`); options `--with-ollama`, `--forward-agent` (off by default), `--with-openrouter` (blocked), `--status-token <file>` or `-` (install the CI status token, encrypted to the box's inbox key; `--new-inbox-key` only after a box rebuild) |
| `host/box-status.sh` | Recipe version (the last one that finished, and the last one that started), firewall, node, Claude Code, bubblewrap probe, sudo check, Ollama and OpenRouter reachability |
| `host/box-secret.sh` | **Blocked for every name** (exit 3): the box stores no general secret; the one exception is the CI status token, which only `host/box-up.sh --status-token` installs (root-owned, read by the CI runner user `ci`; REQ-048) |
| `host/box-ci.sh` | On the host: queue a box CI run for a commit sha (REQ-048). In the box, `/var/lib/factory-ci-results/<sha>.jsonl` holds its record and `<sha>.<check>.log` the failing lines and last lines of each command of `checks` that did not pass (readable by `dev`, never posted to GitHub). These commands run with a umask of 022, as in hosted CI, not the service's 0077 |
| `checks.yaml` | The checks `fx box ci` runs, in order, and the branch prefixes it checks; read from `main` only (REQ-048) |
| `MEASUREMENTS.md` | Capacity, timing, Desktop access and Ollama/OpenRouter measurements, ARTEX decisions |
| `tests/template-check.sh` | Fails if the Lima template enables SSH agent forwarding (run by `box-up.sh`) |
| `tests/secret-blocked-check.sh` | Fails unless `box-secret.sh` (any name) and `box-up.sh --with-openrouter` refuse |
| `tests/canary.sh` | Firewall canary (run in the box) |
| `tests/runner-check.sh` | Checks the CI runner as `dev`: users, groups, units (`factory-ci.path` enabled, `factory-ci.service` static), sysctl, and the console device `dev` must not write (run in the box, REQ-048) |
| `tests/sandbox-proof.sh` | SEC-089 proof with the real Claude Code (run in the box, needs `claude auth login`) |
| `tests/container-proof.sh` | Proof of the container runner (REQ-061, ADR-0073) with the real kernel, Podman and Claude Code against a fake API: no login, no paid run (run in the box as `dev`, about 5 minutes; result in `MEASUREMENTS.md`, A7) |
| `tests/ci-timing.sh` | Runs the CI commands of the factory repo in the box and times them |

To change what the box contains: edit `install.sh` or `versions.env`, bump `RECIPE_VERSION`, run `box/host/box-up.sh`.
