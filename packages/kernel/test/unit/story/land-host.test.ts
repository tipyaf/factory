import { describe, expect, it } from "vitest";
import { checkCommitOrder, type StoryCommit } from "../../../src/story/land.ts";

const T = "REQ-010/S-1";
const TEST_DIR = "packages/kernel/test";
const HOST = `${TEST_DIR}/integration/host`;
const PROBE = `${HOST}/probe.test.ts`;
const RED: StoryCommit = { sha: "aaaaaaa1111", subject: `test(${T}): red`, files: [`${TEST_DIR}/unit/math.test.ts`] };
const GREEN: StoryCommit = { sha: "bbbbbbb2222", subject: `feat(${T}): green`, files: ["packages/kernel/src/math.ts"] };
const REVIEW_1: StoryCommit = { sha: "ccccccc3333", subject: `test(${T}): review`, files: [`${TEST_DIR}/unit/math-review.test.ts`] };
const REVIEW_2: StoryCommit = { sha: "eeeeeee5555", subject: `test(${T}): review`, files: [`${TEST_DIR}/unit/math-review-2.test.ts`] };
const FIX: StoryCommit = { sha: "fffffff6666", subject: `feat(${T}): review fix`, files: ["packages/kernel/src/math.ts"] };
const RESTORE: StoryCommit = { sha: "ddddddd4444", subject: `test(${T}): person restore of a host test`, files: [PROBE] };
const PERSON: StoryCommit = { sha: "ppppppp9999", subject: `test(${T}): person host test`, files: [PROBE] };

function check(commits: readonly StoryCommit[], supersededRounds = 0): string[] {
  return checkCommitOrder({ target: T, testDir: TEST_DIR, commits, supersededRounds }).map((item) => `${item.code} ${item.message}`);
}

function after(sha: string, subject: string, path: string): string {
  return `COMMIT_ORDER ${sha.slice(0, 7)} "${subject}" changes ${path} after the red commit`;
}

describe("REQ-047/S-1 a person's commit of host tests only and the commit order", () => {
  it("REQ-047/S-1/AC-1 a person's commit of a host test between the review rounds gives no problem", () => {
    expect(check([RED, GREEN, REVIEW_1, RESTORE, REVIEW_2, FIX], 1)).toEqual([]);
  });

  it("REQ-047/S-1/AC-1 a person's commit between red and green, or of two host tests, gives no problem", () => {
    expect(check([RED, RESTORE, GREEN])).toEqual([]);
    const two: StoryCommit = { ...RESTORE, files: [PROBE, `${HOST}/story/old-probe.test.ts`] };
    expect(check([RED, GREEN, REVIEW_1, two, REVIEW_2, FIX], 1)).toEqual([]);
  });

  it("REQ-047/S-1/AC-2 a mixed commit is refused for each of its test paths, host paths included", () => {
    const subject = `test(${T}): person mixed`;
    const m1: StoryCommit = { sha: "1111111aaaa", subject, files: [PROBE, `${TEST_DIR}/unit/math.test.ts`] };
    const m2: StoryCommit = { sha: "2222222bbbb", subject, files: [PROBE, "packages/kernel/src/math.ts"] };
    const m3: StoryCommit = { sha: "3333333cccc", subject, files: [PROBE, "scripts/macos-integration-tests.txt"] };
    const m4: StoryCommit = { sha: "4444444dddd", subject, files: [PROBE, `${HOST}/helper.ts`] };
    const problems = check([RED, GREEN, PERSON, m1, m2, m3, m4]);
    expect(problems).toEqual([
      after(m1.sha, subject, PROBE),
      after(m1.sha, subject, `${TEST_DIR}/unit/math.test.ts`),
      after(m2.sha, subject, PROBE),
      after(m3.sha, subject, PROBE),
    ]);
    expect(problems.filter((line) => line.includes("ppppppp") || line.includes("4444444"))).toEqual([]);
  });

  it("REQ-047/S-1/AC-3 an agent test, a host declaration file, a look-alike path and a kernel step stay refused after red", () => {
    const subject = `test(${T}): person`;
    const paths = [
      `${TEST_DIR}/unit/math.test.ts`,
      `${TEST_DIR}/integration/hosts/a.test.ts`,
      `${TEST_DIR}/integration/Host/a.test.ts`,
      `${HOST}/../unit/math.test.ts`,
      `${HOST}/helper.ts`,
      `${HOST}/types.d.ts`,
    ];
    const others: StoryCommit[] = paths.map((path, index) => ({ sha: `${String(index + 1).repeat(7)}abcd`, subject, files: [path] }));
    const fix: StoryCommit = { sha: "7777777abcd", subject: `feat(${T}): review fix`, files: [PROBE] };
    const red: StoryCommit = { sha: "8888888abcd", subject: `test(${T}): red`, files: [PROBE] };
    const problems = check([RED, GREEN, PERSON, ...others, fix, red]);
    expect(problems).toEqual([
      ...others.filter((commit) => commit.files[0] !== `${HOST}/helper.ts`).map((commit) => after(commit.sha, subject, commit.files[0] ?? "")),
      `COMMIT_ORDER 7777777 "feat(${T}): review fix" changes ${PROBE}; a review fix changes no test`,
      `COMMIT_ORDER 8888888 "test(${T}): red" is a second red commit`,
      after(red.sha, `test(${T}): red`, PROBE),
    ]);
    expect(problems.filter((line) => line.includes("ppppppp") || line.includes("5555555"))).toEqual([]);
  });

  it("REQ-047/S-1/AC-3 a green commit that changes a host test stays refused", () => {
    const green: StoryCommit = { ...GREEN, files: [PROBE] };
    expect(check([RED, green, PERSON])).toEqual([after(green.sha, `feat(${T}): green`, PROBE)]);
  });
});
