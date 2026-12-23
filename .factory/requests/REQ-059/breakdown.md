---
format: 1
request: REQ-059
---
## Stories
### S-1 — Set up packages/core and open its database safely through one data-access module
Component: core
Depends on: none
Needs: N-1, N-2, N-3

### S-2 — Create the first schema with a forward-only migration command
Component: core
Depends on: S-1
Needs: N-4

### S-3 — Import the declared checkouts with project keys, on-main marks, secret scan and epoch
Component: core
Depends on: S-2
Needs: N-5, N-6

### S-4 — Refuse unsafe or unknown sources and report whether the copy is current, stale or failed
Component: core
Depends on: S-3
Needs: N-5, N-7

### S-5 — Rehearse the switch by exporting the copy and comparing it with the sources
Component: core
Depends on: S-3
Needs: N-8
