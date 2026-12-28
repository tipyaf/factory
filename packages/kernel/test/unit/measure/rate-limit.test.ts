import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunOutput } from "../../../src/measure/claude-code-output.ts";
import { buildRunRecord, type RunRecordInput } from "../../../src/measure/record.ts";
import { limitedOutput } from "../../../src/story/run-limits.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FIXTURES = join(repoRoot, "packages", "kernel", "test", "fixtures", "claude-code");

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8").trim();
}

const SUCCESS = fixture("success-2.1.307.jsonl");
const REFUSED = fixture("usage-limit-2.1.307.jsonl");

function event(info: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({ type: "rate_limit_event", rate_limit_info: info });
}

/** The output of a successful run that reported these limits. */
function withEvents(...infos: readonly Readonly<Record<string, unknown>>[]): string {
  return [...infos.map(event), SUCCESS].join("\n");
}

/** The shape of the probe, with `seven_day` written first. */
const TWO_WINDOWS = {
  status: "allowed_warning",
  resetsAt: 1797273600,
  rateLimitType: "five_hour",
  utilization: 0.98,
  surpassedThreshold: 0.9,
  unifiedWindows: { seven_day: { utilization: 0.41, resetsAt: 1797559200 }, five_hour: { utilization: 0.98, resetsAt: 1797273600 } },
};
const FIVE_HOUR = { window: "five_hour", utilization: 0.98, resets_at: "2026-12-14T18:40:00.000Z" };
const SEVEN_DAY = { window: "seven_day", utilization: 0.41, resets_at: "2026-12-18T02:00:00.000Z" };

describe("REQ-072/S-2 the limits of a run", () => {
  it("REQ-072/S-2/AC-1 the windows are those of the last event that names one, sorted by name", () => {
    const earlier = {
      status: "allowed",
      unifiedWindows: { five_hour: { utilization: 0.59, resetsAt: 1796687400 }, monthly: { utilization: 0.2, resetsAt: 1797559200 } },
    };
    expect(parseRunOutput(withEvents(earlier, TWO_WINDOWS))).toHaveProperty("rateLimit", [FIVE_HOUR, SEVEN_DAY]);
    const single = { status: "allowed_warning", resetsAt: 1797273600, rateLimitType: "five_hour", utilization: 0.98 };
    expect(parseRunOutput(withEvents(single))).toHaveProperty("rateLimit", [FIVE_HOUR]);
  });

  it("REQ-072/S-2/AC-2 nothing is invented, and a limit that is named is kept", () => {
    const spaced = { status: "allowed", unifiedWindows: { "five hour": { utilization: 0.5, resetsAt: 1797273600 } } };
    for (const text of [SUCCESS, withEvents({ status: "allowed" }), withEvents(spaced)]) {
      expect(parseRunOutput(text)).not.toHaveProperty("rateLimit");
    }

    const unmeasured = { status: "allowed", resetsAt: 1797273600, rateLimitType: "five_hour" };
    expect(parseRunOutput(withEvents(unmeasured))).toHaveProperty("rateLimit", [{ ...FIVE_HOUR, utilization: null }]);

    const refused = parseRunOutput(REFUSED.replace(',"rateLimitType":"five_hour"', ""));
    expect(refused.usageLimit).toEqual({ resetsAt: "2026-12-07T23:50:00.000Z" });
    expect(refused).toHaveProperty("rateLimit", [{ window: "unnamed", utilization: null, resets_at: "2026-12-07T23:50:00.000Z" }]);

    const farReset = { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.4, resetsAt: 1e16 } } };
    expect(parseRunOutput(withEvents(farReset, { status: "allowed" }))).toHaveProperty("rateLimit", [
      { window: "five_hour", utilization: 0.4, resets_at: null },
    ]);
  });

  it("REQ-072/S-2/AC-2 only the named fields are taken, and only in their shapes", () => {
    const longest = "a".repeat(64);
    const hostile = {
      status: "allowed",
      unifiedWindows: {
        "../escape": { utilization: 0.5, resetsAt: 1797273600 },
        Upper: { utilization: 0.5, resetsAt: 1797273600 },
        [`${longest}a`]: { utilization: 0.5, resetsAt: 1797273600 },
        [longest]: { utilization: 0, resetsAt: 1797273600, note: "free text" },
        negative: { utilization: -0.1, resetsAt: 1797273600 },
        text: { utilization: "0.5", resetsAt: "soon" },
      },
    };
    const resets = FIVE_HOUR.resets_at;
    expect(parseRunOutput(withEvents(hostile))).toHaveProperty("rateLimit", [
      { window: longest, utilization: 0, resets_at: resets },
      { window: "negative", utilization: null, resets_at: resets },
      { window: "text", utilization: null, resets_at: null },
    ]);
  });

  it("REQ-072/S-2/AC-3 the run record and the output of a stopped run keep the windows", () => {
    const input: Omit<RunRecordInput, "output"> = {
      target: "REQ-010/S-1",
      step: "green",
      agent: "developer",
      attempt: 1,
      rawRef: ".factory/state/raw/run-1.jsonl",
    };
    const context = { runId: "run-20261207T100000000Z-0000", at: "2026-12-07T10:00:00.000Z", level: "L0", cost: null };
    const limited = buildRunRecord({ ...input, output: parseRunOutput(withEvents(TWO_WINDOWS)) }, context);
    expect(limited.record).toHaveProperty("rate_limit", [FIVE_HOUR, SEVEN_DAY]);
    const unlimited = buildRunRecord({ ...input, output: parseRunOutput(SUCCESS) }, context);
    expect(unlimited.record).toBeDefined();
    expect(unlimited.record).not.toHaveProperty("rate_limit");

    const [init = ""] = SUCCESS.split("\n");
    const single = { status: "allowed_warning", resetsAt: 1797273600, rateLimitType: "five_hour", utilization: 0.98 };
    const stopped = limitedOutput([init, event(single)], { code: "time_limit", message: "stopped at a limit" });
    expect(stopped).toHaveProperty("rateLimit", [FIVE_HOUR]);
  });
});
