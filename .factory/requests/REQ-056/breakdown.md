---
format: 1
request: REQ-056
---
## Stories
### S-1 — The check of the tests after red reads one fingerprint and a commit
Component: kernel
Depends on: none
Needs: N-2

### S-2 — Red, fix round and ruling records hold one fingerprint and a commit
Component: kernel
Depends on: S-1
Needs: N-1

### S-3 — Override, correct, retry and restart require a declared actor
Component: kernel
Depends on: none
Needs: N-3

### S-4 — An amendment requires a declared actor before any write or agent run
Component: kernel
Depends on: S-3
Needs: N-4

### S-5 — An agent run has no actor and cannot make a decision that needs one
Component: kernel
Depends on: S-3, S-4
Needs: N-5
