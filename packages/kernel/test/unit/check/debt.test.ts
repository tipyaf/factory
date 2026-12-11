import { describe, expect, it } from "vitest";
import * as debt from "../../../src/check/debt.ts";

type AdvisoryFindings = (
  steps: readonly Record<string, unknown>[],
  request: string,
) => readonly { readonly target: string; readonly title: string }[];

const { advisoryFindings } = debt as unknown as { readonly advisoryFindings: AdvisoryFindings };

function finding(title: string, kind: string, target: string): Record<string, unknown> {
  return { title, severity: "low", criterion: `${target}/AC-1`, proof: { command: "exit 1", output: "" }, class: kind };
}

function review(target: string, at: string, findings: readonly Record<string, unknown>[]): Record<string, unknown> {
  return { at, level: "L0", target, step: "review", findings };
}

describe("REQ-016/S-1 advisory findings of a request", () => {
  it("REQ-016/S-1/AC-4 takes the advisory findings of each story's latest review, in target order", () => {
    const steps = [
      review("REQ-010/S-2", "2026-12-07T10:00:00.000Z", [finding("S-2 advisory", "advisory", "REQ-010/S-2")]),
      review("REQ-010/S-1", "2026-12-07T10:10:00.000Z", [finding("S-1 old advisory", "advisory", "REQ-010/S-1")]),
      { at: "2026-12-07T10:15:00.000Z", level: "L0", target: "REQ-010/S-1", step: "green" },
      review("REQ-010/S-1", "2026-12-07T10:20:00.000Z", [
        finding("S-1 advisory", "advisory", "REQ-010/S-1"),
        finding("S-1 fix", "fix", "REQ-010/S-1"),
      ]),
      review("REQ-011/S-1", "2026-12-07T10:30:00.000Z", [finding("Other request", "advisory", "REQ-011/S-1")]),
    ];
    expect(advisoryFindings(steps, "REQ-010").map((item) => [item.target, item.title])).toEqual([
      ["REQ-010/S-1", "S-1 advisory"],
      ["REQ-010/S-2", "S-2 advisory"],
    ]);
  });
});
