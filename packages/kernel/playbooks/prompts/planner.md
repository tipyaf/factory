Write the breakdown of request {{request}}. You may only change the files of these paths:

{{writable}}

## Request ({{request-path}})

{{request-text}}

## Needs

Each item of the Scope is a need, numbered here; do not number them yourself.

{{needs}}

## Components

{{components}}

## Rules{{rules}}

## What to write

- Read `docs/bootstrap/02-spec-format.md` for the format of the breakdown and of the checklist.
- Write `breakdown.md`: one story per deliverable of the Scope, on one component, listing the needs it serves.
- Write `checklists/breakdown.yaml`.
- You must change no part of request.md and create no link.
- Name no file a story will change: the architect does.
- Check your files with `fx spec check .factory/requests/{{request}}` until it reports no problem, and run no gate: the kernel runs every gate after your run.
