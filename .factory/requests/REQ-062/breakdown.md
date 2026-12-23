---
format: 1
request: REQ-062
---
## Stories
### S-1 — Run the pinned Opengrep offline with `fx check sast` and refuse a missing or incomplete scan
Component: kernel
Depends on: none
Needs: N-1

### S-2 — Ship our rules with one canary each and accept today's findings only through a reviewed baseline
Component: kernel
Depends on: S-1
Needs: N-2

### S-3 — Run the secret, supply-chain, audit and gitleaks checks of `fx box ci` outside the sandbox, on git objects only
Component: kernel
Depends on: S-4
Needs: N-3

### S-4 — Let `fx box ci` fetch a private repository with the token only its runner can read
Component: kernel
Depends on: none
Needs: N-4
