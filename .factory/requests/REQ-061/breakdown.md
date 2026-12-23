---
format: 1
request: REQ-061
---
## Stories
### S-1 — Limit the time and output of every run, and stop one story only
Component: kernel
Depends on: none
Needs: N-2

### S-2 — Choose the way of starting per agent, refuse without fallback, keep a file per live run
Component: kernel
Depends on: S-1
Needs: N-1, N-7

### S-3 — Run the engine in one limited container, check the nested sandbox, stop it and remove leftovers
Component: kernel
Depends on: S-2
Needs: N-2, N-3, N-4, N-6

### S-4 — Give the container one way out through the kernel's proxy
Component: kernel
Depends on: S-3
Needs: N-5

### S-5 — Copy the live runs into the core's database and remove dead ones
Component: core
Depends on: S-2
Needs: N-7
