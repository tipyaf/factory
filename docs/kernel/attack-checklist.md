# Attack checklist

The self red-team pass of the security work protocol. For each protection the work claims, go through the five classes below, try the attacks, and write the canary test.

## Links and TOCTOU
Try: symbolic links (to a file or folder outside the allowed area), `..` in a path, a path swapped between the check and its use.

Canary: a test that places a symbolic link or a `..` path, or swaps the path after the check, and expects the refusal.

## Fallback paths
Try: another spelling of the same target, another tool that does the same job, a default branch, an older code path that skips the protection.

Try also: give each value that ends in a command, a path, a pattern or a line of a file a form that its reader takes for syntax.

Canary: a test that reaches the same action by each other spelling, tool or path, and expects the refusal.

## Overrides
Try: environment variables, local files, flags, an allowlist that widens the protection.

Canary: a test that sets each override and expects the protection to hold.

## Secrets readable by agents
Try: files, environment, logs, process arguments.

Canary: a test that plants a secret and expects it absent from what an agent can read in each of these places.

## Fail-open
Try: an error, a timeout, a missing tool or input that lets the action through.

Try also: end each child process in every way: an error, a signal, a timeout while its own children are alive, an output cut in the middle.

Canary: a test that causes each failure and expects the action to be refused.

## Closing rule

The rule: every protection claim has one canary test, and the pass is written in the request's Notes before a verify is asked.
