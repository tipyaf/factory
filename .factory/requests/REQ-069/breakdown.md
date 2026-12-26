---
format: 1
request: REQ-069
---
## Stories
### S-1 — Keep a GO when only `main` was joined, state records included, proved by script
Component: kernel
Depends on: none
Needs: N-1

### S-2 — Let the merge ask for the record of a review, closed until the threshold is decided and reached
Component: kernel
Depends on: S-1
Needs: N-2

### S-3 — Correct a refused pull request with a new developer run
Component: kernel
Depends on: none
Needs: N-3
