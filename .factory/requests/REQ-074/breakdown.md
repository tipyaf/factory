---
format: 1
request: REQ-074
---
## Stories
### S-1 — Committed work is adopted, never paid again
Component: kernel
Depends on: none
Needs: N-1

### S-2 — fx ends what it started on a signal
Component: kernel
Depends on: none
Needs: N-2

### S-3 — A lost child is not a failed one
Component: kernel
Depends on: S-1, S-2
Needs: N-3

### S-4 — A live process keeps its lease
Component: kernel
Depends on: S-3
Needs: N-4

### S-5 — State files heal, and never shrink in silence
Component: kernel
Depends on: S-4
Needs: N-5

### S-6 — The scheduler keeps main up to date
Component: kernel
Depends on: S-5
Needs: N-6

### S-7 — The service keeps the chain going
Component: core
Depends on: S-6
Needs: N-7

### S-8 — main is taken into the integration branch and an open pull request is adopted
Component: kernel
Depends on: S-6
Needs: N-8
