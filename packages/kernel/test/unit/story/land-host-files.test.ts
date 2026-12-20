import { describe, expect, it } from "vitest";
import { checkCommitOrder, type StoryCommit } from "../../../src/story/land.ts";

const T = "REQ-010/S-1";
const TEST_DIR = "packages/kernel/test";
const HOST = `${TEST_DIR}/integration/host`;
const TEMP_ROOT = `${HOST}/temp-root.ts`;
const RED: StoryCommit = { sha: "aaaaaaa1111", subject: `test(${T}): red`, files: [`${TEST_DIR}/unit/math.test.ts`] };
const GREEN: StoryCommit = { sha: "bbbbbbb2222", subject: `feat(${T}): green`, files: ["packages/kernel/src/math.ts"] };
const REVIEW_1: StoryCommit = { sha: "ccccccc3333", subject: `test(${T}): review`, files: [`${TEST_DIR}/unit/math-review.test.ts`] };
const REVIEW_2: StoryCommit = { sha: "eeeeeee5555", subject: `test(${T}): review`, files: [`${TEST_DIR}/unit/math-review-2.test.ts`] };
const FIX: StoryCommit = { sha: "fffffff6666", subject: `feat(${T}): review fix`, files: ["packages/kernel/src/math.ts"] };
const HELPER: StoryCommit = { sha: "ppppppp9999", subject: `test(${T}): person helper`, files: [TEMP_ROOT] };
const FIXTURE: StoryCommit = {
  sha: "ddddddd4444",
  subject: `test(${T}): person fixture`,
  files: [`${HOST}/fixtures/input.json`, `${HOST}/fixtures/data.ts`, `${HOST}/probe.test.ts`],
};

function check(commits: readonly StoryCommit[], supersededRounds = 0): string[] {
  return checkCommitOrder({ target: T, testDir: TEST_DIR, commits, supersededRounds }).map((item) => `${item.code} ${item.message}`);
}

function after(sha: string, subject: string, path: string): string {
  return `COMMIT_ORDER ${sha.slice(0, 7)} "${subject}" changes ${path} after the red commit`;
}

describe("REQ-049/S-1 a person's commit of host files, helpers included, and the commit order", () => {
  it("REQ-049/S-1/AC-1 a person's helper commit and fixture commit between the review rounds give no problem", () => {
    expect(check([RED, GREEN, REVIEW_1, HELPER, FIXTURE, REVIEW_2, FIX], 1)).toEqual([]);
  });

  it("REQ-049/S-1/AC-1 a person's helper commit between the red and the green commit gives no problem", () => {
    expect(check([RED, HELPER, GREEN])).toEqual([]);
  });

  it("REQ-049/S-1/AC-2 a mixed commit is refused for each of its test paths, host paths included", () => {
    const subject = `test(${T}): person mixed`;
    const m1: StoryCommit = { sha: "1111111aaaa", subject, files: [TEMP_ROOT, `${TEST_DIR}/support/temp-root.ts`] };
    const m2: StoryCommit = { sha: "2222222bbbb", subject, files: [TEMP_ROOT, "packages/kernel/src/math.ts"] };
    const m3: StoryCommit = { sha: "3333333cccc", subject, files: [TEMP_ROOT, "scripts/macos-integration-tests.txt"] };
    const m4: StoryCommit = { sha: "4444444dddd", subject, files: [TEMP_ROOT, `${TEST_DIR}/unit/math.test.ts`] };
    const problems = check([RED, GREEN, HELPER, m1, m2, m3, m4]);
    expect(problems).toEqual([
      after(m1.sha, subject, TEMP_ROOT),
      after(m1.sha, subject, `${TEST_DIR}/support/temp-root.ts`),
      after(m2.sha, subject, TEMP_ROOT),
      after(m3.sha, subject, TEMP_ROOT),
      after(m4.sha, subject, TEMP_ROOT),
      after(m4.sha, subject, `${TEST_DIR}/unit/math.test.ts`),
    ]);
    expect(problems.filter((line) => line.includes("ppppppp"))).toEqual([]);
  });

  it("REQ-049/S-1/AC-3 a non-host support file, a look-alike path, a declaration file and a kernel step stay refused after red", () => {
    const subject = `test(${T}): person`;
    const refused = [
      `${TEST_DIR}/support/temp-root.ts`,
      `${TEST_DIR}/integration/hosts/temp-root.ts`,
      `${TEST_DIR}/integration/Host/temp-root.ts`,
      `${HOST}/../support/temp-root.ts`,
    ];
    const lookAlikes: StoryCommit[] = refused.map((path, index) => ({ sha: `${String(index + 1).repeat(7)}abcd`, subject, files: [path] }));
    const fix: StoryCommit = { sha: "5555555abcd", subject: `feat(${T}): review fix`, files: [TEMP_ROOT] };
    const red: StoryCommit = { sha: "6666666abcd", subject: `test(${T}): red`, files: [TEMP_ROOT] };
    const types: StoryCommit = { sha: "7777777abcd", subject, files: [`${HOST}/types.d.ts`] };
    const globals: StoryCommit = { sha: "8888888abcd", subject, files: [`${HOST}/fixtures/globals.d.mts`] };
    const problems = check([RED, GREEN, HELPER, ...lookAlikes, fix, red, types, globals]);
    expect(problems).toEqual([
      ...lookAlikes.map((commit, index) => after(commit.sha, subject, refused[index] ?? "")),
      `COMMIT_ORDER 5555555 "feat(${T}): review fix" changes ${TEMP_ROOT}; a review fix changes no test`,
      `COMMIT_ORDER 6666666 "test(${T}): red" is a second red commit`,
      after(red.sha, `test(${T}): red`, TEMP_ROOT),
      after(types.sha, subject, `${HOST}/types.d.ts`),
      after(globals.sha, subject, `${HOST}/fixtures/globals.d.mts`),
    ]);
    expect(problems.filter((line) => line.includes("ppppppp"))).toEqual([]);
  });

  it("REQ-049/S-1/AC-3 a .d.cts declaration file in the host folder, next to a helper in the same commit, stays refused", () => {
    const subject = `test(${T}): person`;
    const declaration: StoryCommit = { sha: "9999999abcd", subject, files: [TEMP_ROOT, `${HOST}/globals.d.cts`] };
    const problems = check([RED, GREEN, HELPER, declaration]);
    expect(problems).toContain(after(declaration.sha, subject, `${HOST}/globals.d.cts`));
    expect(problems.filter((line) => line.includes("ppppppp"))).toEqual([]);
  });

  it("REQ-049/S-1/AC-3 a declaration file named <name>.d.<ext>.ts in the host folder stays refused", () => {
    const subject = `test(${T}): person`;
    const declaration: StoryCommit = { sha: "0000000abcd", subject, files: [`${HOST}/globals.d.json.ts`] };
    const problems = check([RED, GREEN, HELPER, declaration]);
    expect(problems).toEqual([after(declaration.sha, subject, `${HOST}/globals.d.json.ts`)]);
  });
});
