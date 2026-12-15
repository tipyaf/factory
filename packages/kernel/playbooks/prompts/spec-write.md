Write the stories of request {{request}}. You may only change the files of these paths:

{{writable}}

## Request ({{request-path}})

{{request-text}}

## Components

{{components}}

## Rules{{rules}}

## What to write

- Read `docs/bootstrap/02-spec-format.md` for the format of the stories and of the checklists.
- Write `stories/S-<n>.md` and `checklists/specs-S-<n>.yaml` for each story, and `checklists/specs.yaml` for the request.
- In `request.md`, change the ## Stories section only, to list the stories; the rest of the file stays as the human wrote it. Create no link.
- Check your files with `fx spec check .factory/requests/{{request}}` until it reports no problem, and run no gate: the kernel runs every gate after your run.
