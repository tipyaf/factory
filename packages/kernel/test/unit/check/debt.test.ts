import { describe, expect, it } from "vitest";
import * as debt from "../../../src/check/debt.ts";

type AdvisoryFindings = (
  steps: readonly Record<string, unknown>[],
  request: string,
) => readonly { readonly target: string; readonly title: string }[];

type UnreviewedStories = (
  steps: readonly Record<string, unknown>[],
  request: string,
  stories: readonly { readonly id: string; readonly kind: string }[],
) => readonly { readonly target: string; readonly kind: string }[];

const { advisoryFindings } = debt as unknown as { readonly advisoryFindings: AdvisoryFindings };
const { unreviewedStories } = debt as unknown as { readonly unreviewedStories: UnreviewedStories };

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

describe("REQ-025/S-5 stories of a request with no review", () => {
  const stories = [
    { id: "S-1", kind: "code" },
    { id: "S-2", kind: "tests" },
    { id: "S-3", kind: "code" },
    { id: "S-4", kind: "tests" },
    { id: "S-10", kind: "code" },
  ];

  it("REQ-025/S-5/AC-1 lists the stories with no review record, in story-number order", () => {
    const steps = [
      review("REQ-010/S-1", "2026-12-07T10:00:00.000Z", []),
      { at: "2026-12-07T10:05:00.000Z", level: "L0", target: "REQ-010/S-3", step: "green" },
      review("REQ-010/S-4", "2026-12-07T10:10:00.000Z", []),
      review("REQ-011/S-3", "2026-12-07T10:20:00.000Z", []),
    ];
    expect(unreviewedStories(steps, "REQ-010", stories)).toEqual([
      { target: "REQ-010/S-2", kind: "tests" },
      { target: "REQ-010/S-3", kind: "code" },
      { target: "REQ-010/S-10", kind: "code" },
    ]);
  });

  it("REQ-025/S-5/AC-1 lists no story when each one has a review record, whatever its kind", () => {
    const steps = stories.map((item) => review(`REQ-010/${item.id}`, "2026-12-07T10:00:00.000Z", []));
    expect(unreviewedStories(steps, "REQ-010", stories)).toEqual([]);
  });
});
