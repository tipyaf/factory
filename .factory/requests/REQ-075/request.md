---
format: 1
id: REQ-075
type: bug
title: "An identity that holds two addresses is refused"
wave: W3
components: ["kernel"]
---
## Need
An identity such as `name@private-domain@users.noreply.github.com` is accepted, although it holds a private address before its last `@`: only the domain after the last `@` is read. `fx check emails` and the identity check of `fx` must refuse an identity that holds more than one `@`. The person harmed is the author or the committer of the commit: today the guard lets their private address be published in a public commit (UN-35). Source: row C-22 of W2-debt.md.

## Scope
- An identity that holds two addresses is refused

## Stories
- S-1 — An identity that holds more than one @ is refused

## Notes
**No security item:** no item of the checklist is about e-mail addresses. The guard this request corrects is the one of REQ-065 (UN-35, no private address in a public commit); its wiring (hooks and CI, SEC-008 and SEC-009) does not change.

**No probe:** the rule is a pure function on a text; the request touches neither the operating system, nor a terminal, nor an outside tool.

**By hand, with this request:** `docs/kernel/secret-guard.md` no longer says that an identity with two `@` is accepted, and row C-22 of `W2-debt.md` is marked as fixed.
