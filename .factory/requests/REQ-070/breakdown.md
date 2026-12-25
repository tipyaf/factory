---
format: 1
request: REQ-070
---
## Stories
### S-1 — Decide by script how a review session ended, what follows it, and how two files become one
Component: kernel
Depends on: none
Needs: N-1

### S-2 — Run one review as a new session in the box, and continue one that did not finish
Component: kernel
Depends on: S-1
Needs: N-1

### S-3 — Run the proofs again in the box, and close or withdraw a finding only on their result
Component: kernel
Depends on: S-2
Needs: N-2

### S-4 — Compare two versions of the review on the fixed set, and remember the withdrawn findings
Component: kernel
Depends on: S-3
Needs: N-3
