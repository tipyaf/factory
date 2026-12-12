import { describe, expect, it } from "vitest";
import { checkCommitOrder, type StoryCommit } from "../../../src/story/land.ts";

const T = "REQ-010/S-1";
const TEST_DIR = "packages/kernel/test";
const EQUIVALENT = ".factory/mutation/equivalent.yaml";
const RED: StoryCommit = { sha: "aaaaaaa1111", subject: `test(${T}): red`, files: [`${TEST_DIR}/unit/math.test.ts`, EQUIVALENT] };
const GREEN: StoryCommit = { sha: "bbbbbbb2222", subject: `feat(${T}): green`, files: ["packages/kernel/src/math.ts"] };

function check(commits: readonly StoryCommit[]): string[] {
  return checkCommitOrder({ target: T, testDir: TEST_DIR, commits, kind: "tests", predictedFiles: [EQUIVALENT] }).map((item) => `${item.code} ${item.message}`);
}

describe("REQ-016/S-6 commit order of a test-only story", () => {
  it("REQ-016/S-6/AC-3 the red commit alone, with a predicted file outside src, is enough", () => {
    expect(check([RED])).toEqual([]);
  });

  it("REQ-016/S-6/AC-3 a green commit after the red is COMMIT_ORDER", () => {
    const problems = check([RED, GREEN]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^COMMIT_ORDER /);
    expect(problems[0]).toContain("bbbbbbb");
  });

  it("REQ-016/S-6/AC-3 a red commit changing an unpredicted file, or a predicted file under src, is COMMIT_ORDER", () => {
    const problems = check([{ ...RED, files: [...RED.files, "packages/kernel/src/math.ts"] }]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^COMMIT_ORDER /);
    expect(problems[0]).toContain("packages/kernel/src/math.ts");

    const predicted = checkCommitOrder({
      target: T,
      testDir: TEST_DIR,
      commits: [{ ...RED, files: [...RED.files, "packages/kernel/src/math.ts"] }],
      kind: "tests",
      predictedFiles: [EQUIVALENT, "packages/kernel/src/math.ts"],
    });
    expect(predicted.map((item) => item.code)).toEqual(["COMMIT_ORDER"]);
    expect(predicted[0]?.message).toContain("packages/kernel/src/math.ts");
  });
});
