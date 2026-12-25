---
format: 1
request: REQ-072
---
## Stories
### S-1 — A broken checkout keeps its last copy
Component: core
Depends on: none
Needs: N-1

### S-2 — The kernel records what the copy needs
Component: kernel
Depends on: none
Needs: N-2

### S-3 — The copy groups comparable runs and shows the known usage limits
Component: core
Depends on: S-2
Needs: N-3

### S-4 — Each cause of an alert is named once, with figures and proposals
Component: core
Depends on: S-3, S-1, S-2
Needs: N-4

### S-5 — Every error stays open until evidence closes it
Component: core
Depends on: S-4, S-2, S-3
Needs: N-5

### S-6 — The factory names a model that makes too many errors
Component: core
Depends on: S-5, S-4, S-3
Needs: N-6
