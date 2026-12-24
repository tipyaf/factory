---
format: 1
request: REQ-068
---
## Stories
### S-1 — Compute the verdict of a review from a checked findings file with `fx review prepare`, `lint` and `check`
Component: kernel
Depends on: none
Needs: N-1

### S-2 — Keep the records of a pull request: round, chain, answers and decisions
Component: kernel
Depends on: S-3
Needs: N-2

### S-3 — Review a later round: the files to read again, the earlier findings and the earlier notes
Component: kernel
Depends on: S-1
Needs: N-1
