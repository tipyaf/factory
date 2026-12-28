---
format: 1
request: REQ-075
---
## Modules
**The rule of the accepted addresses**, `packages/kernel/src/check/emails.ts` (pure, business logic). `isAcceptedIdentity` is the only place that decides on an identity. Today it asks for an `@` that is not the first character, then gives the address to `isAcceptedAddress`, which reads only what follows the last `@`. It now also asks that this `@` is the only one.

**What follows without a change.** Every identity goes through that function:
- `fx check emails --staged`: `src/loop/email-scan.ts` calls `identityProblems`;
- `fx check emails --commits`, so also the pre-push hook, CI and the box: `commitProblems` calls `identityProblems`;
- the identity check of `fx` before a command that can commit: `src/loop/identity.ts` calls `nextIdentityProblems`.

`signature` takes the text between the last `<` and the last `>`, so an address with two `@` reaches the rule whole.

**What stays as it is.** `isAcceptedAddress`, `addressesIn` and `maskAddresses` judge content. An address found in a text never holds two `@`: when a text holds two addresses joined this way, the first one, when its domain has a dot, is found and judged on its own.

## Interfaces
- `isAcceptedIdentity` — `(email: string | undefined) => boolean`, pure, signature unchanged. `true` only when `email` holds exactly one `@`, that `@` is not its first character, and `isAcceptedAddress(email)` is `true`. So `false` for `<name>@<private domain>@users.noreply.github.com`, for two accepted addresses joined the same way (`ada@example.com@users.noreply.github.com`) and for two `@` in a row (`ada@@example.com`); still `true` for `123+ada@users.noreply.github.com` and `ada@localhost`
- `identityProblems` — `(commit: string, who: "author" | "committer", email: string | undefined) => Problem[]`, pure, signature and message unchanged. `[]` for an accepted identity; else exactly one problem with the code `EMAIL_IDENTITY`, whose message holds `commit`, `who`, `***@***` and the two correcting commands, and no part of `email`
- `nextIdentityProblems` — `(emails: Readonly<Record<"author" | "committer", string | undefined>>) => Problem[]`, pure, signature and message unchanged. One `EMAIL_IDENTITY` for each refused identity, author first, whose message names `author` or `committer` and holds no part of the address
- `commitProblems` — `(commit: string, raw: string) => Problem[]`, pure, signature unchanged. For a raw commit whose `author` or `committer` header holds an address with two `@` between `<` and `>`, one `EMAIL_IDENTITY` for each such header

## Data changes
None.

## Stories
### S-1 — An identity that holds more than one @ is refused
Component: kernel
Depends on: none
Interfaces: isAcceptedIdentity, identityProblems, nextIdentityProblems, commitProblems
Predicted files:
- packages/kernel/src/check/emails.ts

## Decisions
- D-1 — Refuse in `isAcceptedIdentity`, the one pure function that both `fx check emails` and the identity check of `fx` go through, and change no module of `src/loop/**` (cites: CODE-004)
- D-2 — Refuse every identity with more than one `@`, even when each address in it is accepted: the request asks for it, and the rule then needs no reading of the part before the last `@` (cites: CODE-004)
- D-3 — Report the refusal with the existing code `EMAIL_IDENTITY` and the existing messages: the correction is the same `git config user.email`, and the code stays stable (cites: CODE-002)
- D-4 — Prove the rule with unit tests of `src/check/emails.ts`; the wiring does not change and the integration tests of REQ-065 already prove it (cites: TST-004, TST-005)

## Risks
- **A document becomes false.** The section "What it does not see" of `docs/kernel/secret-guard.md` says that an identity with two `@` is accepted. That file is outside the path of the component, so the story cannot predict it: the line is to be removed by hand, with this request.
- **A quoted local part that holds an `@`** (`"a@b"@example.com`) is valid in the mail standards and is now refused. No GitHub no-reply address has that form.
- **A branch not yet merged** that holds a commit with such an identity is refused at its next push and in CI, and its commits must be rewritten. The commits already on `main` are not judged.
