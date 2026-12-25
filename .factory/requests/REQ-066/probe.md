# Probe of REQ-066 (2026-12-24, macOS, git 2.45.2, 0 USD)

Run before the specs, on the two points that rest on an outside tool or a terminal command.

| Question | Command | Result |
|---|---|---|
| Can request numbers be read on every branch, with no fetch and no checkout? | `git for-each-ref refs/heads refs/remotes`, then `git ls-tree --name-only <sha> .factory/requests/` for each distinct commit | Yes. 29 refs, about 1 s |
| Can the user answer a question whose target is a request, with no agent run? | a `question` record written by hand in a temporary repository, then `fx inbox` and `fx question answer Q-1 --text unchanged` | Yes. The inbox lists it, the answer is appended with the git user name |
