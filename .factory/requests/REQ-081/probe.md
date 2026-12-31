# Probe of REQ-081 (2026-12-30)

What the request touches outside the kernel's code: the files that the check commands write in a worktree, and the clock of the machine.

## Files written by a check
- Vitest writes `node_modules/.vite/vitest/<hash>/results.json` in the worktree's own `node_modules` (seen in the worktree of a story of REQ-078).
- The same worktrees also hold `node_modules/.vite-temp`, `node_modules/.vitest` and `node_modules/.vitest-cache`.
- `git status` shows none of them (`node_modules/` is ignored).

## Clock
- libuv `src/unix/darwin.c` (branch v1.x, read 2026-12-30): `uv__hrtime` returns `mach_continuous_time()`, which keeps counting while the Mac sleeps. A monotonic clock of Node therefore does not tell sleep from work on macOS.
- On Linux the monotonic clock is reported to stop during suspend (not checked line by line).
- So sleep is found as a gap between two ticks of the wall clock, which needs no property of either clock.
