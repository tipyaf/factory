---
format: 1
request: REQ-060
---
## Stories
### S-1 — Declare every route and answer all of them with one input check, error format, header set, rate limit and log
Component: core
Depends on: none
Needs: N-1, N-2

### S-2 — Serve read routes for the copy's state, projects, requests, stories, runs, gates and cost, scoped by project
Component: core
Depends on: S-1
Needs: N-3

### S-3 — Write events with epoch ids in the same transaction as the imported change
Component: core
Depends on: none
Needs: N-4

### S-4 — Serve the event stream with bounded replay, explicit reset, heartbeat, idle timeout and stream cap
Component: core
Depends on: S-1, S-3
Needs: N-4

### S-5 — Serve the API on a Unix socket with a command that stops cleanly and refuses a second start
Component: core
Depends on: S-2, S-4
Needs: N-5
