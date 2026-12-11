import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunOutput } from "../../../src/measure/claude-code-output.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FIXTURES = join(repoRoot, "packages", "kernel", "test", "fixtures", "claude-code");

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

describe("REQ-015/S-1 read a usage-limit refusal", () => {
  it("REQ-015/S-1/AC-1 a refused run carries the reset time", () => {
    expect(parseRunOutput(fixture("usage-limit-2.1.307.jsonl")).usageLimit).toEqual({ resetsAt: "2026-12-07T23:50:00.000Z" });
    const [init, , assistant, result] = fixture("usage-limit-2.1.307.jsonl").trim().split("\n");
    expect(parseRunOutput([init, assistant, result].join("\n")).usageLimit).toEqual({ resetsAt: "2026-12-07T23:50:00.000Z" });
    expect(parseRunOutput([init, result].join("\n")).usageLimit).toEqual({ resetsAt: null });
  });

  it("REQ-015/S-1/AC-1 a reset time out of the date range is unknown", () => {
    const text = [
      '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":1e16}}',
      '{"type":"result","subtype":"success","is_error":true,"api_error":"usage_limit_reached","usage":{},"modelUsage":{}}',
    ].join("\n");
    expect(parseRunOutput(text).usageLimit).toEqual({ resetsAt: null });
  });

  it("REQ-015/S-1/AC-1 a run that was not refused has no usage limit", () => {
    expect(parseRunOutput(fixture("success-2.1.307.jsonl")).usageLimit).toBeNull();
  });
});
