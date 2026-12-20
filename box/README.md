# Factory box recipe

The recipe of the factory box (ADR-0071): a Linux machine (Ubuntu 24.04) where the factory's agents, tests and CI checks run. Install guide: `docs/install/factory-box.md`. Measurements and gaps: `docs/analyses/factory-box-spike.md`.

| File | Role |
|---|---|
| `versions.env` | Pinned versions and SHA-256 of Node, pnpm, Claude Code, gitleaks; `RECIPE_VERSION` (bump on any change) |
| `install.sh` | The recipe. Runs as root in the box, every boot; idempotent. Packages, toolchain, user `dev` without sudo, SSH key only, AppArmor profile for bubblewrap, nftables firewall (wall 1) |
| `lima/factory.yaml` | Lima template: 6 CPU, 8 GB, 30 GB, no host mounts, Ubuntu image pinned by SHA-256 |
| `host/box-up.sh` | On the Mac or Linux host: create or update the VM and apply the recipe (`versions.env` + `reach.list` + `install.sh`); options `--with-ollama`, `--forward-agent` (off by default), `--with-openrouter` (blocked) |
| `host/box-status.sh` | Recipe version, firewall, node, Claude Code, bubblewrap probe, sudo check, Ollama and OpenRouter reachability |
| `host/box-secret.sh` | **Blocked for every name** (exit 3): the box stores no secret until its ADR, a runner user and a root-owned secrets folder exist |
| `checks.yaml` | The checks `fx box ci` runs, in order, and the branch prefixes it checks; read from `main` only (REQ-048) |
| `MEASUREMENTS.md` | Capacity, timing, Desktop access and Ollama/OpenRouter measurements, ARTEX decisions |
| `tests/template-check.sh` | Fails if the Lima template enables SSH agent forwarding (run by `box-up.sh`) |
| `tests/secret-blocked-check.sh` | Fails unless `box-secret.sh` (any name) and `box-up.sh --with-openrouter` refuse |
| `tests/canary.sh` | Firewall canary (run in the box) |
| `tests/sandbox-proof.sh` | SEC-089 proof with the real Claude Code (run in the box, needs `claude login`) |
| `tests/ci-timing.sh` | Runs the CI commands of the factory repo in the box and times them |

To change what the box contains: edit `install.sh` or `versions.env`, bump `RECIPE_VERSION`, run `box/host/box-up.sh`.
