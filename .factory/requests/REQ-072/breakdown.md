---
format: 1
request: REQ-072
---
## Stories
### S-1 — A broken checkout keeps its last copy, and a status check does not block the server
Component: core
Depends on: none
Needs: N-1

### S-2 — A run record keeps the limits the provider reports
Component: kernel
Depends on: none
Needs: N-2

### S-3 — The copy groups comparable runs and shows the known usage limits
Component: core
Depends on: S-2
Needs: N-3

### S-4 — Each cause of an alert is named once, with figures and proposals
Component: core
Depends on: S-3
Needs: N-4

### S-5 — Every error stays open until evidence closes it
Component: core
Depends on: S-4
Needs: N-5

### S-6 — The factory names a model that makes too many errors
Component: core
Depends on: S-5
Needs: N-6

### S-7 — A failing test runs once more, and two different results are recorded as flaky
Component: kernel
Depends on: none
Needs: N-7

### S-8 — Near the usage limit the scheduler starts only urgent requests
Component: kernel
Depends on: S-2
Needs: N-8
