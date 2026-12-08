import { describe, expect, it } from "vitest";
import * as review from "../../../src/story/review.ts";
import type { Finding } from "../../../src/story/review.ts";

interface Replay {
  readonly exitCode: number;
  readonly timedOut: boolean;
}

type FindingClass = "fix" | "unproven" | "advisory";

type Classify = (
  findings: readonly Finding[],
  replays: readonly Replay[],
  criteria: readonly string[],
) => readonly (Finding & { readonly class: FindingClass })[];

const { classifyFindings } = review as unknown as { readonly classifyFindings: Classify };

const CRITERIA = ["REQ-010/S-1/AC-1", "REQ-010/S-1/AC-2"];

function finding(title: string, link: { criterion?: string; rule?: string }): Finding {
  return { title, severity: "high", ...link, proof: { command: "exit 1", output: "failed" } };
}

describe("REQ-011/S-2 classify findings by their replayed proof", () => {
  it("REQ-011/S-2/AC-1 classes are fix, unproven, advisory and advisory", () => {
    const findings = [
      finding("On AC-1", { criterion: "REQ-010/S-1/AC-1" }),
      finding("On AC-2", { criterion: "REQ-010/S-1/AC-2" }),
      finding("Rule only", { rule: "CODE-002" }),
      finding("Other story", { criterion: "REQ-010/S-2/AC-1" }),
    ];
    const replays = [
      { exitCode: 1, timedOut: false },
      { exitCode: 0, timedOut: false },
      { exitCode: 2, timedOut: false },
      { exitCode: 1, timedOut: false },
    ];
    const result = classifyFindings(findings, replays, CRITERIA);
    expect(result.map((item) => [item.title, item.class])).toEqual([
      ["On AC-1", "fix"],
      ["On AC-2", "unproven"],
      ["Rule only", "advisory"],
      ["Other story", "advisory"],
    ]);
  });

  it("REQ-011/S-2/AC-1 a passing replay is unproven even for a rule-only finding", () => {
    const result = classifyFindings([finding("Rule only", { rule: "CODE-002" })], [{ exitCode: 0, timedOut: false }], CRITERIA);
    expect(result.map((item) => item.class)).toEqual(["unproven"]);
  });

  it("REQ-011/S-2/AC-2 a timed-out replay on the story's AC-1 is unproven", () => {
    const result = classifyFindings(
      [finding("On AC-1", { criterion: "REQ-010/S-1/AC-1" })],
      [{ exitCode: 124, timedOut: true }],
      CRITERIA,
    );
    expect(result.map((item) => item.class)).toEqual(["unproven"]);
  });

  it("REQ-011/S-2/AC-2 the same failing replay without a timeout is a fix", () => {
    const result = classifyFindings(
      [finding("On AC-1", { criterion: "REQ-010/S-1/AC-1" })],
      [{ exitCode: 124, timedOut: false }],
      CRITERIA,
    );
    expect(result.map((item) => item.class)).toEqual(["fix"]);
  });
});
