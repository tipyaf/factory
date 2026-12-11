import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { checkChecklistText } from "../../../src/gate/checklist.ts";
import { buildChecklist, checkCommitOrder, type StoryCommit } from "../../../src/story/land.ts";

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

describe("REQ-009/S-3 commit order with dispute commits", () => {
  const DISPUTE: StoryCommit = { sha: "ddddddd4444", subject: `test(${T}): dispute 1`, files: [`${TEST_DIR}/unit/math.test.ts`] };

  function expectOneProblem(commits: readonly StoryCommit[], reason: RegExp | string): void {
    const problems = checkCommitOrder({ target: T, testDir: TEST_DIR, commits });
    expect(problems.map((item) => item.code)).toEqual(["COMMIT_ORDER"]);
    const message = problems[0]?.message ?? "";
    expect(message).toContain("ddddddd");
    expect(message).toContain(DISPUTE.subject);
    if (typeof reason === "string") expect(message).toContain(reason);
    else expect(message).toMatch(reason);
  }

  it("REQ-009/S-3/AC-1 accepts dispute commits between red and green", () => {
    expect(check([RED, DISPUTE, GREEN])).toEqual([]);
    expect(check([RED, DISPUTE, { ...DISPUTE, sha: "eeeeeee5555", subject: `test(${T}): dispute 12` }, GREEN])).toEqual([]);
  });

  it("REQ-009/S-3/AC-2 refuses a dispute commit after a green commit", () => {
    expectOneProblem([RED, GREEN, DISPUTE], /after (a|the) (first )?green commit/);
  });

  it("REQ-009/S-3/AC-2 refuses a dispute commit changing a file outside the test folder", () => {
    expectOneProblem([RED, { ...DISPUTE, files: [...DISPUTE.files, "packages/kernel/src/other.ts"] }, GREEN], "packages/kernel/src/other.ts");
  });
});

describe("commit order with a dispute of the fix round (hotfix during REQ-015/S-4)", () => {
  const REVIEW: StoryCommit = { sha: "ccccccc3333", subject: `test(${T}): review`, files: [`${TEST_DIR}/unit/math.test.ts`] };
  const DISPUTE: StoryCommit = { sha: "ddddddd4444", subject: `test(${T}): dispute 1`, files: [`${TEST_DIR}/unit/math.test.ts`] };
  const FIX: StoryCommit = { sha: "eeeeeee5555", subject: `feat(${T}): review fix`, files: ["packages/kernel/src/math.ts"] };

  it("accepts a dispute commit after the review commit", () => {
    expect(check([RED, GREEN, REVIEW, DISPUTE, FIX])).toEqual([]);
  });

  it("still refuses a dispute commit between the green and the review commits", () => {
    expect(check([RED, GREEN, DISPUTE, REVIEW, FIX])).toEqual([`COMMIT_ORDER ddddddd "test(${T}): dispute 1" comes after a green commit`]);
  });

  it("refuses a dispute commit of the fix round that changes code", () => {
    expect(check([RED, GREEN, REVIEW, { ...DISPUTE, files: [...DISPUTE.files, "packages/kernel/src/math.ts"] }, FIX])).toEqual([
      `COMMIT_ORDER ddddddd "test(${T}): dispute 1" changes packages/kernel/src/math.ts, outside ${TEST_DIR}/`,
    ]);
  });
});

describe("REQ-004/S-6 build checklist", () => {
  it("REQ-004/S-6/AC-1 the landing writes a build checklist from its own checks", () => {
    const story = ".factory/requests/REQ-010/stories/S-1.md";
    const all = ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"].map((id) => ({ id }));
    const clean = buildChecklist(T, story, all);
    expect(parse(clean)).toEqual({ format: 1, stage: "build", target: T, items: all.map(({ id }) => ({ id, state: "covered", anchor: story })) });
    expect(checkChecklistText(clean).problems).toEqual([]);
    const partial = buildChecklist(T, story, [{ id: "tests-intact", reason: "TEST_CHANGED a" }, { id: "commit-order" }, { id: "extra" }]);
    expect((parse(partial) as { items: unknown[] }).items).toEqual([
      { id: "red-gate-passed", state: "missing", reason: "not checked" },
      { id: "tests-intact", state: "missing", reason: "TEST_CHANGED a" },
      { id: "commit-order", state: "covered", anchor: story },
      { id: "story-tests-green", state: "missing", reason: "not checked" },
      { id: "profile-rules-pass", state: "missing", reason: "not checked" },
      { id: "no-forbidden-pattern", state: "missing", reason: "not checked" },
      { id: "sources-classified", state: "missing", reason: "not checked" },
      { id: "review-closed", state: "missing", reason: "not checked" },
    ]);
    expect(checkChecklistText(partial).problems.map((item) => item.code)).toEqual(Array(7).fill("ITEM_NOT_COVERED"));
  });
});

describe("REQ-011/S-5 commit order with review commits", () => {
  const REVIEW: StoryCommit = { sha: "eeeeeee5555", subject: `test(${T}): review`, files: [`${TEST_DIR}/unit/math-fix.test.ts`] };
  const FIX: StoryCommit = { sha: "fffffff6666", subject: `feat(${T}): review fix`, files: ["packages/kernel/src/math.ts"] };

  it("REQ-011/S-5/AC-1 accepts a review commit and a review fix after green", () => {
    expect(check([RED, GREEN, REVIEW, FIX])).toEqual([]);
  });

  it("REQ-011/S-5/AC-1 refuses a review fix that changes a test file", () => {
    const problems = checkCommitOrder({ target: T, testDir: TEST_DIR, commits: [RED, GREEN, REVIEW, { ...FIX, files: [...FIX.files, `${TEST_DIR}/unit/math.test.ts`] }] });
    expect(problems.map((item) => item.code)).toEqual(["COMMIT_ORDER"]);
    expect(problems[0]?.message).toContain("fffffff");
    expect(problems[0]?.message).toContain(FIX.subject);
  });

  it("REQ-011/S-5/AC-1 refuses a review commit before green and a second review commit", () => {
    expect(checkCommitOrder({ target: T, testDir: TEST_DIR, commits: [RED, REVIEW, GREEN] }).map((item) => item.code)).toEqual(["COMMIT_ORDER"]);
    const second = { ...REVIEW, sha: "ggggggg7777" };
    const problems = checkCommitOrder({ target: T, testDir: TEST_DIR, commits: [RED, GREEN, REVIEW, FIX, second] });
    expect(problems.map((item) => item.code)).toEqual(["COMMIT_ORDER"]);
    expect(problems[0]?.message).toContain("ggggggg");
  });
});
