import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { rulingProblems } from "../../../src/story/dispute.ts";
import { disputePrompt } from "../../../src/story/prompts.ts";

const TEST_DIR = "packages/kernel/test";
const TEST_FILE = "packages/kernel/test/unit/math.test.ts";
const SOURCE_FILE = "packages/kernel/src/math.ts";

const DISPUTE = {
  test: TEST_FILE,
  title: "REQ-010/S-1/AC-2 halves",
  criterion: "REQ-010/S-1/AC-2",
  claim: "The AC asks for a half; the test expects a third.",
  evidence: "expected 2 to be 1.33",
};

const INPUT = {
  target: "REQ-010/S-1",
  templates: repoTemplates(),
  storyPath: ".factory/requests/REQ-010/stories/S-1.md",
  storyText: "Story text: double and half.\n",
  rules: [{ id: "TST-001", text: "Every test names the full ID of the AC it proves.\n" }],
  testDir: TEST_DIR,
  n: 1,
  dispute: DISPUTE,
  problems: [],
};

function codes(verdict: "accepted" | "rejected", changed: readonly string[]): string[] {
  const problems: readonly { readonly code: string }[] = rulingProblems({ verdict, changed, testDir: TEST_DIR });
  return problems.map((item) => item.code);
}

describe("REQ-009/S-5 the test author arbitrates", () => {
  it("REQ-009/S-5/AC-1 the prompt asks for a ruling file and holds the dispute and the story", () => {
    const text: string = disputePrompt(INPUT);
    for (const part of [".fx/ruling.yaml", "accepted", "rejected", DISPUTE.claim, DISPUTE.evidence, "Story text: double and half.", DISPUTE.test, DISPUTE.title, DISPUTE.criterion, "TST-001"]) {
      expect(text, part).toContain(part);
    }
  });

  it("REQ-009/S-5/AC-1 the prompt names the dispute number and the target", () => {
    const text: string = disputePrompt({ ...INPUT, n: 2 });
    expect(text).toMatch(/dispute 2\b/i);
    expect(text).toContain("REQ-010/S-1");
    expect(text).not.toMatch(/dispute 1\b/i);
  });

  it("REQ-009/S-5/AC-2 each verdict reports what it may not change, one problem each", () => {
    expect(codes("rejected", [TEST_FILE])).toEqual(["RULING_TOUCHED_TESTS"]);
    expect(codes("accepted", [])).toEqual(["RULING_NO_CHANGE"]);
    expect(codes("accepted", [TEST_FILE, SOURCE_FILE])).toEqual(["RULING_TOUCHED_CODE"]);
  });

  it("REQ-009/S-5/AC-2 a rejection that changes nothing and an acceptance that changes only tests are clean", () => {
    expect(codes("rejected", [])).toEqual([]);
    expect(codes("accepted", [TEST_FILE])).toEqual([]);
    expect(codes("accepted", ["packages/kernel/testing.ts"])).toEqual(["RULING_TOUCHED_CODE"]);
  });
});
