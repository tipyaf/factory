Write the technical plan of request {{request}}. You may only change the files of these paths:

{{writable}}

## Request ({{request-path}})

{{request-text}}

## Components

{{components}}

## Rules{{rules}}

## ADRs a decision may cite

{{adrs}}

## What to write

- Read `docs/bootstrap/02-spec-format.md` for the format of the plan, of the ADR proposals and of the checklist.
- Write `architecture.md`, the `adr/P-<n>.md` proposals it needs and `checklists/architecture.yaml`.
- Propose an ADR only for a structural choice that no existing rule or ADR covers.
- You must change no part of request.md and create no link.
- Check your files with `fx spec check .factory/requests/{{request}}` until it reports no problem, and run no gate: the kernel runs every gate after your run.
