---
format: 1
request: REQ-098
---
## Stories
### S-1 — One command runs the tests of a commit in the sandbox and keeps the result
Component: kernel
Depends on: none
Needs: N-1

### S-2 — The merge refuses a code pull request without that result
Component: kernel
Depends on: S-1
Needs: N-2, N-4

### S-3 — The request check keeps the same result
Component: kernel
Depends on: S-1
Needs: N-3
