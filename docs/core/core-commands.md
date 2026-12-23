# `core` command reference

The core (`packages/core`) keeps a database that is a copy of the state files ([ADR-0062](../decisions/ADR-0062-state-records-committed-with-landing.md)). The files stay the truth; the copy can be deleted and made again.

```
node packages/core/src/cli/main.ts <command> [--json] [--data <folder>]
```

The data folder is `~/.local/share/factory` without `--data`. It holds the database and `checkouts.yaml`, the list of the checkouts to read, written by hand:

```yaml
format: 1
checkouts:
  - path: /absolute/path/of/a/checkout
```

| Command | What it does |
|---|---|
| `migrate` | Creates the database, or brings its schema to the version of the code. The only command that does either |
| `import` | Reads every checkout of the list again and replaces the copy |
| `status` | Says whether the copy is up to date with the checkouts, and which commit of each one it holds |
| `export <folder>`, `compare <folder>` | Rehearsal of the switch of authority: writes the state files from the copy, then compares them with the checkouts |
| `live` | Copies the runs in progress (below) |

## `core live`

Each agent run has one file in `.fx/live` of its main checkout while it lives. `core live` reads these files in every checkout of the list and brings the table `live_runs` in line with them, in one transaction (REQ-061/S-5). It changes no other table, no file and no process, and it does one pass, then ends.

- **Before it**: `core migrate`, also after an update of the code (the table comes with schema version 2), then `core import`: the project of a checkout comes from the last import. A checkout that is not imported yet is `LIVE_NOT_IMPORTED`, and the others are still copied.
- **What is copied**: a run whose process lives, or whose process cannot be checked. A run whose process has ended is not.
- **What is removed**: a row whose process has ended, whose file is gone from a checkout that was read whole, or whose checkout an import gave to another project. A row that may be alive stays when its files cannot be read.
- **Output**: `live` (rows in the table) and `removed` (rows removed by this pass); both are `null` with `--json` when the pass was refused.
- **Problems**, each with the path of its checkout: `LIVE_NOT_IMPORTED`, `LIVE_CHECKOUT_ABSENT` (no folder there), `LIVE_FOLDER_UNSAFE` (`.fx/live` cannot be listed, or its owner or its rights are not safe) and `LIVE_RUN_INVALID` (a file that is not a live run, or a time limit that cannot be stored).
