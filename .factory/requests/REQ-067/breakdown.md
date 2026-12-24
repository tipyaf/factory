---
format: 1
request: REQ-067
---
## Stories
### S-1 — Say with `fx check scope` which checks a change needs, from the table of the base commit
Component: kernel
Depends on: none
Needs: N-1, N-2

### S-2 — Refuse with `fx check accepted` a list of accepted findings that grew without a reason
Component: kernel
Depends on: S-1
Needs: N-3

### S-3 — Let `fx box ci` run only the checks that the table gives
Component: kernel
Depends on: S-1
Needs: N-4
