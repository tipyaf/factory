---
format: 1
id: REQ-075
type: bug
title: "An identity that holds two addresses is refused"
wave: W3
components: ["kernel"]
---
## Need
An identity such as `name@private-domain@users.noreply.github.com` is accepted, although it holds a private address before its last `@`: only the domain after the last `@` is read. `fx check emails` and the identity check of `fx` must refuse an identity that holds more than one `@`. Source: row C-22 of W2-debt.md.

## Scope
- An identity that holds two addresses is refused

## Stories
None yet.
