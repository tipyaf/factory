import { describe, expect, it } from "vitest";
import { checkStorySource } from "../../../src/spec/story.ts";

const LINES = [
  "---", // 1
  "format: 1", // 2
  "id: S-4", // 3
  "request: REQ-002", // 4
  "title: Demo story", // 5
  "component: kernel", // 6
  "kind: tests", // 7
  "rules: [TST-001]", // 8
  "---", // 9
  "## Behaviour", // 10
  "Does something.", // 11
  "", // 12
  "## Acceptance criteria", // 13
  "", // 14
  "### AC-1 — Works", // 15
  "Given a thing", // 16
  "When it runs", // 17
  "Then it works", // 18
  "Level: unit", // 19
];

function brief(kind: string): string[] {
  const text = LINES.map((line) => (line === "kind: tests" ? `kind: ${kind}` : line)).join("\n");
  return checkStorySource({ fileName: "S-4.md", requestFolder: "REQ-002", text }).problems.map((problem) => `${String(problem.line)} ${problem.code}`);
}

describe("REQ-016/S-6 story kind", () => {
  it("REQ-016/S-6/AC-1 kind tests is accepted", () => {
    expect(brief("tests")).toEqual([]);
    expect(brief("code")).toEqual([]);
  });

  it("REQ-016/S-6/AC-1 any other kind is KIND_INVALID at the line of kind", () => {
    expect(brief("other")).toEqual(["7 KIND_INVALID"]);
  });
});
