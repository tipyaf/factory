import { describe, expect, it } from "vitest";
import { checkCommitOrder, type StoryCommit } from "../../../src/story/land.ts";

const T = "REQ-010/S-1";
const TEST_DIR = "packages/kernel/test";
const RED: StoryCommit = { sha: "aaaaaaa1111", subject: `test(${T}): red`, files: [`${TEST_DIR}/unit/math.test.ts`] };
const GREEN: StoryCommit = { sha: "bbbbbbb2222", subject: `feat(${T}): green`, files: ["packages/kernel/src/math.ts"] };

function check(commits: readonly StoryCommit[]): string[] {
  return checkCommitOrder({ target: T, testDir: TEST_DIR, commits }).map((item) => `${item.code} ${item.message}`);
}

describe("REQ-004/S-6 commit order check", () => {
  it("REQ-004/S-6/AC-2 checks the red commit, later commits and the green commit", () => {
    expect(check([RED, GREEN])).toEqual([]);
    expect(check([RED, GREEN, { sha: "ccccccc3333", subject: "fix: tidy", files: ["packages/kernel/src/other.ts"] }])).toEqual([]);
    expect(check([])).toEqual([`COMMIT_ORDER ${T} has no commit since the integration branch`]);
    expect(check([GREEN])).toEqual([
      `COMMIT_ORDER bbbbbbb "feat(${T}): green" comes first; the first commit must be "test(${T}): red"`,
    ]);
    expect(check([{ ...RED, files: [...RED.files, "packages/kernel/src/math.ts", "packages/kernel/testing.ts"] }, GREEN])).toEqual([
      `COMMIT_ORDER aaaaaaa "test(${T}): red" changes packages/kernel/src/math.ts, outside ${TEST_DIR}/`,
      `COMMIT_ORDER aaaaaaa "test(${T}): red" changes packages/kernel/testing.ts, outside ${TEST_DIR}/`,
    ]);
    expect(check([RED, { ...RED, sha: "ddddddd4444", files: [] }, GREEN])).toEqual([
      `COMMIT_ORDER ddddddd "test(${T}): red" is a second red commit`,
    ]);
    expect(check([RED, { ...GREEN, files: [...GREEN.files, `${TEST_DIR}/unit/math.test.ts`] }])).toEqual([
      `COMMIT_ORDER bbbbbbb "feat(${T}): green" changes ${TEST_DIR}/unit/math.test.ts after the red commit`,
    ]);
    expect(check([RED])).toEqual([`COMMIT_ORDER ${T} has no green commit "feat(${T}): green"`]);
    expect(check([RED, { ...GREEN, subject: `feat(REQ-010/S-2): green` }])).toEqual([`COMMIT_ORDER ${T} has no green commit "feat(${T}): green"`]);
  });
});
