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
Depends on: S-1
Needs: N-2

### S-3 — Run one review as a new session in the box, and continue one that did not finish
Component: kernel
Depends on: S-2
Needs: N-3

### S-4 — Run the proofs again in the box, and close or withdraw a finding only on their result
Component: kernel
Depends on: S-3
Needs: N-4

### S-5 — Let the merge ask for the record of a review, closed until the threshold is decided and reached
Component: kernel
Depends on: S-6, S-8
Needs: N-7

### S-6 — Compare two versions of the review on the fixed set, and remember the withdrawn findings
Component: kernel
Depends on: S-4
Needs: N-6

### S-7 — Correct a refused pull request with a new developer run
Component: kernel
Depends on: S-4
Needs: N-5

### S-8 — Keep a GO when only `main` was joined, state records included, proved by script
Component: kernel
Depends on: S-4
Needs: N-7
