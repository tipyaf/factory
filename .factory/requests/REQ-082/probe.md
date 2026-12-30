# Probe of REQ-082 (2026-12-30)

What the request touches outside the kernel's code: the output stream of the agent engine, and the workers of the test runner.

## Two result events in one stream
Read on 1176 raw streams kept on this Mac (engine 2.1.307). Three hold two `result` events: the runs of 2026-12-24T13:15:56 (REQ-065), 2026-12-26T19:35:30 (REQ-066/S-3) and 2026-12-28T15:15:18 (REQ-074/S-5). In each, the agent ended its turn, a background task then ended, and the engine started a second turn in the same session: the second `result` has `origin.kind` `task-notification`.

| Field of a `result` | First | Second | What it covers |
|---|---|---|---|
| `duration_ms` | 983473 / 238238 / 838002 | 42664 / 4413 / 5763 | its own turn |
| `num_turns` | 37 / 15 / 13 | 5 / 1 / 2 | its own turn |
| `usage.output_tokens` | 18266 / 10480 / 8996 | 3112 / 81 / 452 | its own turn |
| `duration_api_ms` | 151344 / 68309 / 62974 | 178913 / 72638 / 67622 | the whole session so far |
| `total_cost_usd` | 2.468 / 0.390 / 0.442 | 2.757 / 0.627 / 0.467 | the whole session so far |
| `modelUsage` output tokens | 18266 / 10480 / 8996 | 21378 / 10561 / 9448 | the whole session so far |

`parseRunOutput` (`measure/claude-code-output.ts`) keeps the last `result`. So the cost and the tokens of these three records are right, and their duration and turns are those of the second turn only. The two add up: the sum of `duration_ms` is the time of the two turns, without the wait between them, which no field gives.

## Workers of Vitest
`VITEST_MAX_WORKERS` caps the workers of one Vitest process. A run of one test file uses one of them, so several such processes side by side are that many workers in all. Not measured with three copies of one file at once.
