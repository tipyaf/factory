# Probe — what the engine says about usage limits

2026-12-25, 0 USD: the raw outputs of 729 past runs kept on the development machine (Claude Code engine, subscription login). No run was started.

Every one of the 729 outputs holds at least one event of type `rate_limit_event`, with `rate_limit_info`. The kernel keeps it only when the run is refused (`readUsageLimit`, `packages/kernel/src/measure/claude-code-output.ts`).

Three of the shapes seen (values as read):

```json
{"status":"allowed","resetsAt":1796736000,"rateLimitType":"five_hour","overageStatus":"rejected","isUsingOverage":false,"unifiedWindows":{"five_hour":{"utilization":0.59,"resetsAt":1796736000},"seven_day":{"utilization":0.5,"resetsAt":1796954400}}}
{"status":"allowed_warning","resetsAt":1797273600,"rateLimitType":"five_hour","utilization":0.98,"surpassedThreshold":0.9,"unifiedWindows":{"five_hour":{"utilization":0.98,"resetsAt":1797273600},"seven_day":{"utilization":0.41,"resetsAt":1797559200}}}
{"status":"rejected","resetsAt":1797115200,"rateLimitType":"five_hour","unifiedWindows":{"five_hour":{"utilization":1,"resetsAt":1797115200},"seven_day":{"utilization":0.61,"resetsAt":1797559200}}}
```

- `status`: `allowed`, `allowed_warning`, `rejected`. `rateLimitType`: `five_hour`, `seven_day`.
- `resetsAt` is in epoch seconds; `utilization` goes from 0 to 1.
- `surpassedThreshold` was seen with 0.75 and 0.9.

**Not seen, so not promised**: an API key login, another provider, another plan. There the answer may be no event at all, which the factory reads as unknown.
